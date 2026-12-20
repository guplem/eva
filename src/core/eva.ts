/**
 * One Eva instance: the core that every front end talks to. It joins the vault sync, the
 * projects, the sessions, the settings and the two modes, and runs the background work.
 */
import { googleClientIdProblem } from "./google/google-client.ts";
import { existsSync, readdirSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import type { EngineName, EnginePort, McpServerSpec, SessionMode, WallRoots } from "../shared/engine-port.ts";
import type { EnginePermissions } from "../shared/permissions.ts";
import { claudeProviderVariables, type ClaudeProvider } from "../shared/claude-provider.ts";
import { chatKind } from "../shared/chat-kind.ts";
import { worksInClones } from "../shared/project-types.ts";
import {
  baseEnvironmentAllowlist,
  buildChildEnvironment,
  proxyEnvironmentAllowlist,
  type EnvironmentMap,
} from "../shared/environment.ts";
import { EvaError, isEvaError } from "../shared/errors.ts";
import { approvalExplains, toolCategory } from "../shared/outward-actions.ts";
import { readJsonTolerant, writeFileAtomic } from "../shared/files.ts";
import { readRecentLogEntries, type LogEntry, type Logger, type RecentLogQuery } from "../shared/logger.ts";
import type { ProcessRunner } from "../shared/process-runner.ts";
import { systemTerminalProcessStarter, type TerminalProcessStarter } from "../shared/terminal-process.ts";
import {
  idlePiLogin,
  type PiLoginMethod,
  type PiLogins,
  type PiLoginState,
  type PiModel,
  type PiProvider,
} from "../shared/pi-login.ts";
import type { SessionEvent, TurnUsage } from "../shared/events.ts";
import { Redactor } from "../shared/redaction.ts";
import type { LifeKind } from "../shared/life-kinds.ts";
import { evaVersion } from "../shared/version.ts";
import { AlertCenter, type Alert, type AlertProblem, type ProblemDetail } from "./alerts/alert-center.ts";
import { ChatNotifications, holdingChat, type NotificationKind } from "./alerts/chat-notifications.ts";
import { readHiddenProblems, writeHiddenProblems } from "./alerts/hidden-problems.ts";
import { readNotificationHistory, writeNotificationHistory, type HistoryEntry } from "./alerts/notification-history.ts";
import { WebPush, type PushDevice, type PushSender, type PushSubscriptionInput } from "./alerts/web-push.ts";
import {
  engineLoginProblem,
  engineMissingProblem,
  engineRestartProblem,
  engineUpdateProblem,
  heldBackNews,
  machineAheadMessage,
  migrationFailedMessage,
  evaWorkProblem,
  uncleanExitMessage,
  updateProblem,
  relayedProblem,
  shellWallProblem,
  bwrapProfileProblem,
  vaultAheadProblem,
  newSecretDefaultsNews,
  vaultSecretsProblems,
  lastLocationProblem,
  vaultPlacesProblem,
  lastLocationWriteProblem,
} from "./alerts/problem-rules.ts";
import { machineReportFile, readMachineReports, writeMachineReport } from "./alerts/machine-reports.ts";
import { runMigrations, type MigrationRun, type MigrationStore } from "./migrations/migration-runner.ts";
import { migrations, vaultAhead, type StartMigrations } from "./migrations/migrations.ts";
import { runCheck, uvRuns, type CheckName, type CheckResult } from "./checks.ts";
import { DeviceLogins } from "./remote-access/device-logins.ts";
import { engineFolders, loadConfig, type EvaConfig, type EvaSecrets, type HomePaths } from "./settings/home.ts";
import { defaultVoiceModelPath, withMachineDefaults } from "./settings/machine-defaults.ts";
import {
  LiveSettings,
  pageSecretNames,
  type PageSecretName,
  type PublicSettings,
  type SetupState,
} from "./settings/live-settings.ts";
import {
  engineEnvironment,
  engineToolEnvironment,
  gitEnvironment,
  projectWallRoots,
  toolCacheRoot,
  type InstanceFacts,
} from "./instance/child-environments.ts";
import { emptyToolCacheTrash, sweepToolCaches } from "./tool-caches.ts";
import {
  commitIdentity,
  refreshGitHubAccount,
  saveGitHubAccount,
  loadGitHubAccount,
} from "./instance/commit-identity.ts";
import { claudeCodeLoggedIn, githubCliAccount, piLoginState } from "./setup/logins.ts";
import {
  chatBlocker,
  missingSteps,
  setupProgress,
  type ChatBlocker,
  type CheckRecord,
  type ProgressStep,
} from "./setup/progress.ts";
import { listComputers, type ComputerSummary } from "./instance/computers.ts";
import { claimHub, claimHubIfUnclaimed, machineRole, readHubClaim, type MachineRole } from "./instance/hub.ts";
import type { RemoteAccess, RemoteAccessControl } from "./remote-access/remote-access.ts";
import { AssistantPreparer } from "./modes/assistant-mode.ts";
import { EvaCore } from "./modes/eva-core.ts";
import { SpecialistPreparer } from "./modes/specialist-mode.ts";
import type { VaultSyncPort } from "./modes/vault-turns.ts";
import { ProjectPreparer } from "./modes/project-mode.ts";
import {
  CloneOriginStore,
  readOriginUrl,
  TrustStore,
  type Clone,
  type CloneDetails,
  type TrustAnswer,
} from "./projects/clones.ts";
import { checkMentions, saveInClone, withBaseNames } from "./projects/clone-files.ts";
import {
  ProjectWork,
  type BranchResult,
  type CloneFetch,
  type ForkFiles,
  type NewChatInput,
  type NewProjectChatInput,
  type ProjectWorkInput,
  type RepositoryFixResult,
  type RetryChoice,
} from "./projects/project-work.ts";
import { dropFavorites, moveFavorites, readFavorites, setFavorite, type Favorite } from "./files/vault-favorites.ts";
import {
  browseVault,
  decryptMoveOf,
  encryptMoveOf,
  existingVaultPaths,
  normalizedPath,
  renameVaultEntry,
  createVaultEntry,
  deleteVaultEntry,
  duplicateVaultFile,
  saveVaultFile,
  type BrowsedPath,
} from "./files/file-browser.ts";
import { downloadVaultPath, viewVaultFile, type VaultDownload } from "./files/file-download.ts";
import { thumbnailOf } from "./files/file-thumbnail.ts";
import { findBacklinks, type BacklinksResult } from "./files/vault-backlinks.ts";
import { searchVault, type SearchResult } from "./files/vault-search.ts";
import { cleanScratch, receivedFolder, saveReceivedFile } from "./files/vault-files.ts";
import { receivedFileNote } from "../shared/received-files.ts";
import { googleMcpServer } from "./google/google-mcp.ts";
import { GoogleLogin, googleCredentialsFolder } from "./google/google-login.ts";
import { ClaudeLogin } from "./setup/claude-login.ts";
import { googleScopes } from "./google/google-scopes.ts";
import { googleStep } from "./google/google-steps.ts";
import { createSpeaker, type Speak } from "./voice/speaker.ts";
import { SpeechVoiceChooser } from "./voice/speech-voice-chooser.ts";
import { findSpeechVoice } from "./voice/speech-voices.ts";
import { createTranscriber, type Transcribe } from "./voice/transcriber.ts";
import { noteWait, type NoteFacts, type NoteWait } from "./voice/note-wait.ts";
import { VoiceModelChooser } from "./voice/voice-model-chooser.ts";
import { listedModelAt } from "./voice/voice-models.ts";
import { discoverProjects, searchProjects, type Project, type ProjectQuery } from "./projects/project-catalog.ts";
import {
  discoverLifeEntities,
  readLifeEntity,
  redactLifeEntity,
  type LifeEntity,
  type LifeEntityDetail,
} from "./life/life-catalog.ts";
import { createProject, type NewProjectInput, type NewProjectResult } from "./projects/new-project.ts";
import { projectCreatedAt } from "./projects/project-id.ts";
import { createDriveFolder } from "./google/google-drive.ts";
import { GoogleCalendar } from "./google/google-calendar.ts";
import { GoogleThingCalendar } from "./google/google-thing-calendar.ts";
import { ThingsService } from "./things/things-service.ts";
import { ownerFolders, type ThingsOwner } from "./things/thing-scan.ts";
import { thingsChangedEvent, type ThingsChangedEvent, type ThingsReport } from "./things/things-changed.ts";
import { standardPrompts } from "./things/standard-prompts.ts";
import { EvaWorkRunner, type EvaWorkListener, type ScheduledChatStarter } from "./things/eva-work-runner.ts";
import { calendarQuestionPrefix, ThingCalendar, type CalendarAnswer } from "./things/thing-calendar.ts";
import {
  applyThingChange,
  redactThingCard,
  redactThingDetails,
  thingDetails,
  thingList,
  thingSearchList,
  type ThingChange,
  type ThingDetails,
  type ThingListAnswer,
  type ThingSearchAnswer,
} from "./things/thing-requests.ts";
import {
  applySessionChange,
  redactSessionCard,
  sessionCard,
  type SessionCard,
  type SessionChange,
} from "./things/session-requests.ts";
import { GoogleTasks } from "./google/google-tasks.ts";
import { ghApiRequest, type GithubRequest } from "./projects/repository-facts.ts";
import type { GithubWrite } from "./projects/repository-fixes.ts";
import type { SetupReport } from "./projects/repository-setup.ts";
import type { RepositoryTypeName } from "./projects/repository-types.ts";
import type { ProjectDetails, ProjectFile } from "./projects/project-file.ts";
import { ChatNamer } from "./sessions/chat-namer.ts";
import { ChatSummarizer } from "./sessions/chat-summary.ts";
import { StepExplainer } from "./sessions/step-explainer.ts";
import { AssistantRules } from "./modes/assistant-rules.ts";
import { assertPinnable, SessionManager, type AnswerTimeouts, type ChatDefaults } from "./sessions/session-manager.ts";
import { answersToUndo, refsStillNamed } from "./sessions/retry-undo.ts";
import { ModelCalls, type ModelCallResult } from "./model-calls/model-calls.ts";
import { ComposerMenu } from "./composer-menu/composer-menu.ts";
import { SessionStore, type SessionRecord } from "./sessions/session-store.ts";
import { StepDetailsStore } from "./sessions/step-details-store.ts";
import { UnsentTextStore } from "./sessions/unsent-texts.ts";
import {
  type ConflictChoice,
  type ConflictResolution,
  VaultSync,
  type VaultConflictReport,
  type VaultSyncState,
} from "./vault/vault-sync.ts";
import { VaultUpkeep, type SyncNowState } from "./vault/vault-upkeep.ts";
import { VaultUpgrade, type UpgradeAction } from "./vault/vault-upgrade.ts";
import {
  newestStructureVersion,
  pendingSummary,
  readStructureNotices,
  readVaultStructure,
  structureWarning,
  structurePromptLine,
  upgradeIsOpen,
  writeStructureNotices,
} from "./vault/vault-structure.ts";
import { VaultEncryption } from "./vault/vault-encryption.ts";
import { PlainHistoryWatch } from "./vault/plain-history.ts";
import { VaultKeys } from "./vault/vault-keys.ts";
import { VaultSecrets } from "./vault/vault-secrets.ts";
import { filesFreedBy } from "./vault/encrypted-files.ts";
import { SecretMatcher } from "./vault/secret-files.ts";
import type { UndoPreview } from "./vault/vault-snapshots.ts";
import { alignmentProblem, TemplateAlignment, templateHistory, type TemplatePart } from "./vault/template-alignment.ts";
import { templateParts } from "./vault/vault-template.ts";
import {
  aboutMeFileOf,
  firstCommitDay,
  installedOn,
  readAboutMe,
  readHomePlace,
  type AboutMe,
} from "./vault/about-me.ts";
import { defaultLifePlaces, type LifePlaces } from "../shared/life-places.ts";
import { readLifePlaces } from "./settings/life-places.ts";
import { createVaultPlaces, missingVaultPlaces, unnamedOwner } from "./vault/vault-places.ts";
import { vaultPlacesPromptLine, type MissingVaultPlace, type VaultPlacesResult } from "../shared/vault-places.ts";
import { formatSettingsOf } from "./modes/format-block.ts";
import type { DisplayFormat, Units } from "../shared/time-format.ts";
import { distanceMeters, LocationKeeper, type LocationInput, type LocationSource } from "./location/last-location.ts";
import { GitHubBrowserLogin, type DeviceLogin } from "./vault/github-browser-login.ts";
import { logInGitHubCli, logOutGitHubCli } from "./vault/github-cli-login.ts";
import { githubClientId, githubDeviceLogin } from "./vault/github-login.ts";
import { createGitHubRepository, type GitHubRepository } from "./vault/github-repositories.ts";
import { VaultSetup, type NewVaultAnswers, type VaultSetupResult } from "./vault/vault-setup.ts";
import { readToolVersions, type ToolPlaces, type ToolVersion } from "./tool-versions.ts";
import {
  claudeUpdateChannel,
  defaultLatestVersionSources,
  readLatestVersion,
  type LatestVersionSources,
} from "./tool-latest.ts";
import { findGh, ghTooOld, installEngine, installGh, installUv } from "./engine-install/engine-install.ts";
import {
  installFfmpeg,
  installPiper,
  installSpeechVoice,
  piperHasBuild,
  ownVoicePrograms,
  installVoiceModel,
  installWhisper,
  voiceProgramFound,
  type VoiceInstallInputs,
  type VoiceProgramPlaces,
  type VoicePart,
} from "./engine-install/voice-install.ts";
import { EngineUpdater, type EngineUpdateStatus } from "./updates/engine-update.ts";
import { changelogEntries, type ChangelogEntry } from "./updates/release-policy.ts";
import { publishedReleaseNotes } from "./updates/self-update.ts";
import { isNewerVersion } from "./updates/version-order.ts";
import { Updater, type UpdateChannel, type UpdateStatus } from "./updates/updater.ts";
import { baseWidgets, type BaseWidget } from "./widgets/base-widgets.ts";
import type { WidgetAddress } from "./widgets/widget-address.ts";
import { WidgetApprovals } from "./widgets/widget-approvals.ts";
import { WidgetCopies } from "./widgets/widget-copies.ts";
import { DataFormatRecord, dataFormatEditedMessage } from "./widgets/data-format-writer.ts";
import { Widgets } from "./widgets/widgets.ts";
import { ChatPages, savedPathOf } from "./pages/chat-pages.ts";
import { olderVersionPath, pagePlaces, type PagePlaces } from "./pages/page-places.ts";
import { removeSavedPage, savePage } from "./pages/saved-pages.ts";
import { WidgetUpdates } from "./widgets/widget-updates.ts";
import { PreviewGrants } from "./widgets/widget-previews.ts";
import { shellSandboxPossible, type ShellWallGap } from "./shell-wall.ts";
import { searchIndexProblem, SearchIndexSync, type VaultSearchIndex } from "./files/windows-search.ts";

/** The Vault structure card (#773). */
export interface VaultStructureView {
  /** The version that the vault follows: 2 when it has no record. */
  readonly current: number;
  /** The newest version that this Eva knows. */
  readonly available: number;
  /** What the newer versions change, in one or two sentences each. Empty when the vault is up to date. */
  readonly summary: string;
  /** False on a satellite: only the hub upgrades the vault. */
  readonly canUpgrade: boolean;
}

/** The person's facts as the web page reads them. */
export interface PersonalFactsView extends Omit<AboutMe, "problems"> {
  /** The day that Eva started on the vault, as `YYYY-MM-DD`. */
  readonly installedOn: string | null;
  /** The facts that Eva still needs, the most useful first. */
  readonly missing: readonly ("birthDate" | "region")[];
}

/** Where the person is, for scripts such as a weather forecast. */
export interface CurrentPlace {
  readonly latitude: number;
  readonly longitude: number;
  /** The radius of the error, in meters; null when the phone does not say, and for the home place. */
  readonly accuracy: number | null;
  /** A phone's recent location, or the home place of `Life/About me.md`. */
  readonly source: LocationSource | "home";
  /** When the phone sent it; null for the home place. */
  readonly at: string | null;
}

/** The vault structure warning (#773, #801): its key is a stored name, which an older Eva reads too. */
const vaultStructureKey = "vault_structure";

/** The warning that the vault lacks a place that Eva needs (#1183). A stored name, as above. */
const vaultPlacesKey = "vault_places";

/** A location older than this says little about where the person is now, so the home place wins. */
const locationFreshMs = 24 * 60 * 60_000;

/** A point this close to the home place is at home: a house, its garden and a phone's drift. */
const homeRadiusMeters = 250;

/** What Eva sends to the devices: an alert, or a chat's notice with its own title and page. */
interface PushedAlertInput extends Alert {
  readonly title?: string;
  /** The page that a tap opens. Without it, the device picks the page from the key. */
  readonly url?: string;
}

/** An alert as a device reads it after a push. The number lets the device show each alert once. */
export interface PushedAlert extends PushedAlertInput {
  readonly seq: number;
}

export interface EvaOptions {
  readonly paths: HomePaths;
  readonly config: EvaConfig;
  readonly secrets: EvaSecrets;
  readonly engines: readonly EnginePort[];
  /** Why the shell of a Project chat has no wall on this computer, or null when it has one (#711). */
  readonly shellWallGap?: () => Promise<ShellWallGap | null>;
  /** True when Eva's AppArmor profile for bubblewrap is left over next to the system's own (#903). */
  readonly bwrapProfileLeft?: () => boolean;
  /**
   * Whether a sandbox can start inside the sandbox on this computer, as Claude Code's Unix socket
   * filter needs (#760). Without it, the filter stays off.
   */
  readonly nestedSandbox?: () => Promise<boolean>;
  /**
   * Syncs the vault's rules in the Windows Search index, so the Start menu finds its files (#942).
   * Only Windows sets it.
   */
  readonly searchIndex?: VaultSearchIndex;
  readonly runner: ProcessRunner;
  /** The environment Eva started with. Child processes only get its allowlisted part. */
  readonly processEnvironment: EnvironmentMap;
  readonly now: () => Date;
  readonly basePrompt: string;
  readonly gatherMs?: number;
  /** The claude program, for the engine update. Null: no engine update. */
  readonly claudeExecutable?: string | null;
  /** Finds an engine's program on the disk now, so an install after the start ends its alert. Default: none. */
  readonly locateEngine?: (engine: EngineName) => string | null;
  /** Sends a web push. Tests pass their own; the default posts to the push service. */
  readonly pushSender?: PushSender;
  /** Where background failures and sync problems go (lessons 16, 50). */
  readonly logger?: Logger;
  /** Deletes the log files past their retention; the background tick calls it once a day. */
  readonly removeOldLogs?: () => void;
  /**
   * The command that starts this Eva, such as `[bun, main.ts]` or `[eva.exe]`. Eva writes it as an
   * `eva` script that an agent can run, for `eva work`. Null: no script.
   */
  readonly evaCommand?: readonly string[] | null;
  /** Where Eva's own updates come from. Null: no updates. */
  readonly updateChannel?: UpdateChannel | null;
  /** Stops Eva so that she starts again: after an update, and for a restart on request. */
  readonly restartForUpdate?: () => void;
  /** Phone access through Tailscale, such as the RemoteAccessWatcher. Null: `tailscaleServe` is off. */
  readonly remoteAccess?: RemoteAccessControl | null;
  /** One GET of the GitHub API, for the setup report. Default: `gh api`. */
  readonly githubRequest?: GithubRequest;
  /** One call of the GitHub API that changes a repository, for its direct fixes. Default: `gh api`. */
  readonly githubWrite?: GithubWrite;
  /** Google's address for the Google login and check; a test points it at a fake server. */
  readonly googleBaseUrl?: string;
  /** The GitHub API, which the vault step uses to list and create repositories; a test points it at a fake server. */
  readonly githubApiBaseUrl?: string;
  /** The GitHub browser login of the page. Default: the device flow with Eva's OAuth App. Null: none. */
  readonly githubBrowserLogin?: DeviceLogin | null;
  /** Starts a program in a pseudo-terminal, for the Claude login. Default: Bun's terminal. */
  readonly startTerminal?: TerminalProcessStarter;
  /** pi's login for the web page (#811). Null: no pi login from the page. */
  readonly piLogin?: PiLogins | null;
  /** Where the tools live, for their versions. Default: this machine, not the single executable. */
  readonly toolPlaces?: Pick<ToolPlaces, "platform" | "userHome" | "standalone">;
  /** The processor and the release downloads of the tool installs; a test points them at a fake. */
  readonly toolInstall?: Partial<
    Pick<
      VoiceInstallInputs,
      | "arch"
      | "piReleasesBaseUrl"
      | "ghReleaseUrl"
      | "ffmpegReleaseUrl"
      | "whisperReleaseUrl"
      | "voiceModelSource"
      | "voiceModelSha256"
      | "piperReleaseUrl"
      | "piperSha256"
      | "speechVoiceSource"
      | "speechVoiceSha256"
    >
  >;
  /** Where Eva looks for ffmpeg and whisper-cli; a test gives a fake PATH. Default: this machine. */
  readonly voiceProgramPlaces?: VoiceProgramPlaces;
  /** Where Eva reads the latest version of each tool; a test points it at a fake server. */
  readonly toolLatestSources?: LatestVersionSources;
  /** The git address of a widget; a test points it at a local remote. Default: its GitHub address. */
  readonly widgetRemote?: (address: WidgetAddress) => string;
  /** The widgets that ship with Eva; a test that counts the list gives none. Default: `baseWidgets`. */
  readonly baseWidgets?: readonly BaseWidget[];
}

/** The tools that Eva installs and updates from the Updates page, by their program name. */
export type InstallableTool = "claude" | "pi" | "uv" | "gh";

export const installableTools: readonly InstallableTool[] = ["claude", "pi", "uv", "gh"];

/** What an install from the Updates page did, in words for the person. */
export interface ToolInstallResult {
  readonly ok: boolean;
  readonly message: string;
}

/** The newest published version of a tool that Eva installs. Null: the source did not answer. */
export interface LatestToolVersion {
  readonly program: InstallableTool;
  readonly latest: string | null;
}

/** Eva's version and each tool's, for the status and the Updates page. */
export interface EvaVersions {
  readonly eva: string;
  readonly tools: readonly ToolVersion[];
  readonly voiceNotes: VoiceNotesState;
}

/** What voice notes still need on this machine, and whether they run now. */
export interface VoiceNotesState {
  readonly missing: readonly VoicePart[];
  /** False until a restart after the install, as Eva finds the programs when she starts. */
  readonly on: boolean;
}

/** The last finished turn's token counts, so a broken prompt cache shows (lesson 120). */
export interface LastTurnStatus extends TurnUsage {
  readonly at: string;
  readonly costUsd: number | null;
}

/** The notification center reads the history through this. */
export interface NotificationsView {
  readonly entries: readonly HistoryEntry[];
}

export interface EvaStatus {
  readonly version: string;
  readonly vaultPath: string | null;
  readonly role: MachineRole;
  /** This machine's name, as `.eva/hub.json` names the hub. */
  readonly machine: string;
  /** The hub's machine name, or null before any machine claims it. */
  readonly hub: string | null;
  readonly vaultSync: VaultSyncState;
  /** False when `sync.enabled` is off: the vault status then shows the last sync, not the notes that wait here. */
  readonly vaultAutoSync: boolean;
  readonly sessionCount: number;
  readonly busySessionIds: readonly string[];
  readonly lastTurn: LastTurnStatus | null;
  readonly update: UpdateStatus | null;
  readonly remoteAccess: RemoteAccess | null;
  /** The web UI on this machine only, which needs the token. */
  readonly localUrl: string;
  /** One line for each open problem; empty when all is good. */
  readonly problems: readonly string[];
  /** The same problems with their keys. */
  readonly problemDetails: readonly ProblemDetail[];
  /** How many setup steps still need the person; the Settings page lists them. */
  readonly setupMissing: number;
  /** The missing step that stops every chat, or null when a chat can answer. */
  readonly chatBlocker: ChatBlocker | null;
  /** True when this machine can turn a voice note into text. */
  readonly voiceNotes: boolean;
  /** The clock and the first day of the week that the screens follow, and the units (#770). */
  readonly format: StatusFormat;
  /** Where the About me note and the Life kinds live (#1182): the web app links paths and opens widgets by them. */
  readonly lifePlaces: LifePlaces;
}

/** The effective formats, so the Settings page shows a value that is still only in About me. */
export interface StatusFormat extends DisplayFormat {
  readonly units: Units | null;
  readonly language: string | null;
}

/** True for a vault path in the folder of Eva's own work (#1417). */
function isEvaWorkPath(path: string): boolean {
  return path.replaceAll("\\", "/").toLowerCase().startsWith(`${ownerFolders.eva.toLowerCase()}/`);
}

/** The zone that a chat uses: the setting when it is a zone that `Intl` knows, else the computer's. */
function effectiveTimeZone(setting: string | null): string {
  if (setting !== null) {
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: setting });
      return setting;
    } catch {
      // A bad zone from another computer falls back below.
    }
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The Setup section: the settings' state, and the progress list. */
export interface EvaSetupState extends SetupState {
  readonly progress: readonly ProgressStep[];
  /** True when the files hold a token or a vault folder that Eva does not use yet, such as one that `eva setup` saved. */
  readonly restartNeeded: boolean;
  /** True for a new vault with a commit and no remote: the vault step offers its push. */
  readonly vaultNeedsPush: boolean;
  /** The engines whose program the page installed since the start. They run after a restart. */
  readonly installedEngines: readonly EngineName[];
  /** True when a Google account is set but no chat can run uv, which starts the Google tools. */
  readonly uvMissing: boolean;
}

/** Each engine's permissions, with its name. */
export type PermissionsOverview = readonly (EnginePermissions & { readonly engine: EngineName })[];

/** Whose repositories Eva trusts, for the Trusted repositories section. */
export interface TrustOverview {
  /** The login of this Eva's GitHub account, or null when Eva has no record of it. */
  readonly githubAccount: string | null;
  /** True when a GitHub token is saved. A token from before Eva kept the account has no record until a Test. */
  readonly githubLoggedIn: boolean;
  readonly owners: readonly string[];
  readonly answers: readonly TrustAnswer[];
}

/** A turn may run long (a big refactor), but never for ever. */
const turnTimeoutMs = 2 * 60 * 60_000;
/** A running chat pauses the vault sync and the updates, so even a wait for the person ends (#938). */
const turnCapMs = 12 * 60 * 60_000;
/** The runner of Eva's work checks each minute whether its interval passed. */
const evaWorkTickMs = 60_000;
/**
 * How many alerts a device can read after a push: the newest is the one it shows. The chats push
 * too, and each device reads only its own, so the list keeps more than one device needs.
 */
const recentAlertCount = 30;
/** A cold start of an engine and one short answer. */
const modelCallTimeoutMs = 90_000;
const backgroundTickMs = 60_000;
/** The problem of a calendar pass of the Things that failed (#1414). */
const thingCalendarProblemKey = "things_calendar";
/** The one notice that Eva cannot write the events of the Things. */
const thingCalendarOffKey = "things_calendar_off";
/** The news that Eva changed a Thing to match its edited event (#1438). The Thing's id follows, so each news stays. */
const thingCalendarChangePrefix = "thing_calendar_change:";
const thingCalendarOffMessage =
  'A Thing with less than a day between its start and its finish gets a Google Calendar event with an alert, but Eva cannot write to your calendar. Turn on Calendar with "Read and change" in Settings > Connections > Google. Until then, Eva sends her own alert at the start of each such Thing.';
const housekeepingIntervalMs = 24 * 60 * 60_000;
/** The front end that asked for a restart answers first, then Eva stops. */
const restartDelayMs = 500;
const latestToolKeepMs = 60 * 60_000;
/** A failure, such as GitHub's rate limit, waits too, so each page open does not use up the limit. */
const latestToolFailureKeepMs = 10 * 60_000;
/** How long the answer to "can a chat run uv" stays. */
const uvAnswerKeepMs = 60_000;
export const maxLogEntries = 100;
/** About a month of releases. A phone scrolls a longer list for nothing. */
const changelogLength = 30;

export class Eva {
  readonly sessions: SessionManager;
  /** The person's rules for chat names. Null when no vault is configured. */
  readonly chatNames: ChatNamer | null;
  /** The text actions and saved prompts of the message box, or null without a vault. */
  readonly composerMenu: ComposerMenu | null;
  /** The unsent text of each chat, which every page of the web app shows. */
  readonly unsentTexts: UnsentTextStore;
  /** The person's rules for Eva, in `.eva/assistant.md`. Null when no vault is configured. */
  readonly assistantRules: AssistantRules | null;
  /** The vault's template parts, such as the text actions. Null when no vault is configured. */
  readonly templateAlignment: TemplateAlignment | null;
  /** One question to a model with one answer, for any feature that needs a short text. */
  readonly modelCalls: ModelCalls;
  /** Turns a voice note into text; it fails with `voice_unavailable` until a whisper model is set. */
  readonly transcribe: Transcribe;
  /** The voice model of this machine, as Settings shows it and changes it (#1236). */
  readonly voiceModels: VoiceModelChooser;
  /** The Piper voices of this machine, as the Read aloud card shows them and changes them (#1253). */
  readonly speechVoices: SpeechVoiceChooser;
  private readonly speak: Speak;
  /** The web UI's device logins, which the Telegram bot confirms. */
  readonly deviceLogins: DeviceLogins;
  /** The encryption of the vault's secret files (#707): only a device's own request decrypts. */
  readonly encryption: VaultEncryption;
  /** The notices about files that Eva encrypted while the vault remote still holds them plain (#1110). */
  private readonly plainHistory: PlainHistoryWatch;
  /** The vault's secret files on this machine, or null with no vault (#707). */
  private readonly vaultSecrets: VaultSecrets | null;
  /** The widgets of the home page (#691). Null when no vault is configured. */
  readonly widgets: Widgets | null;
  /** The pages that answers show (#1129). Null when no vault is configured. */
  readonly pages: ChatPages | null;
  private readonly googleLogin: GoogleLogin;
  private readonly claudeLogin: ClaudeLogin;
  private readonly githubLogin: GitHubBrowserLogin;
  /** The gh logins and logouts, one after the other. */
  private githubCliChanges: Promise<void>;
  private toolInstallRuns: boolean;
  /** The facts of each voice note that a web page follows, by the id that the page gave (#1303). */
  private readonly followedVoiceNotes: Map<string, NoteFacts>;
  /** One note at a time, with the model that the live settings name. */
  private readonly transcriber: Transcribe;
  /**
   * Each program that the page installed since the start, with its path. The engines start with
   * Eva, so a new engine program waits for a restart, but its login need not.
   */
  private readonly installedPrograms: Map<InstallableTool, string>;
  /** The last answer to "can a chat run uv", and when Eva asked. */
  private uvAnswer: { readonly at: number; readonly runs: Promise<boolean> } | null;
  /** The lookup of each latest tool version, and when it started. A running lookup is shared. */
  private readonly latestToolCache: Map<string, { readonly lookup: Promise<string | null>; readonly at: number }>;
  /** The changelog, kept as the latest tool versions are, so each dialog open does not use up GitHub's limit. */
  private changelogCache: { readonly lookup: Promise<ChangelogEntry[] | EvaError>; readonly at: number } | null;
  /**
   * Whether Claude Code's socket filter runs in a Project chat's sandbox. Off until the start check
   * says that it can: on a computer that blocks it, the filter breaks every command (#760).
   */
  private socketFilter: boolean;
  /**
   * Whether pi's shell goes in the sandbox (#759). On until the start check finds no sandbox: a
   * command before the check goes in the sandbox, and where none can start, it fails and runs
   * nothing. So no command runs with no wall while the check runs.
   */
  private shellSandbox: boolean;
  private readonly options: EvaOptions;
  private readonly redactor: Redactor;
  /** The last result of each Test since the start. A restart clears them: the tokens may have changed. */
  private readonly checkResults: Map<CheckName, CheckRecord>;
  private readonly facts: InstanceFacts;
  private readonly vault: VaultUpkeep;
  /** The steps of a vault upgrade (#773). Null when no vault is configured. */
  private readonly vaultUpgrade: VaultUpgrade | null;
  private readonly locations: LocationKeeper;
  /** True while a location write waits in the sync queue. */
  private locationWriteQueued = false;
  /** The day of the vault's first commit, read once. */
  private vaultFirstCommit: Promise<string | null> | null;
  /** The git environment of this instance, for reads of the vault's history. */
  private readonly gitEnvironmentForReads: Readonly<Record<string, string>>;
  private readonly settings: LiveSettings;
  private readonly projectWork: ProjectWork;
  /** Null when this computer has no Windows Search index to keep. */
  private readonly searchIndex: SearchIndexSync | null;
  private readonly chatSummaries: ChatSummarizer;
  private readonly stepExplainer: StepExplainer;
  /** One explanation for each waiting request, so a second device or a reload asks no new model call. */
  private readonly approvalExplanations: Map<string, Promise<ModelCallResult>>;
  private readonly vaultSetup: VaultSetup;
  private readonly trustStore: TrustStore;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private backgroundTimer: ReturnType<typeof setInterval> | null = null;
  /** Ticks the runner of Eva's work, which also runs the calendar pass of the Things. */
  private evaWorkTimer: ReturnType<typeof setInterval> | null = null;
  /** The runner of Eva's own Things (#1415). Null with no vault. */
  private readonly evaWork: EvaWorkRunner | null;
  /** Eva's own Things, in `.eva/Things/` (#1417). Null with no vault. */
  private readonly evaThings: ThingsService | null;
  /** The person's Things, for the calendar events of #1414. Null with no vault. */
  private readonly personThings: ThingsService | null;
  /** The Google Calendar events of the narrow Things. Null with no vault. */
  private readonly thingCalendar: ThingCalendar | null;
  /** The open pages that read the Things again after a change (#1426). */
  private readonly thingsListeners = new Set<(event: ThingsChangedEvent) => void>();
  private thingsNoticePending = false;
  /** The end of the last check for the start of a narrow Thing: a start before Eva started sends no alert. */
  private lastThingStartCheck: Date;
  private readonly updater: Updater | null;
  /** Null when no claude program was found. */
  private readonly engineUpdater: EngineUpdater | null;
  private readonly machine: string;
  private lastRole: MachineRole;
  private readonly roleListeners = new Set<(role: MachineRole) => void>();
  /** Each listener runs at a save of the Telegram bot token, and the save waits for it. */
  private readonly telegramTokenListeners = new Set<() => Promise<void>>();
  private lastTurn: LastTurnStatus | null = null;
  /** A slow git step can outlast a timer period; this flag keeps the tick from running twice at once. */
  private backgroundTicking: boolean;
  private lastHousekeepingAt: Date | null;
  private readonly alerts: AlertCenter;
  /** Eva's alerts as notifications on the person's devices. */
  private readonly webPush: WebPush;
  /**
   * The newest alerts, newest first, which a device's service worker reads after a push. Each one
   * keeps the devices that got it, so a device reads only its own.
   */
  private readonly recentAlerts: { readonly alert: PushedAlert; readonly endpoints: ReadonlySet<string> }[];
  /** The number of the last alert that went to the devices. */
  private pushedCount: number;
  /** The keys of the problems that this hub relays now, by report file. */
  private relayed = new Map<string, ReadonlySet<string>>();
  /** True after the first read of the machine reports has dropped the stale relayed hidden marks. */
  private hiddenMarksChecked: boolean;
  private reportNameTaken = false;

  constructor(options: EvaOptions) {
    this.options = options;
    this.backgroundTicking = false;
    this.lastHousekeepingAt = null;
    this.machine = options.config.machineName ?? hostname();
    const vaultPath = options.config.vaultPath;
    this.facts = {
      paths: options.paths,
      processEnvironment: options.processEnvironment,
      ...(options.evaCommand === undefined ? {} : { evaCommand: options.evaCommand }),
      commitIdentity: commitIdentity(options.paths, options.config),
    };
    const ownGitEnvironment = gitEnvironment(this.facts, options.secrets);
    this.gitEnvironmentForReads = ownGitEnvironment;
    this.vaultFirstCommit = null;

    const redactor = new Redactor();
    for (const secret of Object.values(options.secrets)) redactor.addSecret(secret);
    this.alerts = new AlertCenter({
      now: options.now,
      redactor,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
      hidden: readHiddenProblems(options.paths.hiddenProblems),
      onHiddenChange: (hidden) => {
        // A report runs in sync and runner code, so a full disk must never reach it.
        try {
          writeHiddenProblems(options.paths.hiddenProblems, hidden);
        } catch (error) {
          options.logger?.log("warn", "Eva could not save the hidden problems.", {
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      },
      history: readNotificationHistory(options.paths.notificationHistory),
      onHistoryChange: (history) => {
        try {
          writeNotificationHistory(options.paths.notificationHistory, history);
        } catch (error) {
          options.logger?.log("warn", "Eva could not save the notification history.", {
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      },
    });
    this.redactor = redactor;
    this.unsentTexts = new UnsentTextStore(options.paths.unsentTexts, redactor);
    this.locations = new LocationKeeper({ vaultPath, oldFilePath: options.paths.location, now: options.now });
    this.webPush = new WebPush({
      paths: options.paths,
      now: options.now,
      ...(options.pushSender === undefined ? {} : { send: options.pushSender }),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
    this.recentAlerts = [];
    this.hiddenMarksChecked = false;
    this.pushedCount = 0;
    // Only the hub pushes, as only the hub runs Telegram: it relays the problems of the other
    // machines, so a device that also subscribed on a satellite would get each one twice.
    this.alerts.onAlert((alert) => (this.role() === "hub" ? this.pushAlert(alert, "alerts") : undefined));
    const vaultSecrets =
      vaultPath === null
        ? null
        : new VaultSecrets({ vaultPath, machineStatePath: join(options.paths.stateFolder, "vault-secrets.json") });
    this.vaultSecrets = vaultSecrets;
    const gitSync =
      vaultPath === null
        ? null
        : new VaultSync({
            vaultPath,
            runner: options.runner,
            environment: ownGitEnvironment,
            now: options.now,
            redact: (text) => redactor.redact(text),
            ...(vaultSecrets === null ? {} : { secrets: vaultSecrets }),
            ...(options.logger === undefined ? {} : { logger: options.logger }),
          });
    const evaCore = new EvaCore(options.paths.enginesFolder, options.logger ?? null);
    this.vaultUpgrade =
      vaultPath === null || gitSync === null
        ? null
        : new VaultUpgrade({
            vaultPath,
            sync: gitSync,
            isHub: () => this.role() === "hub",
            syncEnabled: () => options.config.sync.enabled,
            stateFolder: join(options.paths.stateFolder, "vault-upgrade"),
            skillFolder: () => evaCore.skillFolder("vault-upgrade"),
            // The open branch held these back. Only the hub runs the vault migrations: a drop also runs on a satellite.
            afterBranch: () => {
              if (this.role() === "hub" && this.runVaultMigrations()?.kind === "done") this.alignTemplate();
              this.inBackground("The location write", () => this.writeLocationIfDue());
            },
          });
    this.vault = new VaultUpkeep({
      vaultSync: gitSync,
      now: options.now,
      // The start value, as the sweep timer reads it: a change of the setting waits for a restart.
      syncEnabled: () => options.config.sync.enabled,
      vaultTurnRunning: () => this.vaultTurnRunning(),
      reportProblem: (problem) => {
        this.alerts.report("vault_sync", problem);
      },
      afterSync: () => {
        this.noticeVaultAhead();
        this.noticeVaultSecrets();
        this.noticeTemplateParts();
        this.noticeVaultPlaces();
        // A pull can bring a widget list that another computer changed. `syncFormats` never throws.
        if (this.role() === "hub") void this.widgets?.syncFormats();
        // A full disk or a reserved file name must not stop the sync step.
        try {
          this.exchangeMachineReports();
        } catch (error) {
          options.logger?.log("warn", "The machine report failed.", {
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      },
      afterFetch: () => {
        this.claimHubAfterFetch();
      },
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
    this.settings = new LiveSettings({
      paths: options.paths,
      config: options.config,
      secrets: options.secrets,
      redactor,
      readVaultRemote: () =>
        vaultPath === null ? Promise.resolve(null) : readOriginUrl(vaultPath, options.runner, ownGitEnvironment),
      engines: options.engines.map((engine) => engine.name),
    });
    this.deviceLogins = new DeviceLogins({ path: options.paths.devices, now: options.now });
    // A removed device must not see the start of a reply on its lock screen.
    this.deviceLogins.onForget(() => {
      this.webPush.keepDevices(new Set(this.deviceLogins.list(null).map((device) => device.id)));
    });
    this.encryption = new VaultEncryption({
      vaultPath: () => this.options.config.vaultPath,
      secrets: () => vaultSecrets,
      // Each use checks the device again, so a forgotten device's key stops working at once.
      keys: new VaultKeys({
        vaultPath: () => this.options.config.vaultPath,
        now: options.now,
        isDeviceValid: (token) => this.deviceLogins.isValidToken(token),
      }),
      vault: {
        exclusive: (work) => this.vault.exclusive(work),
        pull: () => this.vault.pull(),
        isIgnored: (path) => this.vault.isIgnored(path),
        encryptSecrets: () => this.vault.encryptSecrets(),
        save: () => this.vault.save(),
      },
    });
    this.plainHistory = new PlainHistoryWatch({
      statePath: options.paths.plainHistoryState,
      plainOnRemote: (paths) => this.vault.plainOnRemote(paths),
      notice: (key, problem, send) => this.alerts.notice(key, problem, send),
    });
    this.checkResults = new Map();
    this.googleLogin = new GoogleLogin({
      credentialsFolder: googleCredentialsFolder(options.paths),
      now: options.now,
      ...(options.googleBaseUrl === undefined ? {} : { baseUrl: options.googleBaseUrl }),
    });
    this.claudeLogin = new ClaudeLogin({
      start: options.startTerminal ?? systemTerminalProcessStarter,
      program: () => options.claudeExecutable ?? this.installedPrograms.get("claude") ?? null,
      cwd: options.paths.root,
      environment: () => engineToolEnvironment(this.facts),
    });
    this.githubCliChanges = Promise.resolve();
    this.toolInstallRuns = false;
    this.followedVoiceNotes = new Map();
    this.installedPrograms = new Map();
    this.uvAnswer = null;
    this.latestToolCache = new Map();
    this.socketFilter = false;
    this.shellSandbox = shellSandboxPossible(options.toolPlaces?.platform ?? process.platform);
    this.changelogCache = null;
    this.githubLogin = new GitHubBrowserLogin({
      login: options.githubBrowserLogin === undefined ? defaultGitHubLogin(options.now) : options.githubBrowserLogin,
      sleep: (ms) => Bun.sleep(ms),
      save: async (token) => {
        await this.saveSecret("githubToken", token);
      },
    });
    const agentEnvironment = engineEnvironment(this.facts, options.secrets, options.config.engines.claudeCode.provider);
    // An Assistant chat and a specialist chat both work in the vault (#703).
    const vaultSync: VaultSyncPort = {
      pull: () => this.vault.pull(),
      save: () => this.vault.save(),
      snapshot: (ref) => this.vault.snapshot(ref),
      changedFiles: (before, after) => this.vault.changedFiles(before, after),
    };
    const cloneOrigins = new CloneOriginStore(options.paths.cloneOrigins);
    this.trustStore = new TrustStore(options.paths.trust);
    this.modelCalls = new ModelCalls({
      engines: options.engines,
      environment: agentEnvironment,
      redact: (text) => redactor.redact(text),
      timeoutMs: modelCallTimeoutMs,
    });
    const chatNamer =
      vaultPath === null
        ? null
        : new ChatNamer({
            vaultPath,
            modelCalls: this.modelCalls,
            settings: () => this.settings.config.chatNames,
            ...(options.logger === undefined ? {} : { logger: options.logger }),
          });
    this.chatNames = chatNamer;
    this.composerMenu = vaultPath === null ? null : new ComposerMenu({ vaultPath, modelCalls: this.modelCalls });
    this.chatSummaries = new ChatSummarizer({
      modelCalls: this.modelCalls,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
    this.approvalExplanations = new Map();
    this.stepExplainer = new StepExplainer({
      modelCalls: this.modelCalls,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
    this.assistantRules =
      vaultPath === null
        ? null
        : new AssistantRules({
            vaultPath,
            basePrompt: options.basePrompt,
            now: options.now,
            timeZone: options.config.timeZone ?? "UTC",
          });
    this.templateAlignment =
      vaultPath === null
        ? null
        : new TemplateAlignment({
            vaultPath,
            parts: templateParts,
            history: templateHistory,
            standards: standardPrompts,
            evaVersion,
            now: options.now,
          });

    this.sessions = new SessionManager({
      ...(chatNamer === null ? {} : { chatNaming: chatNamer }),
      engines: options.engines,
      chatDefaults: (mode) => this.chatDefaults(mode),
      outwardActionLevels: () => this.settings.config.outwardActions,
      store: new SessionStore(options.paths.sessions, {
        now: options.now,
        ...(options.logger === undefined ? {} : { logger: options.logger }),
      }),
      stepDetails: new StepDetailsStore(options.paths.stepDetails),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
      preparers: {
        assistant: new AssistantPreparer({
          vaultPath: vaultPath ?? "",
          vaultSync,
          beforeEndSnapshot: (sessionId) => this.writeLocationIfDue(sessionId),
          basePrompt: options.basePrompt,
          evaCore,
          vaultStructureLine: () => this.takeVaultStructureLine(),
          vaultPlacesLine: () => this.vaultPlacesLine(),
          runner: options.runner,
          environment: agentEnvironment,
          now: options.now,
          timeZone: options.config.timeZone ?? "UTC",
          todayTimeZone: options.config.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
          mcpServers: this.assistantMcpServers(),
          // From memory: a save on the Settings page reaches the next new chat with no restart. With no
          // time zone set, the chat says the zone it uses: the computer's, as for today's date.
          formatSettings: () =>
            formatSettingsOf(
              { ...this.settings.config, timeZone: effectiveTimeZone(this.settings.config.timeZone) },
              vaultPath,
            ),
          // From memory, as the format block: a change reaches the next new chat, and a denied call tells the model at once.
          outwardActionLevels: () => this.settings.config.outwardActions,
          projects: () => this.projects(),
          // Read at each call: the widgets exist only after the session manager.
          widgetLines: () => this.widgets?.formats.promptLines() ?? [],
          checkWidgetData: (paths) => this.widgets?.formats.check(paths) ?? [],
          ...(options.logger === undefined ? {} : { logger: options.logger }),
        }),
        project: new ProjectPreparer({
          trustStore: this.trustStore,
          cloneOrigins,
          trustedOwners: () => this.trustedOwners(),
          environment: agentEnvironment,
          readRemote: (folder) => readOriginUrl(folder, options.runner, ownGitEnvironment),
          snapshots: { runner: options.runner, environment: ownGitEnvironment },
          // Read at each restore: the project work exists only after the session manager.
          isSyncing: (folder) => this.projectWork.isSyncingFolder(folder),
          vaultPath: () => this.options.config.vaultPath,
          wallRoots: () => this.wallRoots(),
          ...(options.logger === undefined ? {} : { logger: options.logger }),
        }),
        specialist: new SpecialistPreparer({
          vaultSync,
          environment: agentEnvironment,
          // A project that is gone keeps its chat's refusal to the engine: its folder no longer exists.
          isSpecialist: (projectId) => {
            const type = this.projects().find((project) => project.id === projectId)?.frontMatter.type;
            return type === undefined || !worksInClones(type);
          },
          wallRoots: () => this.wallRoots(),
          vaultPath: () => this.options.config.vaultPath,
          receivedFolder: (projectId) => {
            const vaultPath = this.options.config.vaultPath;
            return vaultPath === null ? null : join(vaultPath, receivedFolder(projectId));
          },
        }),
      },
      now: options.now,
      newId: () => crypto.randomUUID(),
      redactor,
      gatherMs: options.gatherMs ?? 1_000,
      answerTimeouts: () => answerTimeoutsOf(this.settings.config),
      turnTimeoutMs,
      turnCapMs,
    });
    this.projectWork = new ProjectWork({
      sessions: this.sessions,
      engineEnvironment: agentEnvironment,
      summarizer: this.chatSummaries,
      projects: () => this.projects(),
      defaultEngine: options.config.engines.default,
      runner: options.runner,
      gitEnvironment: ownGitEnvironment,
      cloneOrigins,
      inBackground: (what, task) => {
        this.inBackground(what, task);
      },
      modelCalls: this.modelCalls,
      onClonesChanged: () => this.requestSearchIndex(),
      toolCacheRoot: toolCacheRoot(options.paths),
      ...(options.githubRequest === undefined ? {} : { githubRequest: options.githubRequest }),
      ...(options.githubWrite === undefined ? {} : { githubWrite: options.githubWrite }),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
    const searchIndex = options.searchIndex;
    this.searchIndex =
      searchIndex === undefined || vaultPath === null
        ? null
        : new SearchIndexSync(async () => {
            const result = await searchIndex(vaultPath, { runner: options.runner, environment: ownGitEnvironment });
            // Each turn asks for a sync, so a sync that changed nothing writes no line.
            const quiet =
              result.kind === "synced" &&
              result.added + result.removed === 0 &&
              result.cut !== true &&
              result.skipped === undefined;
            if (!quiet) {
              const fine =
                (result.kind === "synced" && result.cut !== true && result.skipped === undefined) ||
                result.kind === "unavailable";
              options.logger?.log(fine ? "info" : "warn", "The Windows Search sync ended.", { ...result });
            }
            this.alerts.report("windows_search", searchIndexProblem(result));
            // A save that hangs can hang the whole search service: another one would only wait too. A
            // service that is off stays off until the person turns it on, so the next start checks again.
            return result.kind === "timeout" || result.kind === "unavailable" ? "stop" : undefined;
          });

    // The widget feeds of Google read the login and the settings at each call, so a change applies at once.
    const googleFeed = {
      inputs: () => ({
        config: this.settings.config.google,
        client: this.googleClient(),
        credentialsFolder: googleCredentialsFolder(options.paths),
        ...(options.googleBaseUrl === undefined ? {} : { baseUrl: options.googleBaseUrl }),
      }),
      now: options.now,
    };
    this.lastThingStartCheck = options.now();
    const timeZone = (): string => effectiveTimeZone(this.settings.config.timeZone);
    this.personThings =
      vaultPath === null
        ? null
        : new ThingsService({
            vaultPath,
            owner: "person",
            clock: { now: options.now },
            timeZone,
            // Only the hub writes the events, so one machine writes the `calendar` key (#1414).
            onChange: (entry) => {
              const calendar = this.thingCalendar;
              if (calendar !== null && this.role() === "hub")
                this.inBackground("The calendar event of a Thing", () => calendar.changed(entry));
              this.noticeThings();
            },
            onSessionChange: () => {
              this.noticeThings();
            },
          });
    this.thingCalendar =
      vaultPath === null || this.personThings === null
        ? null
        : new ThingCalendar({
            vaultPath,
            things: this.personThings,
            port: new GoogleThingCalendar(googleFeed),
            timeZone,
            now: options.now,
            write: (work) => this.writeThingCalendar(vaultPath, work),
            alerts: {
              ask: (key, message) => {
                this.alerts.report(key, {
                  level: "warn",
                  message,
                  resolvedMessage: "The Thing and its calendar event agree again.",
                });
              },
              // An answer is no "resolved" problem: the person knows it already.
              close: (key) => {
                this.alerts.dismiss(key);
              },
              failure: (message) => {
                this.alerts.report(
                  thingCalendarProblemKey,
                  message === null
                    ? null
                    : {
                        level: "warn",
                        message,
                        resolvedMessage: "Eva updates the calendar events of the Things again.",
                      },
                );
              },
              calendarOff: () => {
                this.alerts.notifyOnce(thingCalendarOffKey, "news", thingCalendarOffMessage);
              },
              // A change that Eva made from an edited event: news, not a problem to fix (#1438).
              notice: (thingId, message) => {
                this.alerts.notify(thingCalendarChangePrefix + thingId, "news", message);
              },
            },
          });
    this.pages = vaultPath === null ? null : new ChatPages({ vaultPath, now: options.now });
    this.widgets =
      vaultPath === null
        ? null
        : new Widgets({
            vaultPath,
            approvals: new WidgetApprovals(options.paths.widgetApprovals),
            copies: new WidgetCopies({
              folder: options.paths.widgetsFolder,
              runner: options.runner,
              environment: ownGitEnvironment,
              ...(options.widgetRemote === undefined ? {} : { remoteOf: options.widgetRemote }),
            }),
            projects: () => this.projects(),
            baseWidgets: options.baseWidgets ?? baseWidgets,
            location: () => this.locations.newest(),
            calendar: new GoogleCalendar(googleFeed),
            tasks: new GoogleTasks(googleFeed),
            exclusive: (work) => this.vault.exclusive(work),
            redact: (text) => redactor.redact(text),
            now: options.now,
            formats: {
              record: new DataFormatRecord(options.paths.dataFormats),
              isHub: () => this.role() === "hub",
              notify: (edited) => {
                this.alerts.notify("data_format_edited", "warn", dataFormatEditedMessage(edited));
              },
              log: (reason) => options.logger?.log("warn", "Eva could not write the data formats.", { reason }),
              // With sync off, Eva takes no snapshot, so a write during a turn changes no undo.
              vaultBusy: () => options.config.sync.enabled && this.vaultTurnRunning(),
            },
            previewGrants: new PreviewGrants(options.paths.widgetPreviews),
            updates: {
              state: new WidgetUpdates(options.paths.widgetUpdates),
              // Read at each check, so a new interval applies with no restart.
              ownMinutes: () => this.settings.config.widgets.checkIntervalMinutes,
              report: (key, problem) => this.alerts.report(key, problem),
              dismiss: (key) => this.alerts.dismiss(key),
              github: options.githubRequest ?? ghApiRequest(options.runner, ownGitEnvironment),
              log: (reason) => options.logger?.log("warn", "Eva could not check a widget for updates.", { reason }),
            },
          });

    this.vaultSetup = new VaultSetup({
      paths: options.paths,
      runner: options.runner,
      savedVaultPath: () => this.savedVaultPath(),
      // From the files, so a token that the page or `eva setup` saved since the start works at once,
      // and a new vault's first commit carries that token's account.
      gitEnvironment: () => {
        const saved = this.settings.saved();
        const identity = commitIdentity(options.paths, saved.config);
        return gitEnvironment({ ...this.facts, commitIdentity: identity }, saved.secrets);
      },
      githubToken: () => this.settings.saved().secrets.githubToken,
      ...(options.githubApiBaseUrl === undefined ? {} : { githubApiBaseUrl: options.githubApiBaseUrl }),
    });

    // The programs come from the start, where `main.ts` finds them. The model comes from the live settings.
    this.transcriber = createTranscriber({
      tools: () => ({ ...options.config.voice, modelPath: this.voiceModelInUse() ?? "" }),
      runner: options.runner,
      environment: ownGitEnvironment,
      temporaryRoot: options.paths.stateFolder,
      now: () => options.now().getTime(),
    });
    this.transcribe = (audio) => this.transcribeVoiceNote(audio);
    // The tool installs and the model downloads share one lock: one download at a time.
    const installLock = {
      take: (): boolean => {
        if (this.toolInstallRuns) return false;
        this.toolInstallRuns = true;
        return true;
      },
      release: (): void => {
        this.toolInstallRuns = false;
      },
    };
    this.voiceModels = new VoiceModelChooser({
      homeRoot: options.paths.root,
      modelPath: () => this.voiceModelInUse(),
      saveModelPath: (path) => this.settings.update({ voice: { modelPath: path } }),
      download: (model, path, onProgress) => installVoiceModel(path, this.toolInstallInputs(), { model, onProgress }),
      lock: installLock,
      redact: (text) => this.redact(text),
      missingPrograms: () => this.missingVoicePrograms(),
    });
    this.speechVoices = new SpeechVoiceChooser({
      homeRoot: options.paths.root,
      chosen: () => this.settings.config.speech.voices,
      saveChosen: (voices) => this.settings.update({ speech: { voices } }),
      download: (voice, onProgress) =>
        installSpeechVoice(options.paths.root, voice, this.toolInstallInputs(), onProgress),
      lock: installLock,
      redact: (text) => this.redact(text),
      piperFound: () => this.piperProgram() !== null,
      piperBuilt: piperHasBuild(
        options.toolPlaces?.platform ?? process.platform,
        options.toolInstall?.arch ?? process.arch,
      ),
    });
    // Piper reads no secret and reaches no network, so it gets the base environment only.
    this.speak = createSpeaker({
      piper: () => this.piperProgram(),
      homeRoot: options.paths.root,
      runner: options.runner,
      environment: buildChildEnvironment(options.processEnvironment, baseEnvironmentAllowlist),
      temporaryRoot: options.paths.stateFolder,
    });

    this.sessions.subscribe((event) => {
      if (event.kind === "turn_failed")
        options.logger?.log("warn", "A turn failed.", { sessionId: event.sessionId, reason: event.reason });
      if (event.kind === "turn_failed" || event.kind === "turn_finished") this.reportEngineLogin(event);
      if (event.kind === "session_deleted") {
        this.unsentTexts.remove(event.sessionId);
        // After the delete of one branch, its forks still name the snapshots of the turns that they took.
        // The deleted turns can also be the last that named the snapshots of a branch that went before.
        for (const id of [event.sessionId, ...(event.snapshotsOf ?? [])]) {
          const keep = refsStillNamed(this.sessions.list(), id);
          this.inBackground("The delete of the snapshots of a chat", () => this.vault.deleteSnapshots(id, keep));
        }
      }
      if (event.kind !== "turn_finished") return;
      // A turn can make a file for the Start menu to skip, such as `node_modules` in a clone or a secret
      // file in the vault. A sync with no change starts no PowerShell, so each turn can ask.
      this.requestSearchIndex();
      this.lastTurn = { ...event.usage, at: event.at, costUsd: event.costUsd };
      // The cache counts go in the log too, so a broken prompt cache shows (lesson 120).
      options.logger?.log("info", "A turn finished.", { sessionId: event.sessionId, ...event.usage });
    });

    // Every machine sends the notifications of its own chats: a satellite's chats run only there.
    const chatNotifications = new ChatNotifications({
      chatOf: (sessionId) => this.sessions.list().find((session) => session.id === sessionId) ?? null,
      onNotification: (notification) => {
        void this.pushAlert(
          {
            key: notification.key,
            level: "news",
            message: notification.body,
            at: options.now().toISOString(),
            title: notification.title,
            url: `/#/chat/${encodeURIComponent(notification.sessionId)}`,
          },
          notification.kind,
          holdingChat(notification),
          notification.sessionId,
        );
      },
    });
    /** The scheduled runs that are going on, and whether the person wrote in their chat meanwhile. */
    const scheduledRuns = new Map<string, boolean>();
    this.sessions.subscribe((event) => {
      chatNotifications.handle(event);
      // Someone who writes during a run waits for its answer, so the run is never quiet (#687).
      if (event.kind === "message_received" && event.origin !== "schedule" && event.origin !== "eva")
        if (scheduledRuns.has(event.sessionId)) scheduledRuns.set(event.sessionId, true);
    });
    this.sessions.onIdle((sessionId, state) => {
      chatNotifications.idle(sessionId, state);
    });

    // Each run of Eva's work with a prompt gets a fresh chat (#1415).
    const scheduledChats: ScheduledChatStarter = {
      createChat: (name, model) =>
        this.createAssistantSession({
          source: "schedule",
          ...(model === undefined ? {} : { model }),
          title: name,
        }).id,
      send: (sessionId, prompt) => {
        scheduledRuns.set(sessionId, false);
        chatNotifications.holdRun(sessionId);
        return this.sessions.sendWithResult(sessionId, prompt, "schedule");
      },
      answerOf: (sessionId) => ({
        // A scheduled run has a fresh chat, so each of its turns belongs to the run.
        text: this.sessions
          .get(sessionId)
          .turns.map((turn) => turn.answerText)
          .join("\n\n"),
        personWrote: scheduledRuns.get(sessionId) === true,
      }),
      endRun: (sessionId, deliver) => {
        scheduledRuns.delete(sessionId);
        chatNotifications.endRun(sessionId, deliver);
        if (deliver) {
          this.useChatDefaults(sessionId);
          return;
        }
        // A quiet run leaves nothing behind. A chat that cannot go stays, and still sends nothing.
        try {
          this.sessions.delete(sessionId);
        } catch (error) {
          options.logger?.log("warn", "Eva could not delete the chat of a quiet scheduled run.", {
            sessionId,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      },
    };
    this.evaThings =
      vaultPath === null
        ? null
        : new ThingsService({
            vaultPath,
            owner: "eva",
            clock: { now: options.now },
            timeZone,
            onChange: () => {
              this.noticeThings();
            },
          });
    const evaThings = this.evaThings;
    this.evaWork =
      vaultPath === null || evaThings === null
        ? null
        : new EvaWorkRunner({
            things: evaThings,
            chats: scheduledChats,
            clock: { now: options.now },
            isHub: () => this.role() === "hub",
            // A vault upgrade owns the vault until it ends.
            enabled: () => !upgradeIsOpen(vaultPath),
            write: (work) => this.writeEvaWork(vaultPath, work),
            intervalMinutes: () => this.settings.config.evaWork.intervalMinutes,
            calendarPass: () => this.thingCalendarPass(),
            report: (thingId, name, failure) => {
              this.alerts.report(`eva_work:${thingId}`, failure === null ? null : evaWorkProblem(name, failure));
            },
            ...(options.logger === undefined ? {} : { logger: options.logger }),
          });

    // A broken claim at start may hide another hub; a satellite never starts a second Telegram bot.
    this.lastRole = machineRole(options.config.vaultPath, this.machine, "satellite");
    const channel = options.updateChannel ?? null;
    this.updater =
      channel === null
        ? null
        : new Updater({
            channel,
            frequency: () => this.settings.config.updates.frequency,
            policy: () => this.settings.config.updates.install,
            requiredVersion: () => this.vaultNeeds(),
            // A waiting engine update runs first: the restart would lose it, as it lives in memory.
            // A restart during a tool install leaves the tool half installed (#565).
            isIdle: () =>
              !this.workRuns() && !this.toolInstallRuns && this.engineUpdater?.status().phase !== "waiting_for_idle",
            restart: options.restartForUpdate ?? ((): void => undefined),
            now: options.now,
            ...(options.logger === undefined ? {} : { logger: options.logger }),
          });
    const claudeExecutable = options.claudeExecutable ?? null;
    this.engineUpdater =
      claudeExecutable === null
        ? null
        : new EngineUpdater({
            executable: claudeExecutable,
            runner: options.runner,
            environment: engineToolEnvironment(this.facts),
            // A restart would cut `claude update` off, so it waits for Eva's own download. Once the
            // new version is in place, her restart waits for this update instead.
            isIdle: () => !this.workRuns() && !this.downloadsOwnUpdate(),
            now: options.now,
            ...(options.logger === undefined ? {} : { logger: options.logger }),
          });
  }

  /** Starts the idle sweep, the background tick and the rounds of Eva's work. */
  startBackgroundWork(): void {
    if (this.sweepTimer === null && this.options.config.sync.enabled) {
      this.sweepTimer = setInterval(() => {
        this.inBackground("The idle sweep", () => this.sweep());
      }, this.options.config.sync.sweepSeconds * 1_000);
    }
    this.backgroundTimer ??= setInterval(() => {
      this.inBackground("The vault fetch and the update check", () => this.backgroundTick());
    }, backgroundTickMs);
    const evaWork = this.evaWork;
    if (this.evaWorkTimer === null && evaWork !== null) {
      this.evaWorkTimer = setInterval(() => {
        this.inBackground("The round of Eva's work", () => evaWork.tick());
      }, evaWorkTickMs);
      // The first round runs at the start, so a new event or a question does not wait for the interval.
      this.inBackground("The round of Eva's work", () => evaWork.tick());
    }
  }

  /**
   * Once a minute: fetches the vault and checks for updates, each at the pace that the settings
   * ask for, and cleans up old files once a day.
   */
  async backgroundTick(): Promise<void> {
    // Before the guard and the fetch, which can wait for minutes: a snooze ends at the time the person chose.
    this.alerts.wakeSnoozed();
    // Before the guard too: a slow fetch must not make an alert at a start come minutes late.
    this.alertThingStarts();
    if (this.backgroundTicking) return;
    this.backgroundTicking = true;
    try {
      // The interval applies at once; sync.enabled waits for a restart, as the sweep and the turn sync do.
      await this.vault.pullIfDue({ ...this.settings.config.sync, enabled: this.options.config.sync.enabled });
      this.noticeRoleChange();
      this.cleanUpIfDue();
      // Apart from the tick: it waits for the sync queue, which a slow push can hold for minutes.
      this.inBackground("The location write", () => this.writeLocationIfDue());
      // On every computer, not only the hub: each one has its own copies and approvals (#693).
      const widgets = this.widgets;
      if (widgets !== null) this.inBackground("The widget update check", () => widgets.checkUpdates());
      this.noticeDefaultEngine();
      // The engine update starts first, so Eva's own update sees it and waits. It runs apart:
      // its download can take minutes, and the next ticks must still fetch the vault.
      const engineUpdater = this.engineUpdater;
      if (engineUpdater !== null) this.runEngineUpdate(() => engineUpdater.tick());
      await this.updater?.tick();
      this.noticeUpdateState();
    } finally {
      this.backgroundTicking = false;
    }
  }

  /**
   * The calendar pass of the Things, on the hub (#1414). Each round of Eva's work runs it (#1415), never inside
   * `vault.exclusive`: each write of the pass waits for it.
   */
  async thingCalendarPass(): Promise<void> {
    if (this.role() === "hub") await this.thingCalendar?.pass();
  }

  /**
   * A change that `eva things` made in its own process (#1426). Eva syncs each changed Thing with its calendar event
   * at once, as for a change of her own, and tells each open page. A path that is no Thing changes nothing: the
   * periodic pass still sees every file.
   */
  thingsChanged(report: ThingsReport): void {
    this.noticeThings();
    const calendar = this.thingCalendar;
    const things = this.personThings;
    if (calendar === null || things === null || this.role() !== "hub") return;
    // The command must not wait for Google, so the sync goes on after the answer.
    this.inBackground("The calendar events of the Things that eva things changed", () =>
      this.syncReportedThings(calendar, things, report),
    );
  }

  /** One file that Eva cannot read or sync must not stop the others. */
  private async syncReportedThings(
    calendar: ThingCalendar,
    things: ThingsService,
    report: ThingsReport,
  ): Promise<void> {
    for (const path of report.paths) {
      // A Thing of Eva has no calendar event: the pages already heard of it.
      if (isEvaWorkPath(path)) continue;
      try {
        await calendar.changed(things.get(path));
      } catch (error) {
        if (isEvaError(error) && error.code === "thing_not_found") continue;
        this.options.logger?.log("error", "The calendar event of a Thing failed.", {
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  /** Each open page hears of every change of the Things, from any front end or from `eva things` (#1426). */
  onThingsChanged(listener: (event: ThingsChangedEvent) => void): () => void {
    this.thingsListeners.add(listener);
    return () => {
      this.thingsListeners.delete(listener);
    };
  }

  /**
   * One operation can write a Thing, the Needs and the session: the pages get one event for them all. A listener runs
   * after the write, so it never breaks it.
   */
  private noticeThings(): void {
    if (this.thingsNoticePending) return;
    this.thingsNoticePending = true;
    queueMicrotask(() => {
      this.thingsNoticePending = false;
      for (const listener of this.thingsListeners) {
        try {
          listener(thingsChangedEvent);
        } catch (error) {
          this.options.logger?.log("warn", "A page did not get the change of the Things.", {
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }
    });
  }

  /** The person's answer to the question about a calendar event that someone edited (#1414). Only the hub asks. */
  async answerThingCalendar(thingId: string, answer: CalendarAnswer): Promise<void> {
    if (this.role() === "hub") await this.thingCalendar?.answer(thingId, answer);
  }

  /**
   * Eva's own alert at the start of each narrow Thing, when she cannot write calendar events (#1414). It runs each
   * minute on the hub.
   */
  private alertThingStarts(): void {
    const calendar = this.thingCalendar;
    // Before the first pass, Eva does not know yet whether the calendar alerts: the window waits for it.
    if (calendar?.canWrite === null) return;
    const from = this.lastThingStartCheck;
    const to = this.options.now();
    this.lastThingStartCheck = to;
    if (calendar?.canWrite !== false || this.role() !== "hub") return;
    try {
      for (const { thing } of calendar.startsBetween(from, to))
        this.alerts.notify(`thing_start:${thing.id ?? ""}`, "news", `"${thing.name ?? ""}" starts now.`);
    } catch (error) {
      // A Thing that Eva cannot read must not stop the rest of the tick.
      this.options.logger?.log("warn", "Eva could not check the starts of the Things.", {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * Runs a write of the calendar sync between two sync steps. It waits, with null, during a turn or a vault upgrade:
   * the next pass writes it. Only the hub writes.
   */
  private async writeThingCalendar<Result>(
    vaultPath: string,
    work: () => Result,
  ): Promise<{ readonly done: Result } | null> {
    if (this.role() !== "hub" || upgradeIsOpen(vaultPath)) return null;
    return this.vault.exclusive(() => (this.vaultTurnRunning() || upgradeIsOpen(vaultPath) ? null : { done: work() }));
  }

  /**
   * Runs a write of Eva's work under the vault lock (#1415). A vault upgrade can open during a round: the write then
   * throws, and the Thing waits for the next round.
   */
  private writeEvaWork<Result>(vaultPath: string, work: () => Result): Promise<Result> {
    return this.vault.exclusive(() => {
      if (upgradeIsOpen(vaultPath)) throw new EvaError("thing_busy", "A vault upgrade runs now.");
      return work();
    });
  }

  /** "hub" when this machine runs Telegram and Eva's work. */
  role(): MachineRole {
    return machineRole(this.options.config.vaultPath, this.machine, this.lastRole);
  }

  /**
   * Calls the listener when the person saves, changes or removes the Telegram bot token, so the
   * bot follows with no restart. Returns an unsubscribe.
   */
  onTelegramTokenChange(listener: () => Promise<void>): () => void {
    this.telegramTokenListeners.add(listener);
    return () => {
      this.telegramTokenListeners.delete(listener);
    };
  }

  /** Calls the listener when this machine becomes the hub or stops being it. Returns an unsubscribe. */
  onRoleChange(listener: (role: MachineRole) => void): () => void {
    this.roleListeners.add(listener);
    return () => {
      this.roleListeners.delete(listener);
    };
  }

  /** "Make this machine the hub": writes the claim, and pushes it so the old hub sees it at its next fetch. */
  async becomeHub(): Promise<EvaStatus> {
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath !== null && readHubClaim(vaultPath)?.machine !== this.machine) {
      claimHub(vaultPath, this.machine, this.options.now());
      this.options.logger?.log("info", "This machine is now the hub.", { machine: this.machine });
      await this.syncVault();
    }
    this.noticeRoleChange();
    return this.status();
  }

  /** The computers that run Eva with this vault, the hub first, for the Devices page. */
  computers(): ComputerSummary[] {
    return listComputers(this.options.config.vaultPath, this.machine, evaVersion, this.role());
  }

  /** "Sync now": brings the remote's changes in, then commits and pushes this machine's changes. */
  syncVault(): Promise<SyncNowState> {
    return this.vault.syncNow();
  }

  /** The vault notes that conflict now, so a phone can pick a version of each. */
  vaultConflicts(): Promise<VaultConflictReport> {
    return this.vault.conflicts();
  }

  /** A pick for one conflicted note; see `VaultUpkeep.resolve`. */
  resolveVaultConflict(path: string, choice: ConflictChoice): Promise<ConflictResolution> {
    return this.vault.resolve(path, choice);
  }

  updateStatus(): UpdateStatus | null {
    return this.updater?.status() ?? null;
  }

  async checkForUpdate(): Promise<UpdateStatus | null> {
    const status = (await this.updater?.check()) ?? null;
    this.noticeUpdateState();
    return status;
  }

  /**
   * A check for the Versions page, as fresh as the latest tool versions. The automatic check
   * can be a week old or off, but the page must show a new Eva as it shows a new tool.
   */
  async checkForUpdateIfStale(): Promise<UpdateStatus | null> {
    const status = this.updateStatus();
    if (status === null) return null;
    const keepMs = status.failedStep === "check" ? latestToolFailureKeepMs : latestToolKeepMs;
    const checkedAt = status.lastCheckAt === null ? null : Date.parse(status.lastCheckAt);
    if (checkedAt !== null && this.options.now().getTime() - checkedAt < keepMs) return status;
    return this.checkForUpdate();
  }

  /**
   * Installs `version`, or the newest one that the policy allows, as soon as no chat runs a turn,
   * then restarts. Throws for a version that is not a newer release.
   */
  async updateNow(version?: string): Promise<UpdateStatus | null> {
    const status = (await this.updater?.updateNow(version)) ?? null;
    this.noticeUpdateState();
    return status;
  }

  /** The newest releases with what each one changed, also for a source checkout. */
  async changelog(): Promise<ChangelogEntry[]> {
    const now = this.options.now().getTime();
    const kept = this.changelogCache;
    if (kept !== null) {
      const found = await kept.lookup;
      if (now - kept.at < (found instanceof EvaError ? latestToolFailureKeepMs : latestToolKeepMs)) {
        if (found instanceof EvaError) throw found;
        return found;
      }
    }
    const lookup = publishedReleaseNotes(
      this.options.githubApiBaseUrl === undefined ? {} : { apiBaseUrl: this.options.githubApiBaseUrl },
    ).then(
      (releases) => changelogEntries(releases.slice(0, changelogLength), evaVersion),
      (error: unknown) =>
        error instanceof EvaError ? error : new EvaError("update_failed", "GitHub gave no list of releases."),
    );
    this.changelogCache = { lookup, at: now };
    const found = await lookup;
    if (found instanceof EvaError) throw found;
    return found;
  }

  engineUpdateStatus(): EngineUpdateStatus | null {
    if (this.engineUpdater === null) return null;
    const status = this.engineUpdater.status();
    if (status.last === null) return status;
    // The detail is the output of `claude update`, which a page shows.
    const detail = status.last.detail === null ? null : this.redact(status.last.detail);
    return { ...status, last: { ...status.last, detail } };
  }

  /**
   * Starts the Tailscale install and answers at once: a download or an administrator
   * prompt can outlast an HTTP request. The status shows the outcome. Null: phone access is off.
   */
  installTailscale(): RemoteAccess | null {
    const remoteAccess = this.options.remoteAccess ?? null;
    if (remoteAccess === null) return null;
    // A promise that nobody awaits must never end Eva silently (lesson 50).
    void remoteAccess
      .install()
      .then((access) => {
        // Only the install and start steps carry an install failure; another step's problem is not one.
        if (access.problem !== null && (access.step === "install" || access.step === "start"))
          this.options.logger?.log("warn", "Tailscale install failed.", { problem: access.problem });
      })
      .catch((error: unknown) => {
        this.options.logger?.log("error", "Tailscale install failed.", {
          reason: error instanceof Error ? error.message : String(error),
        });
      });
    return remoteAccess.current();
  }

  /** Asks Tailscale for a fresh sign-in link. Null: phone access is off. */
  async signInToTailscale(): Promise<RemoteAccess | null> {
    return (await this.options.remoteAccess?.signIn()) ?? null;
  }

  /**
   * Starts `claude update` as soon as no chat runs a turn, and answers at once: the update can
   * outlast an HTTP request. Null when no claude program was found.
   */
  updateEngine(): EngineUpdateStatus | null {
    const updater = this.engineUpdater;
    if (updater === null) return null;
    this.runEngineUpdate(() => updater.updateNow());
    return this.engineUpdateStatus();
  }

  /**
   * Restarts Eva at once, through the same path as an update (exit code 4 under systemd, a new
   * copy elsewhere). A running turn stops; the front end asks the person to confirm first.
   */
  restart(): void {
    this.options.logger?.log("info", "Eva restarts on request.");
    setTimeout(() => {
      this.options.restartForUpdate?.();
    }, restartDelayMs);
  }

  /** Calls the listener with each alert. Returns an unsubscribe. */
  onAlert(listener: (alert: Alert) => Promise<void> | void): () => void {
    return this.alerts.onAlert(listener);
  }

  /**
   * Keeps a location from the phone, with the time when the phone took it. True when Eva kept it:
   * she drops an older point, and keeps a live stream at most once a minute. Only the hub keeps it,
   * because only the hub runs Eva's work and Telegram. The write to the vault follows when it
   * is due.
   */
  saveLocation(input: LocationInput, source: LocationSource, takenAt: Date, shared: boolean): boolean {
    if (this.role() !== "hub") {
      throw new EvaError("setting_forbidden", "Only the hub computer keeps your location. Open its page to send it.");
    }
    const kept = this.locations.keep(input, source, takenAt, shared);
    if (kept) this.inBackground("The location write", () => this.writeLocationIfDue());
    return kept;
  }

  /**
   * Where the person is: the phone's location from the last 24 hours, or else the home place of
   * `Life/About me.md`. Null when Eva knows neither. The hub can know a newer point than the note.
   */
  currentPlace(): CurrentPlace | null {
    const last = this.locations.newest();
    if (last !== null && this.options.now().getTime() - Date.parse(last.at) < locationFreshMs) {
      const { latitude, longitude, accuracy, source, at } = last;
      return { latitude, longitude, accuracy, source, at };
    }
    const vaultPath = this.options.config.vaultPath;
    const home = vaultPath === null ? null : readHomePlace(vaultPath);
    return home === null ? null : { latitude: home.lat, longitude: home.lon, accuracy: null, source: "home", at: null };
  }

  /**
   * True when the phone's recent point is near the home place of `Life/About me.md`, false when it
   * is far. Null with no recent point or no home place. Eva asks no outside service for a place name,
   * so this is the only "where" that the Status card of Settings can show (#1251).
   */
  nearHome(): boolean | null {
    const place = this.currentPlace();
    const vaultPath = this.options.config.vaultPath;
    const home = place === null || place.source === "home" || vaultPath === null ? null : readHomePlace(vaultPath);
    if (place === null || home === null) return null;
    const moved = distanceMeters(place, { latitude: home.lat, longitude: home.lon });
    // A blurry point, such as one from a cell tower, cannot say that the person left.
    return moved <= Math.max(homeRadiusMeters, place.accuracy ?? 0);
  }

  /**
   * Writes the hub's newest point into `Life/About me.md` when it is due, between two sync steps
   * and never during an Assistant turn. The next sync carries the change. `endingTurn` is the chat
   * whose turn ends now: Eva writes before its snapshot, so an undo of that turn stays whole.
   */
  private async writeLocationIfDue(endingTurn?: string): Promise<void> {
    if (this.role() !== "hub") {
      // Only the hub writes, so a former hub has no location problem any more.
      this.alerts.report("last_location", null);
      return;
    }
    if (!this.locations.hasWork) return;
    // The upgrade branch holds only the upgrade and the notes of other chats: the point waits for its end (#773).
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath !== null && upgradeIsOpen(vaultPath)) return;
    // One job in the sync queue is enough. The end of a turn still queues its own, before its snapshot.
    const queues = endingTurn === undefined;
    if (queues && this.locationWriteQueued) return;
    if (queues) this.locationWriteQueued = true;
    try {
      await this.vault.exclusive(() => {
        // From here on, a new point needs a new job.
        if (queues) this.locationWriteQueued = false;
        if (this.vaultTurnRunning(endingTurn)) return;
        // A vault upgrade can start while the job waits in the queue.
        if (vaultPath !== null && upgradeIsOpen(vaultPath)) return;
        const problem = lastLocationProblem(
          this.locations.writeIfDue(),
          vaultPath === null ? undefined : aboutMeFileOf(vaultPath),
        );
        if (problem !== "keep") this.alerts.report("last_location", problem);
      });
    } catch (error) {
      // A locked note or a full disk must not stop the background tick or the end of a turn.
      const reason = error instanceof Error ? error.message : String(error);
      this.options.logger?.log("warn", "Eva could not save the location in the vault.", { reason });
      this.alerts.report(
        "last_location",
        lastLocationWriteProblem(reason, vaultPath === null ? undefined : aboutMeFileOf(vaultPath)),
      );
    } finally {
      if (queues) this.locationWriteQueued = false;
    }
  }

  /** The public key that a device needs to subscribe, and whether this machine sends the alerts. */
  pushKey(): { readonly publicKey: string; readonly isHub: boolean } {
    return { publicKey: this.webPush.publicKey(), isHub: this.role() === "hub" };
  }

  pushDevices(): PushDevice[] {
    return this.webPush.devices();
  }

  /** `deviceToken` is the caller's device login, or null for a login with the token. */
  subscribePush(subscription: PushSubscriptionInput, label: string, deviceToken: string | null): void {
    const device = deviceToken === null ? undefined : this.deviceLogins.list(deviceToken).find((each) => each.current);
    this.webPush.subscribe(subscription, label, device?.id ?? null);
  }

  unsubscribePush(endpoint: string): boolean {
    return this.webPush.unsubscribe(endpoint);
  }

  /** False when the device has no subscription. */
  setPushKinds(endpoint: string, kinds: readonly NotificationKind[]): boolean {
    return this.webPush.setKinds(endpoint, kinds);
  }

  /**
   * A page of a device is in view, with the chats that it shows, or went out of view. Eva sends
   * that device no alert while one of its pages is in view, and no chat's answer while one of its
   * pages shows that chat. `chats` null: a page from before #614, which holds back every chat's push.
   * `endpoint` null: the device gets no notifications. `active`: the person used the page a short
   * time ago, so Eva sends no device a notification of a chat that the page shows (#1136).
   * False when Eva keeps no claim: the address has no subscription, or too many pages claim.
   */
  markPushInView(
    endpoint: string | null,
    pageId: string,
    inView: boolean,
    chats: readonly string[] | null = [],
    active = false,
  ): boolean {
    return this.webPush.markInView(endpoint, pageId, inView, chats, active);
  }

  /** Sends a test notification to the devices only, not to Telegram. */
  async testPush(): Promise<void> {
    await this.pushAlert(
      {
        key: "push_test",
        level: "news",
        message: "This is a test notification from Eva.",
        at: this.options.now().toISOString(),
      },
      null,
    );
  }

  /**
   * The newest alerts, newest first: a device shows the first one after a push. With an endpoint,
   * only the alerts that went to that device.
   */
  recentNotifications(endpoint: string | null = null): readonly PushedAlert[] {
    return this.recentAlerts
      .filter((entry) => endpoint === null || entry.endpoints.has(endpoint))
      .map((entry) => entry.alert);
  }

  /**
   * `kind` null is a test: it goes to every device. `sessionId`: the chat whose page in view holds
   * the alert back, or null for any page in view. `readChat`: the chat of the alert, which goes to
   * no device while the person reads that chat on any device.
   */
  private async pushAlert(
    alert: PushedAlertInput,
    kind: NotificationKind | null,
    sessionId: string | null = null,
    readChat: string | null = null,
  ): Promise<void> {
    const endpoints = this.webPush.recipients(kind, sessionId, readChat);
    // An entry for nobody would push the entries of the other devices out of the short list.
    if (kind !== null && endpoints.length === 0) return;
    this.pushedCount += 1;
    // The entry goes in the list first: a device reads the list as soon as the push wakes it.
    this.recentAlerts.unshift({ alert: { ...alert, seq: this.pushedCount }, endpoints: new Set(endpoints) });
    this.recentAlerts.splice(recentAlertCount);
    await this.webPush.notify(endpoints);
  }

  /** A turn end of an engine tells whether its login works. Another failure says nothing about it. */
  private reportEngineLogin(event: Extract<SessionEvent, { kind: "turn_failed" | "turn_finished" }>): void {
    if (event.kind === "turn_failed" && event.loginExpired !== true) return;
    // A chat that was deleted meanwhile no longer names its engine.
    const engine = this.sessions.list().find((session) => session.id === event.sessionId)?.engine;
    if (engine === undefined) return;
    // The running engines got their provider at start.
    const providerInUse =
      engine === "claude-code" &&
      claudeProviderVariables(
        this.options.config.engines.claudeCode.provider,
        this.options.secrets.claudeProviderKey,
      ) !== null;
    this.alerts.report(
      `engine_login:${engine}`,
      event.kind === "turn_failed" ? engineLoginProblem(engine, providerInUse) : null,
    );
  }

  /** A front end reports a problem that only it can see, such as a Telegram poll that fails. */
  reportProblem(key: string, problem: AlertProblem | null): void {
    this.alerts.report(key, problem);
  }

  /**
   * The person dismissed an open problem. It stays listed, but the visor stops counting it,
   * until it rises to an error or clears. False when no such problem is open.
   */
  hideProblem(key: string): boolean {
    if (key === vaultStructureKey) return this.readVaultStructureWarning();
    if (this.plainHistory.read(key)) {
      // Read means closed: a restart opens only an unread notice again.
      this.alerts.hide(key);
      this.alerts.dismiss(key);
      return true;
    }
    return this.alerts.hide(key);
  }

  /**
   * The person snoozed an open problem until a time, such as tomorrow morning (#1315). Unlike a
   * dismiss, a snooze closes no notice: the notice comes back at that time.
   */
  snoozeProblem(key: string, until: string): "snoozed" | "not_open" | "past_time" {
    return this.alerts.snooze(key, until);
  }

  /** The person brought back a snoozed or dismissed problem (#1315). */
  showProblem(key: string): boolean {
    return this.alerts.show(key);
  }

  /** The notification history, oldest first. */
  notifications(): NotificationsView {
    return { entries: this.alerts.historyEntries() };
  }

  /** A read is no fix, so "all" leaves the open problems as they are (#1315). */
  markNotificationsRead(choice: { readonly seqs: readonly number[] } | { readonly all: true }): NotificationsView {
    if ("all" in choice) this.alerts.markAllRead();
    else this.alerts.markRead(choice.seqs);
    return this.notifications();
  }

  /**
   * Reports the migrations that ran at start. Call it after the Telegram bot starts, so that a
   * failure reaches Telegram on the hub.
   */
  reportStartMigrations(result: StartMigrations): void {
    this.reportMigrationRun("machine", result.machine);
    if (result.vault !== null) this.reportMigrationRun("vault", result.vault);
    if (result.vault?.kind === "done") this.alignTemplate();
    this.noticeVaultAhead();
    this.reportVaultStructure();
    this.noticeVaultPlaces();
    // A restart lost the open notices about plain versions: the unread ones open again, unsent (#1110).
    this.plainHistory.reopen();
    // Neither sandbox says anything when it cannot start, so Eva looks herself (#711). Each engine
    // has one now: Claude Code its own, pi the same library around its shell (#759).
    if (this.options.engines.length > 0) {
      void (this.options.shellWallGap?.() ?? Promise.resolve(null)).then((gap) => {
        this.shellSandbox = gap === null;
        const problem = shellWallProblem(gap);
        // A gap that no step of the person closes would wait in "Needs you" forever (#825).
        if (problem !== null && gap?.fixable === false) this.alerts.notifyOnce("shell_wall", "news", problem.message);
        else this.alerts.report("shell_wall", problem);
      });
      this.alerts.report("bwrap_profile_left", bwrapProfileProblem(this.options.bwrapProfileLeft?.() ?? false));
      void (this.options.nestedSandbox?.() ?? Promise.resolve(false)).then((works) => {
        this.socketFilter = works;
      });
    }
    this.requestSearchIndex();
    this.noticeVaultSecrets();
    this.encryptVaultSecrets();
  }

  /** Syncs the vault's rules in the Windows Search index, in the background (#942). */
  private requestSearchIndex(): void {
    const searchIndex = this.searchIndex;
    if (searchIndex !== null) this.inBackground("The Windows Search sync", () => searchIndex.request());
  }

  /**
   * Encrypts each plain secret file that a commit already holds, such as one that a new default of
   * this version matches, or one from before the password (#707). The next save commits them.
   */
  private encryptVaultSecrets(): void {
    void this.vault.encryptSecrets().then(
      () => this.noticeVaultSecrets(),
      (error: unknown) =>
        this.options.logger?.log("warn", "Eva could not encrypt the vault's secret files at start.", {
          reason: error instanceof Error ? error.message : String(error),
        }),
    );
  }

  /**
   * The person's facts that the web page uses, from `Life/About me.md`, and the facts that Eva
   * still needs. Null when no vault is configured.
   */
  async personalFacts(): Promise<PersonalFactsView | null> {
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath === null) return null;
    // The first commit never changes, so one git call serves every read.
    this.vaultFirstCommit ??= firstCommitDay(vaultPath, this.options.runner, this.gitEnvironmentForReads);
    const firstCommit = await this.vaultFirstCommit;
    const about = readAboutMe(vaultPath);
    // The most useful fact first: the new chat page asks for one at a time.
    const missing = (["birthDate", "region"] as const).filter((key) => about[key] === null);
    return {
      name: about.name,
      birthDate: about.birthDate,
      region: about.region,
      hemisphere: about.hemisphere,
      installedOn: installedOn(vaultPath, firstCommit),
      missing,
    };
  }

  /**
   * The state of each template part of the vault, with no change, and whether this machine takes
   * the person's choice. Null when no vault is configured.
   */
  templateParts(): { readonly parts: TemplatePart[]; readonly canChoose: boolean } | null {
    const parts = this.templateAlignment?.list();
    return parts === undefined ? null : { parts, canChoose: this.role() === "hub" };
  }

  /** The person's choice for a part that differs: this Eva's version, or their own. */
  chooseTemplateVersion(path: string, choice: "new" | "mine"): TemplatePart[] {
    const alignment = this.templateAlignment;
    if (alignment === null) throw new EvaError("vault_not_found", "No vault is configured.");
    // Only the hub writes the template parts, so two machines never race on one file.
    if (this.role() !== "hub") {
      throw new EvaError(
        "setting_forbidden",
        "Only the hub computer changes the template parts. Open its page to choose.",
      );
    }
    const parts = choice === "new" ? alignment.useNew(path) : alignment.keepMine(path);
    this.alerts.report("template_alignment", alignmentProblem(parts));
    return parts;
  }

  /**
   * The essential places that the vault lacks (#1183). Empty with no vault, or before its clone: the
   * folder is missing or empty. A folder without git is a vault too, and gets the same check.
   * Null while a vault upgrade is open: the upgrade moves places, so the check waits for its end.
   */
  missingVaultPlaces(): MissingVaultPlace[] | null {
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath === null || !holdsFiles(vaultPath)) return [];
    if (upgradeIsOpen(vaultPath)) return null;
    return missingVaultPlaces(vaultPath, readLifePlaces(vaultPath));
  }

  /** Warns while a place is missing, on every machine of the vault. The relay leaves it out. */
  private noticeVaultPlaces(): void {
    const missing = this.missingVaultPlaces();
    if (missing !== null) this.alerts.report(vaultPlacesKey, vaultPlacesProblem(missing));
  }

  /**
   * "Create them": writes each missing place, then saves through the vault sync. Any machine of the
   * vault can do it, so a phone fixes the vault with the hub offline. A running turn saves the files
   * at its end, as it saves the files that its agent writes: an Assistant chat runs this too.
   */
  async createVaultPlaces(): Promise<VaultPlacesResult> {
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath === null || !holdsFiles(vaultPath))
      throw new EvaError("vault_not_found", "No vault is configured, or its folder is empty.");
    const refuseOnUpgrade = (): void => {
      // The upgrade branch must hold only the upgrade and the notes written meanwhile (#773).
      if (upgradeIsOpen(vaultPath))
        throw new EvaError(
          "vault_upgrade_refused",
          "A vault upgrade is open. Finish or drop it first: it may create these places itself.",
        );
    };
    refuseOnUpgrade();
    // The pull first: another computer may have created a place already.
    if (!this.vaultTurnRunning()) await this.vault.pull();
    const result = await this.vault.exclusive(() => {
      refuseOnUpgrade();
      // The name of the GitHub account, when Eva knows it, as the issue asks. The about-me skill fills the rest.
      const name = loadGitHubAccount(this.options.paths)?.name ?? unnamedOwner;
      return createVaultPlaces(vaultPath, readLifePlaces(vaultPath), name);
    });
    if (result.created.length > 0 && !this.vaultTurnRunning()) await this.vault.save();
    this.noticeVaultPlaces();
    return { ...result, missing: this.missingVaultPlaces() ?? [] };
  }

  /** The line for a new Assistant chat while a place is missing, or null (#1183). */
  private vaultPlacesLine(): string | null {
    return vaultPlacesPromptLine(this.missingVaultPlaces() ?? []);
  }

  /**
   * The vault's structure version, the newest one that this Eva knows, and what the newer ones
   * change (#773). Null when no vault is configured.
   */
  vaultStructure(): VaultStructureView | null {
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath === null || !existsSync(vaultPath)) return null;
    const current = readVaultStructure(vaultPath);
    return {
      current,
      available: newestStructureVersion,
      summary: pendingSummary(current),
      canUpgrade: this.role() === "hub",
    };
  }

  /** Runs one step of a vault upgrade for the `vault-upgrade` skill, and returns its report (#773). */
  async upgradeVault(action: UpgradeAction): Promise<string> {
    if (this.vaultUpgrade === null) throw new EvaError("vault_not_found", "No vault is configured.");
    try {
      return await this.vaultUpgrade.run(action);
    } finally {
      // The status and the sync alert follow the branch at once: paused, or syncing again.
      this.vault.reportState();
      // A finish clears the warning, and an undo brings it back (#801).
      this.reportVaultStructure();
      this.noticeVaultPlaces();
    }
  }

  /**
   * Warns the hub while a newer vault structure exists, until the person reads the warning of that
   * version or the vault reaches it (#801). The phone hears it once for each version: the hub's
   * state file keeps the version, so a restart opens the warning again unsent (#773).
   */
  private reportVaultStructure(): void {
    const view = this.vaultStructure();
    const path = this.options.paths.vaultStructureState;
    const notices = readStructureNotices(path);
    if (view === null || this.role() !== "hub" || view.available <= view.current || notices.read >= view.available) {
      this.alerts.dismiss(vaultStructureKey);
      return;
    }
    let send = notices.announced < view.available;
    if (send) {
      try {
        writeStructureNotices(path, { ...notices, announced: view.available });
      } catch (error) {
        // A phone alert at each start is worse than none: the center still shows the warning, unsent.
        this.options.logger?.log("warn", "Eva could not record the vault structure notice.", { reason: String(error) });
        send = false;
      }
    }
    const problem = {
      level: "warn" as const,
      message: structureWarning(view.available, view.current),
      resolvedMessage: "",
    };
    this.alerts.notice(vaultStructureKey, problem, send);
  }

  /** The person read the warning: it goes, and stays gone for this version, as the issue asks (#801). */
  private readVaultStructureWarning(): boolean {
    const view = this.vaultStructure();
    if (view === null || !this.alerts.problemDetails().some((problem) => problem.key === vaultStructureKey))
      return false;
    const path = this.options.paths.vaultStructureState;
    try {
      writeStructureNotices(path, { ...readStructureNotices(path), read: view.available });
    } catch (error) {
      this.options.logger?.log("warn", "Eva could not record that the vault structure warning is read.", {
        reason: String(error),
      });
    }
    // The hide marks the warning's entries as read; the dismiss closes it.
    this.alerts.hide(vaultStructureKey);
    this.alerts.dismiss(vaultStructureKey);
    return true;
  }

  /**
   * The line for the first new Assistant chat on the hub after the alert, once. Null for every other chat:
   * the Settings card keeps offering the upgrade (#773).
   */
  private takeVaultStructureLine(): string | null {
    const view = this.vaultStructure();
    if (view === null || this.role() !== "hub" || view.available <= view.current) return null;
    const path = this.options.paths.vaultStructureState;
    const notices = readStructureNotices(path);
    if (notices.announced < view.available || notices.prompted >= notices.announced) return null;
    try {
      writeStructureNotices(path, { ...notices, prompted: notices.announced });
    } catch {
      return null;
    }
    return structurePromptLine(view.available, view.current);
  }

  /**
   * Brings the vault's template parts up to date on the hub, after the vault migrations. Only the
   * hub writes them, so two machines never race on one file. A part that the person changed raises an alert.
   */
  private alignTemplate(): void {
    const alignment = this.templateAlignment;
    const vaultPath = this.options.config.vaultPath;
    if (alignment === null || vaultPath === null || !existsSync(vaultPath) || this.role() !== "hub") return;
    // The upgrade branch must hold only the upgrade's work and the notes written meanwhile (#773).
    if (upgradeIsOpen(vaultPath)) return;
    try {
      this.alerts.report("template_alignment", alignmentProblem(alignment.align()));
    } catch (caught) {
      // A vault from a newer Eva refuses the write, and its own alert already says so.
      this.options.logger?.log("warn", "The template alignment did not run.", { error: String(caught) });
    }
  }

  /**
   * Checks the template parts again after a sync: a pull can bring a choice or a fix that the
   * person made by hand. Only the hub raises the alert, so it never shows twice.
   */
  private noticeTemplateParts(): void {
    const alignment = this.templateAlignment;
    const vaultPath = this.options.config.vaultPath;
    if (alignment === null || vaultPath === null || !existsSync(vaultPath)) return;
    this.alerts.report("template_alignment", this.role() === "hub" ? alignmentProblem(alignment.list()) : null);
  }

  /**
   * Raises an alert while the default engine has no program, so a failed chat has a reason on the
   * phone. Call it after the Telegram bot starts. Chats read the engines at start, so the start value counts.
   */
  noticeDefaultEngine(): void {
    const engine = this.options.config.engines.default;
    const state = this.options.engines.some((loaded) => loaded.name === engine)
      ? "loaded"
      : (this.options.locateEngine?.(engine) ?? null) === null
        ? "missing"
        : "installed";
    this.alerts.report(
      "default_engine",
      engineMissingProblem(engine, state, this.options.toolPlaces?.platform ?? process.platform),
    );
    this.alerts.report("default_engine_restart", engineRestartProblem(engine, state));
  }

  /** The start found the marker of a run that never stopped cleanly. */
  reportUncleanExit(): void {
    this.alerts.notify("unclean_exit", "warn", uncleanExitMessage);
  }

  /** The last warnings and errors of Eva's own log, at most 100. */
  recentLogs(query: RecentLogQuery): LogEntry[] {
    const limit = Math.min(Math.max(Math.floor(query.limit), 0), maxLogEntries);
    if (limit === 0) return [];
    return readRecentLogEntries(this.options.paths.logsFolder, { minimumLevel: query.minimumLevel, limit });
  }

  /** Resolves when no work runs (see `workRuns`), or after the timeout. */
  async idle(timeoutMs = 60_000): Promise<void> {
    const started = Date.now();
    while (this.workRuns()) {
      if (Date.now() - started > timeoutMs) return;
      await Bun.sleep(20);
    }
  }

  /**
   * True while a chat runs a turn or holds a gathered message, a Thing of Eva runs, or `claude
   * update` runs. A run has a moment between its new chat and its first message
   * (lesson 92). Eva's own update must not restart her during `claude update`.
   */
  private workRuns(): boolean {
    return (
      this.engineUpdater?.status().phase === "updating" ||
      this.evaWork?.isRunningThing() === true ||
      this.sessions.list().some((session) => this.sessions.isActive(session.id))
    );
  }

  stop(): void {
    this.claudeLogin.stop();
    this.options.piLogin?.stop();
    this.githubLogin.stop();
    if (this.sweepTimer !== null) clearInterval(this.sweepTimer);
    if (this.backgroundTimer !== null) clearInterval(this.backgroundTimer);
    this.sweepTimer = null;
    this.backgroundTimer = null;
    if (this.evaWorkTimer !== null) clearInterval(this.evaWorkTimer);
    this.evaWorkTimer = null;
  }

  /** Saves changes made outside a turn. It never runs during an Assistant turn (lessons 22, 30). */
  sweep(): Promise<VaultSyncState["status"]> {
    return this.vault.sweep();
  }

  /** Asks each tool for its version, so a phone sees them as `eva doctor` does. */
  async versions(): Promise<EvaVersions> {
    const claude = this.options.claudeExecutable ?? null;
    const pi = this.options.config.engines.pi.executable;
    const tools = await readToolVersions({
      platform: process.platform,
      userHome: homedir(),
      standalone: false,
      ...this.options.toolPlaces,
      runner: this.options.runner,
      environment: engineToolEnvironment(this.facts),
      executables: { ...(claude === null ? {} : { "claude-code": claude }), ...(pi === null ? {} : { pi }) },
    });
    const found = (program: string): boolean => tools.some((tool) => tool.program === program && tool.version !== null);
    return {
      eva: evaVersion,
      tools: tools.map((tool) => ({ ...tool, version: tool.version === null ? null : this.redact(tool.version) })),
      voiceNotes: {
        missing: [
          ...(found("ffmpeg") ? [] : (["ffmpeg"] as const)),
          ...(found("whisper-cli") ? [] : (["whisper-cli"] as const)),
          ...(existsSync(this.voiceModelPath()) ? [] : (["speech model"] as const)),
        ],
        on: this.voiceNotesOn(),
      },
    };
  }

  /** The configured model, or where the machine default looks for it. */
  private voiceModelPath(): string {
    return this.voiceModelInUse() ?? defaultVoiceModelPath(this.options.paths.root);
  }

  /**
   * True when the model file and both programs are here. A program can still fail to start, such
   * as whisper-cli without its OpenMP library, and the note then names the fix. A model chosen in
   * Settings applies at once, but the programs come from the start, so a new install needs a restart.
   */
  private voiceNotesOn(): boolean {
    const model = this.voiceModelInUse();
    return model !== null && existsSync(model) && this.missingVoicePrograms().length === 0;
  }

  /** The voice programs that the start found nowhere: a path that does not exist, or a name not on the PATH. */
  private missingVoicePrograms(): ("ffmpeg" | "whisper-cli")[] {
    const { ffmpegExecutable, whisperExecutable } = this.options.config.voice;
    const places = this.options.voiceProgramPlaces ?? { which: (name: string) => Bun.which(name), exists: existsSync };
    const found = (program: string): boolean => voiceProgramFound(program, places);
    return [
      ...(found(ffmpegExecutable) ? [] : (["ffmpeg"] as const)),
      ...(found(whisperExecutable) ? [] : (["whisper-cli"] as const)),
    ];
  }

  /** The model that voice notes use now, or null: a model chosen in Settings applies at once. */
  private voiceModelInUse(): string | null {
    return this.settings.config.voice.modelPath;
  }

  /**
   * Piper: the program that the settings name, else Eva's own copy, never the PATH. Read at each part, so
   * an install from the Read aloud card needs no restart. Null when the machine has none.
   */
  private piperProgram(): string | null {
    const places = this.options.voiceProgramPlaces ?? { which: (name: string) => Bun.which(name), exists: existsSync };
    const own = ownVoicePrograms(
      this.options.toolPlaces?.platform ?? process.platform,
      this.options.toolPlaces?.userHome ?? homedir(),
      this.options.processEnvironment,
    ).piper;
    // Never a bare `piper` from the PATH: on a Linux desktop it is often a mouse settings program.
    const configured = this.settings.config.speech.piperExecutable;
    if (configured === null) return places.exists(own) ? own : null;
    return voiceProgramFound(configured, places) ? configured : null;
  }

  /**
   * The WAV audio of one part of an answer, with the voice that the card names, else the voice of the language.
   * A language with no voice starts its download, so a later part reads with it.
   * It fails with `voice_unavailable` when this machine has no voice for it, so the page reads that part itself.
   */
  speakText(
    text: string,
    choice: { readonly language?: string; readonly voice?: string },
    signal?: AbortSignal,
  ): Promise<Uint8Array<ArrayBuffer>> {
    if (choice.voice !== undefined) {
      const named = findSpeechVoice(choice.voice);
      if (named === null)
        return Promise.reject(new EvaError("request_failed", `Eva has no voice named ${choice.voice}.`));
      return this.speak(text, named, signal);
    }
    const voice = choice.language === undefined ? null : this.speechVoices.voiceToRead(choice.language);
    if (voice === null)
      return Promise.reject(
        new EvaError("voice_unavailable", "This computer has no voice for this language yet. Choose one in Settings."),
      );
    return this.speak(text, voice, signal);
  }

  /** Installs Piper for read aloud, from the Read aloud card or the Versions row. A failure gives the reason. */
  async installReadAloud(): Promise<ToolInstallResult> {
    if (this.toolInstallRuns)
      return { ok: false, message: "Eva is installing another tool. Try again when it is done." };
    // No chat runs Piper, so the install does not wait for the turns to end.
    this.toolInstallRuns = true;
    try {
      await installPiper(this.toolInstallInputs());
      return { ok: true, message: "Installed Piper. Download a voice to read aloud on this computer." };
    } catch (error) {
      if (!isEvaError(error, "engine_install_failed")) throw error;
      return { ok: false, message: this.redact(error.message) };
    } finally {
      this.toolInstallRuns = false;
    }
  }

  /**
   * Installs each part of voice notes that the machine lacks, so voice notes need no terminal.
   * Never while work runs, as for the other tools. A failure gives the steps by hand.
   */
  async installVoiceNotes(): Promise<ToolInstallResult> {
    if (this.toolInstallRuns)
      return { ok: false, message: "Eva is installing another tool. Try again when it is done." };
    if (this.workRuns())
      return {
        ok: false,
        message: "Eva installs voice notes when no chat runs a turn. Try again when your chats are done.",
      };
    this.toolInstallRuns = true;
    try {
      const { missing } = (await this.versions()).voiceNotes;
      const inputs = this.toolInstallInputs();
      if (missing.includes("ffmpeg")) await installFfmpeg(inputs);
      if (missing.includes("whisper-cli")) await installWhisper(inputs);
      // A listed model that went away comes back as itself, never as base under its name.
      const modelPath = this.voiceModelPath();
      const model = listedModelAt(this.options.paths.root, modelPath);
      if (missing.includes("speech model")) await installVoiceModel(modelPath, inputs, model === null ? {} : { model });
      return { ok: true, message: "Installed voice notes. Press Restart Eva to turn them on." };
    } catch (error) {
      if (!isEvaError(error, "engine_install_failed")) throw error;
      return { ok: false, message: this.redact(error.message) };
    } finally {
      this.toolInstallRuns = false;
    }
  }

  /**
   * The newest published version of each tool that Eva installs. GitHub allows 60 requests an
   * hour without a login, so a found version stays for an hour, and a failure for 10 minutes.
   */
  async latestToolVersions(): Promise<LatestToolVersion[]> {
    const sources = this.options.toolLatestSources ?? defaultLatestVersionSources;
    const now = this.options.now().getTime();
    const channel = claudeUpdateChannel(engineFolders(this.options.paths).claude);
    return Promise.all(
      installableTools.map(async (program) => {
        // A change of the channel gives another version, so each channel keeps its own.
        const key = program === "claude" ? `claude:${channel}` : program;
        const kept = this.latestToolCache.get(key);
        if (kept !== undefined) {
          const latest = await kept.lookup;
          if (now - kept.at < (latest === null ? latestToolFailureKeepMs : latestToolKeepMs))
            return { program, latest };
        }
        const lookup = readLatestVersion(program, sources, channel);
        this.latestToolCache.set(key, { lookup, at: now });
        return { program, latest: await lookup };
      }),
    );
  }

  /**
   * Installs the tool, or its latest version over the one there. Never while work runs: an
   * agent may run the tool, and the install replaces it. A failure gives the steps by hand.
   */
  async installTool(program: InstallableTool): Promise<ToolInstallResult> {
    if (this.toolInstallRuns)
      return { ok: false, message: "Eva is installing another tool. Try again when it is done." };
    if (this.workRuns())
      return {
        ok: false,
        message: `Eva installs ${program} when no chat runs a turn. Try again when your chats are done.`,
      };
    this.toolInstallRuns = true;
    try {
      const inputs = this.toolInstallInputs();
      const path = await (program === "claude"
        ? installEngine("claude-code", { ...inputs, configured: this.options.claudeExecutable ?? null })
        : program === "pi"
          ? installEngine("pi", { ...inputs, configured: this.options.config.engines.pi.executable })
          : program === "uv"
            ? installUv(inputs)
            : installGh(inputs));
      this.installedPrograms.set(program, path);
      if (program === "uv") this.uvAnswer = null;
      const restart = program === "claude" || program === "pi" ? " Press Restart Eva so that chats use it." : "";
      return { ok: true, message: `Installed ${program}.${restart}` };
    } catch (error) {
      if (!isEvaError(error, "engine_install_failed")) throw error;
      return { ok: false, message: this.redact(error.message) };
    } finally {
      this.toolInstallRuns = false;
    }
  }

  /** The installers download through the person's proxy, as setup's do. */
  private toolInstallInputs(): VoiceInstallInputs {
    return {
      runner: this.options.runner,
      environment: buildChildEnvironment(this.options.processEnvironment, [
        ...baseEnvironmentAllowlist,
        ...proxyEnvironmentAllowlist,
      ]),
      platform: this.options.toolPlaces?.platform ?? process.platform,
      arch: process.arch,
      homeFolder: this.options.toolPlaces?.userHome ?? homedir(),
      ...this.options.toolInstall,
    };
  }

  /** Removes secrets from a text that leaves the core, such as an error message (lesson 95). */
  redact(text: string): string {
    return this.redactor.redact(text);
  }

  status(): EvaStatus {
    const sessions = this.sessions.list();
    const progress = this.setupProgress();
    return {
      version: evaVersion,
      vaultPath: this.options.config.vaultPath,
      role: this.role(),
      machine: this.machine,
      hub:
        this.options.config.vaultPath === null
          ? this.machine
          : (readHubClaim(this.options.config.vaultPath)?.machine ?? null),
      vaultSync: this.vault.currentState,
      vaultAutoSync: this.options.config.sync.enabled,
      sessionCount: sessions.length,
      busySessionIds: sessions.filter((session) => this.sessions.isBusy(session.id)).map((session) => session.id),
      lastTurn: this.lastTurn,
      update: this.updateStatus(),
      remoteAccess: this.options.remoteAccess?.current() ?? null,
      localUrl: `http://127.0.0.1:${String(this.options.config.port)}`,
      problems: this.alerts.openProblems(),
      problemDetails: this.alerts.problemDetails(),
      setupMissing: missingSteps(progress),
      chatBlocker: this.chatBlocker(progress),
      voiceNotes: this.voiceNotesOn(),
      format: this.displayFormat(),
      lifePlaces:
        this.options.config.vaultPath === null ? defaultLifePlaces : readLifePlaces(this.options.config.vaultPath),
    };
  }

  /** The person's clock, week start, units and answer language, with the old About me fields while the hub has not moved them. */
  displayFormat(): StatusFormat {
    const { clock, weekStart, units, language } = formatSettingsOf(this.settings.config, this.options.config.vaultPath);
    return { clock, weekStart, units, language };
  }

  /**
   * Turns a voice note into text on this machine. Throws `voice_unavailable` with no whisper model.
   * With a `noteId`, `voiceNoteWait` tells the progress of this note until it ends (#1303).
   */
  async transcribeVoiceNote(audio: Uint8Array, noteId: string | null = null): Promise<string> {
    if (this.voiceModelInUse() === null)
      throw new EvaError(
        "voice_unavailable",
        "Voice notes are not set up on this machine. Open Settings, then Updates, and press Install voice notes.",
      );
    if (noteId === null) return (await this.transcriber(audio)).trim();
    const notes = this.followedVoiceNotes;
    notes.set(noteId, { startedAtMs: null, expectedMs: null, whisperShare: null, whisperAtMs: null });
    try {
      const text = await this.transcriber(audio, (fact) => {
        const facts = notes.get(noteId);
        if (facts !== undefined) notes.set(noteId, { ...facts, ...fact });
      });
      return text.trim();
    } finally {
      notes.delete(noteId);
    }
  }

  /** How far a followed voice note is, or null when no note with this id runs. */
  voiceNoteWait(noteId: string): NoteWait | null {
    const facts = this.followedVoiceNotes.get(noteId);
    return facts === undefined ? null : noteWait(facts, this.options.now().getTime());
  }

  projects(query: ProjectQuery = {}): Project[] {
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath === null) return [];
    return searchProjects(discoverProjects({ vaultPath, extraRoots: this.options.config.projectRoots }), query);
  }

  /** The model and effort from Settings for a new chat of a mode, read at each call (#1261). */
  chatDefaults(mode: SessionMode): ChatDefaults {
    const engines = this.settings.config.engines;
    return mode === "project"
      ? { model: engines.projectDefaultModel, effort: engines.projectDefaultEffort }
      : { model: engines.defaultModel, effort: engines.defaultEffort };
  }

  /**
   * A run of Eva's work ended. The model of the Thing fits its cheap check, but the person's reply is a
   * real conversation, so it gets the model and effort of a new chat (#1260).
   */
  private useChatDefaults(sessionId: string): void {
    try {
      const defaults = this.chatDefaults(this.sessions.get(sessionId).mode);
      if (this.sessions.get(sessionId).modelAlias !== defaults.model) this.sessions.setModel(sessionId, defaults.model);
      this.sessions.setEffort(sessionId, defaults.effort);
    } catch (error) {
      // The chat is gone, or the person's reply already runs: it keeps the model it has.
      this.options.logger?.log("warn", "Eva could not give a scheduled chat the default model.", {
        sessionId,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  createAssistantSession(input: NewChatInput): SessionRecord {
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath === null)
      throw new EvaError("vault_not_found", "Eva needs your vault. Finish the setup in Settings, on Eva's page.");
    return this.sessions.createSession({
      mode: "assistant",
      engine: input.engine ?? this.options.config.engines.default,
      ...(input.model === undefined ? {} : { model: input.model }),
      ...(input.effort === undefined ? {} : { effort: input.effort }),
      startFolder: vaultPath,
      source: input.source,
      ...(input.telegramTopicId === undefined ? {} : { telegramTopicId: input.telegramTopicId }),
      ...(input.title === undefined ? {} : { title: input.title }),
    });
  }

  /** What the undo before a retry of this turn would do now (#525). A Project chat has nothing to undo. */
  retryUndoPreview(sessionId: string, turnIndex: number): Promise<UndoPreview> {
    this.sessions.get(sessionId);
    return this.vault.undoPreview(answersToUndo(this.sessions.list(), sessionId, turnIndex));
  }

  /**
   * Runs a turn again on a new branch. With `undo`, Eva first restores the files that the answers
   * from this turn on changed. A failed undo refuses the retry, so the person sees why.
   */
  async retryTurn(sessionId: string, turnIndex: number, undo: boolean): Promise<SessionRecord> {
    const answers = undo ? answersToUndo(this.sessions.list(), sessionId, turnIndex) : [];
    if (answers.length > 0) await this.vault.undo(answers);
    return this.sessions.retry(sessionId, turnIndex);
  }

  /** A Project chat in the named clone, or in a free clone, or in a new clone. */
  createProjectSession(input: NewProjectChatInput): Promise<SessionRecord> {
    return this.projectWork.createSession(input);
  }

  /**
   * A plain-words explanation of one step (issue 963). The page sends the step, because a live step is
   * not stored yet. The text goes through the redactor again before it reaches a model.
   */
  async explainStep(
    sessionId: string,
    step: { readonly kind: "command" | "tool"; readonly input: string; readonly output?: string | undefined },
  ): Promise<ModelCallResult> {
    const chat = this.sessions.get(sessionId);
    const lastText = chat.turns.at(-1)?.userText;
    return this.stepExplainer.explain({
      engine: chat.engine,
      model: chat.modelAlias,
      kind: step.kind,
      input: this.redactor.redact(step.input),
      ...(step.output === undefined ? {} : { output: this.redactor.redact(step.output) }),
      ...(lastText === undefined ? {} : { chatText: this.redactor.redact(lastText) }),
    });
  }

  /**
   * A plain-words explanation of a request that waits for permission (#1324). The core reads the
   * request itself, so the page sends only its id. A failed answer is not kept, so Try again asks anew.
   */
  explainApproval(requestId: string): Promise<ModelCallResult> {
    const waiting = this.sessions.pendingApprovals();
    for (const id of this.approvalExplanations.keys()) {
      if (!waiting.some((approval) => approval.requestId === id)) this.approvalExplanations.delete(id);
    }
    const kept = this.approvalExplanations.get(requestId);
    if (kept !== undefined) return kept;
    const approval = waiting.find((candidate) => candidate.requestId === requestId);
    if (approval === undefined) throw new EvaError("approval_invalid", "This request has an answer already.");
    if (approval.questions !== undefined || !approvalExplains(approval.toolName, approval.summary)) {
      throw new EvaError("approval_invalid", "This request runs no step to explain.");
    }
    const chat = this.sessions.get(approval.sessionId);
    const lastText = chat.turns.at(-1)?.userText;
    const result = this.stepExplainer.explain({
      engine: chat.engine,
      model: chat.modelAlias,
      kind: toolCategory(approval.toolName),
      input: approval.summary,
      waiting: true,
      ...(lastText === undefined ? {} : { chatText: this.redactor.redact(lastText) }),
    });
    this.approvalExplanations.set(requestId, result);
    void result.then((answer) => {
      if (!answer.ok && this.approvalExplanations.get(requestId) === result)
        this.approvalExplanations.delete(requestId);
    });
    return result;
  }

  /**
   * Opens a new chat that goes on from a summary of another chat (issue 522). An Assistant chat
   * goes on in the vault, and a Project chat in a clone that the usual choice picks. A failed
   * summary still opens the chat, with no draft, and gives the reason.
   */
  async continueFromSummary(
    sessionId: string,
    source: SessionRecord["source"],
  ): Promise<{ readonly session: SessionRecord; readonly summaryFailure: string | null }> {
    const old = this.sessions.get(sessionId);
    // A specialist folder is no repository: git there would read the vault (#703).
    const gitState = chatKind(old) === "project" ? await this.projectWork.gitState(old.startFolder) : null;
    const summary = await this.chatSummaries.summarize({
      engine: old.engine,
      model: old.modelAlias,
      // A chat in a clone must never learn a vault folder from its own summary (#706).
      turns: this.sessions
        .branchTurns(old.id)
        .map((turn) => (old.clone === null ? turn : { ...turn, userText: withBaseNames(turn.userText) })),
      gitState,
    });
    // The summary takes long, and the person may delete the old chat meanwhile: then no new chat opens.
    this.sessions.get(old.id);
    const input = { source, model: old.modelAlias, effort: old.effort, engine: old.engine };
    let created: SessionRecord;
    if (old.mode === "assistant") created = this.createAssistantSession(input);
    else if (old.projectId === null) throw new EvaError("project_not_found", "This Project chat names no project.");
    else created = await this.createProjectSession({ ...input, projectId: old.projectId });
    return {
      session: this.sessions.continueFrom(created.id, old.id, summary.ok ? summary.text : null),
      summaryFailure: summary.ok ? null : summary.reason,
    };
  }

  /**
   * Names a chat or one fork from the turns of a branch, by the chat name settings (#996, #1288).
   * "chat" renames the whole chat, and "fork" names the branch itself. The person asked for it, so a
   * Telegram topic follows it, and it removes the lock that a rename by hand set.
   */
  async renameAutomatically(branchId: string, target: "chat" | "fork"): Promise<SessionRecord> {
    const namer = this.chatNames;
    if (namer === null) throw new EvaError("vault_not_found", "Eva needs a vault to name a chat.");
    const branch = this.sessions.get(branchId);
    const named = target === "fork" ? branch : this.sessions.chatOf(branch.id);
    const result = await namer.nameFromChat({
      engine: branch.engine,
      model: branch.modelAlias,
      turns: this.sessions.branchTurns(branch.id),
      currentName: target === "fork" ? branch.forkName : named.title,
      earlierNames: named.autoNames,
    });
    if (!result.ok) throw new EvaError("engine_failed", result.reason);
    // The call takes a while, and the person may delete the chat meanwhile: then get throws.
    return target === "fork"
      ? this.sessions.nameForkAutomatically(branch.id, result.text)
      : this.sessions.renameAutomatically(named.id, result.text);
  }

  /**
   * A fork of a chat at one answer. A fork of a Project chat can run in a new clone, with the files of
   * that answer or a clean clone (issue 523). The notice says why a fork lost its history, or is null.
   */
  forkChat(sessionId: string, atMessageId: string, files?: ForkFiles): Promise<BranchResult> {
    return this.projectWork.fork(sessionId, atMessageId, files);
  }

  /**
   * A retry of a turn. A retry of a Project chat can undo the turn's files, or run in a new clone (issue 523).
   * A specialist works in the vault, so its undo goes through the vault, as for an Assistant chat (#703).
   */
  async retryChat(sessionId: string, turnIndex: number, files?: RetryChoice): Promise<BranchResult> {
    if (files === "undo" && chatKind(this.sessions.get(sessionId)) === "specialist")
      return { session: await this.retryTurn(sessionId, turnIndex, true), notice: null };
    return this.projectWork.retry(sessionId, turnIndex, files);
  }

  /**
   * Gives work to a project: a Project chat in a free clone runs the request, and its
   * result goes back to the Assistant chat that asked, as a new message.
   */
  startProjectWork(input: ProjectWorkInput): Promise<SessionRecord> {
    return this.projectWork.start(input);
  }

  /** The setup report of each repository of a project, judged against Eva's own repository. */
  repositorySetup(projectId: string): Promise<SetupReport[]> {
    return this.projectWork.repositorySetup(projectId);
  }

  /** Runs the direct fixes of a repository's report, and gives the request that a chat must do. */
  fixRepository(projectId: string, repository: string, items: readonly string[] | null): Promise<RepositoryFixResult> {
    return this.projectWork.fixRepository(projectId, repository, items);
  }

  /** Sets the type of one repository of a project, so its setup report shows. */
  setRepositoryType(projectId: string, repository: string, type: RepositoryTypeName): ProjectFile {
    return this.projectWork.setRepositoryType(projectId, repository, type);
  }

  /** The clones of a project, with their branch and pull request. */
  clones(projectId: string): Promise<CloneDetails[]> {
    return this.projectWork.clones(projectId);
  }

  /** Fetches each clone of a project, for the counts of commits to pull. */
  fetchClones(projectId: string): Promise<CloneFetch> {
    return this.projectWork.fetchClones(projectId);
  }

  /** A fast-forward pull of one repository of a clone. */
  pullClone(projectId: string, cloneName: string, repositoryName: string): Promise<void> {
    return this.projectWork.pullClone(projectId, cloneName, repositoryName);
  }

  /** Pulls each clone of a project that is behind its remote. */
  pullClones(projectId: string): Promise<CloneFetch> {
    return this.projectWork.pullClones(projectId);
  }

  /** Commits every change of one repository of a clone and pushes it. An empty note lets a model write the message. */
  pushClone(
    projectId: string,
    cloneName: string,
    repositoryName: string,
    note: string,
  ): Promise<{ readonly message: string }> {
    return this.projectWork.pushClone(projectId, cloneName, repositoryName, note);
  }

  /** Clones every repository of a project into its next free clone folder (the "New clone" button). */
  newClone(projectId: string): Promise<Clone> {
    return this.projectWork.newClone(projectId);
  }

  /** Deletes a clone folder and its chats, unless Eva works there now. */
  deleteClone(projectId: string, cloneName: string): Promise<{ deletedChats: string[] }> {
    return this.projectWork.deleteClone(projectId, cloneName);
  }

  /** A vault folder's entries, or a text file, for the file explorer of the web page. */
  browseFiles(path: string): BrowsedPath {
    return browseVault(this.browsedVault(), path, (text) => this.redactor.redact(text));
  }

  /**
   * The Things below a folder, for a page of the web app (#1412). The owner `eva` lists Eva's own work, in
   * `.eva/Things/` (#1417).
   */
  thingList(folder: string, includeFinished: boolean, owner: ThingsOwner = "person"): ThingListAnswer {
    const answer = thingList(this.things(owner), { folder, includeFinished });
    const redact = (text: string): string => this.redactor.redact(text);
    return {
      things: answer.things.map((thing) => redactThingCard(thing, redact)),
      // A reason can quote a value of the file, such as a wrong date.
      broken: answer.broken.map((broken) => ({ ...broken, reason: redact(broken.reason) })),
    };
  }

  /** Every Thing of the person, also a finished and a deleted one, for the page that searches them all (#1440). */
  thingSearch(): ThingSearchAnswer {
    const answer = thingSearchList(this.things("person"));
    const redact = (text: string): string => this.redactor.redact(text);
    return {
      things: answer.things.map((thing) => ({
        ...thing,
        ...redactThingCard(thing, redact),
        place: redact(thing.place),
      })),
      broken: answer.broken.map((broken) => ({ ...broken, reason: redact(broken.reason) })),
      places: answer.places.map((place) => ({ ...place, label: redact(place.label) })),
      ownFolder: answer.ownFolder,
      needs: answer.needs.map(redact),
    };
  }

  /** The view of one Thing, by id or vault path, with what its form offers (#1412). */
  thingDetails(reference: string, owner: ThingsOwner = "person"): ThingDetails {
    return redactThingDetails(thingDetails(this.things(owner), reference), (text) => this.redactor.redact(text));
  }

  /**
   * Runs one change of a Thing from the web app, under the vault lock, and answers the new view (#1412). The
   * `onChange` of `personThings` then syncs its calendar event. The owner `eva` changes Eva's own work (#1417).
   */
  async changeThing(change: ThingChange & { readonly owner?: ThingsOwner | undefined }): Promise<ThingDetails> {
    const owner = change.owner ?? "person";
    const things = this.things(owner);
    const vaultPath = this.browsedVault();
    const entry = await this.vault.exclusive(() => {
      if (upgradeIsOpen(vaultPath)) throw new EvaError("thing_busy", "A vault upgrade runs now. Try again soon.");
      return applyThingChange(things, change, (text) => this.redactor.redact(text));
    });
    // A change of only the fields of Eva's work writes outside data, which tells no page by itself.
    if (owner === "eva") this.noticeThings();
    return this.thingDetails(entry.path, owner);
  }

  /**
   * Hears each run of Eva's work (#1417): a front end opens the place of a Thing when it starts, and shows the answer
   * when it ends with something to tell. Returns the function that stops it.
   */
  onEvaWork(listener: EvaWorkListener): () => void {
    return this.evaWork?.subscribe(listener) ?? ((): void => undefined);
  }

  /** The Things session for the home page: the active Thing, the time left and what comes next (#1413). */
  thingSession(): SessionCard {
    return redactSessionCard(sessionCard(this.things()), (text) => this.redactor.redact(text));
  }

  /**
   * Runs one change of the session from the home page, under the vault lock, as `changeThing` does (#1413). A chat
   * that runs `eva things` writes the same file, so both see the same session.
   */
  async changeThingSession(change: SessionChange): Promise<SessionCard> {
    const things = this.things();
    const vaultPath = this.browsedVault();
    await this.vault.exclusive(() => {
      if (upgradeIsOpen(vaultPath)) throw new EvaError("thing_busy", "A vault upgrade runs now. Try again soon.");
      applySessionChange(things, change, (text) => this.redactor.redact(text));
    });
    return this.thingSession();
  }

  private things(owner: ThingsOwner = "person"): ThingsService {
    this.browsedVault();
    const things = owner === "eva" ? this.evaThings : this.personThings;
    if (things === null) throw new EvaError("vault_not_found", "Eva needs your vault.");
    return things;
  }

  /** The paths that the Files page opens, so a chat links only these (#932). */
  existingFiles(paths: readonly string[]): string[] {
    return existingVaultPaths(this.browsedVault(), paths);
  }

  /** The entities of one kind of `Life/`, for its page of the web app (#911). */
  lifeEntities(kind: LifeKind): LifeEntity[] {
    return discoverLifeEntities(this.browsedVault(), kind).map((entity) =>
      redactLifeEntity(entity, (text) => this.redactor.redact(text)),
    );
  }

  /** One entity of `Life/` with its text and files, or null when the id names none. */
  lifeEntity(kind: LifeKind, id: string): LifeEntityDetail | null {
    const entity = readLifeEntity(this.browsedVault(), kind, id);
    return entity === null ? null : redactLifeEntity(entity, (text) => this.redactor.redact(text));
  }

  /**
   * The vault files and folders whose name holds `query`, and with `contents` the files whose text
   * holds it. With `shareable`, only what a chat in a clone may be given (#706).
   */
  searchFiles(query: string, contents: boolean, shareable = false): SearchResult {
    return searchVault(this.browsedVault(), query, { contents, shareable }, (text) => this.redactor.redact(text));
  }

  /** The vault notes that link to the file at `path`, for the links button of the file explorer (#992). */
  fileBacklinks(path: string): BacklinksResult {
    return findBacklinks(this.browsedVault(), path, (text) => this.redactor.redact(text));
  }

  /** A vault file, or a folder as one zip, for the Download button of the file explorer. */
  downloadFile(path: string): VaultDownload {
    return downloadVaultPath(this.browsedVault(), path, (text) => this.redactor.redact(text));
  }

  /** A vault file for a tab of its own (#1371): the checks of a download, and never a folder. */
  viewFile(path: string): VaultDownload {
    return viewVaultFile(this.browsedVault(), path, (text) => this.redactor.redact(text));
  }

  /** A small copy of a vault image for the preview in a chat bubble, with the checks of a download (#1345). */
  async fileThumbnail(path: string): Promise<VaultDownload> {
    return thumbnailOf(this.downloadFile(path));
  }

  /** Replaces the text of a vault file from the file explorer. The idle sweep commits the change. */
  saveFile(path: string, version: string, text: string): BrowsedPath {
    return saveVaultFile(this.browsedVault(), path, version, text, (shown) => this.redactor.redact(shown));
  }

  /**
   * Keeps a file that the person attached, and answers the note for the agent. A chat in a clone
   * gets it in the clone, with a path from the clone folder, so it sees no vault path (#706). A
   * chat in a project folder gets it in its project's received folder, which its wall opens
   * read-only (#768). The agent copies a file worth keeping into the project folder.
   */
  receiveFile(name: string, bytes: Uint8Array, sessionId: string | null = null): { path: string; note: string } {
    const chat = sessionId === null ? null : this.sessions.get(sessionId);
    // Eva may have given the clone of a closed chat to another chat (issue 521), so a late file must not land there.
    if (chat?.closed === true)
      throw new EvaError("session_closed", "This chat is closed, because Eva reused its clone. Start a new chat.");
    this.checkFileProject(sessionId);
    const kind = chat === null ? "assistant" : chatKind(chat);
    const path =
      kind === "project" && chat !== null
        ? saveInClone(chat.startFolder, name, bytes)
        : saveReceivedFile(this.browsedVault(), name, bytes, kind === "specialist" ? (chat?.projectId ?? null) : null);
    if (kind === "specialist") return { path, note: receivedFileNote(join(this.browsedVault(), path), true) };
    return { path, note: receivedFileNote(path) };
  }

  /**
   * Throws when the chat runs in a project folder whose project is gone, so a front end can refuse
   * a file before it downloads it (#768).
   */
  checkFileProject(sessionId: string | null): void {
    const chat = sessionId === null ? null : this.sessions.get(sessionId);
    if (chat === null || chatKind(chat) !== "specialist") return;
    if (!this.projects().some((project) => project.id === chat.projectId))
      throw new EvaError("project_not_found", "The project of this chat is gone, so it takes no file.");
  }

  /**
   * Throws the first problem of a file that a message to a Project chat mentions, such as a gone
   * file, so the message is not sent and the person hears why (#706, #753).
   */
  checkMessage(sessionId: string, text: string): void {
    const chat = this.sessions.get(sessionId);
    if (chatKind(chat) !== "assistant") checkMentions(this.browsedVault(), text);
  }

  /** The favorite files and folders, which the file explorer shows first. */
  favoriteFiles(): Favorite[] {
    return readFavorites(this.browsedVault());
  }

  /** Adds a vault path to the favorites, or removes it. The idle sweep commits the change. */
  setFavoriteFile(path: string, favorite: boolean): Favorite[] {
    return setFavorite(this.browsedVault(), path, favorite);
  }

  /** Renames a vault file or folder from the file explorer, and answers its new path. The idle sweep commits it. */
  renameFile(path: string, name: string): { path: string } {
    const vaultPath = this.browsedVault();
    const renamed = renameVaultEntry(vaultPath, path, name);
    try {
      moveFavorites(vaultPath, normalizedPath(path), renamed);
    } catch {
      // The rename is done. A favorite that could not follow it shows as missing, and the person can star it again.
    }
    return { path: renamed };
  }

  /** Makes an empty file or folder in a vault folder from the file explorer (#1117). Answers its path. */
  createFile(folder: string, name: string, kind: "file" | "folder"): { path: string } {
    return { path: createVaultEntry(this.browsedVault(), folder, name, kind) };
  }

  /** Deletes a vault file or folder from the file explorer (#1117). The idle sweep commits it. */
  deleteFile(path: string): { path: string } {
    const vaultPath = this.browsedVault();
    deleteVaultEntry(vaultPath, path);
    try {
      dropFavorites(vaultPath, normalizedPath(path));
    } catch {
      // The delete is done. A favorite that stays shows as missing, and the person can remove it.
    }
    return { path: normalizedPath(path) };
  }

  /** Copies a vault file next to itself from the file explorer (#1117). Answers the path of the copy. */
  duplicateFile(path: string): { path: string } {
    return { path: duplicateVaultFile(this.browsedVault(), path) };
  }

  /**
   * Keeps the page of a chat answer (#1130). Answers its saved path. The idle sweep commits it. `folder` is the
   * folder that the person chose (#1379). With none, the page stays with its older version, or goes to `.eva/pages/`.
   */
  savePage(path: string, folder?: string): { path: string } {
    const vaultPath = this.browsedVault();
    const before = savedPathOf(vaultPath, path);
    const older = olderVersionPath(vaultPath, path);
    const saved = savePage(vaultPath, path, folder, this.options.now());
    // A pin names the saved file, so it follows the page to its new place. A file that the person changed
    // is their own now: the save did not replace it, and its pins still show it.
    if (before !== null && before !== saved && (before === older || !existsSync(join(vaultPath, before))))
      this.sessions.repinEverywhere(before, saved);
    return { path: saved };
  }

  /** The folders that the chooser of Save suggests for a page (#1379). `sessionId` names the chat that shows it. */
  pagePlaces(path: string, sessionId?: string): PagePlaces {
    const projectId = this.sessions.list().find((session) => session.id === sessionId)?.projectId ?? null;
    const project =
      projectId === null ? null : (this.projects().find((candidate) => candidate.id === projectId) ?? null);
    // A project in an extra root has no folder in the vault, so it is no place for a page.
    const folder = project?.vaultFolder ?? null;
    const folders = this.favoriteFiles().filter((favorite) => favorite.kind === "folder");
    return pagePlaces(
      this.browsedVault(),
      path,
      project === null || folder === null ? null : { path: folder, title: project.title },
      folders.map((favorite) => ({
        path: favorite.path,
        ...(favorite.title === undefined ? {} : { title: favorite.title }),
      })),
    );
  }

  /** Deletes a saved page, and unpins it from each chat, so no column shows a page that is gone (#1130). */
  removePage(path: string): { path: string } {
    const removed = removeSavedPage(this.browsedVault(), path);
    this.sessions.unpinEverywhere(removed);
    return { path: removed };
  }

  /** Pins a page beside one branch of a chat, which also saves it, or unpins with null (#1130). */
  pinPage(sessionId: string, path: string | null): SessionRecord {
    // Before the save, so a refused pin changes no file.
    if (path !== null) assertPinnable(this.sessions.get(sessionId));
    return this.sessions.pinPage(sessionId, path === null ? null : this.savePage(path).path);
  }

  /**
   * Encrypts a vault file from the file explorer: it gets the `.eva-secret` end, and Eva encrypts and
   * saves it at once (#1108). Answers its new path.
   */
  async encryptVaultFile(path: string): Promise<{ path: string }> {
    const vaultPath = this.browsedVault();
    const move = encryptMoveOf(vaultPath, path);
    await this.encryption.encryptByRename(move.from, move.to);
    // With sync off, no sync step follows to check the history of the old name (#1110).
    this.checkPlainHistory();
    try {
      moveFavorites(vaultPath, normalizedPath(path), move.to);
    } catch {
      // The file is encrypted. A favorite that could not follow it shows as missing, and the person can star it again.
    }
    return { path: move.to };
  }

  /**
   * Decrypts a `.eva-secret` file from the file explorer, for an unlocked device: the plain file
   * takes the name without the end, and Eva saves (#1109). Answers its new path.
   */
  async decryptVaultFile(deviceToken: string | null, secret: string | null, path: string): Promise<{ path: string }> {
    const vaultPath = this.browsedVault();
    const move = decryptMoveOf(vaultPath, path);
    await this.encryption.decryptByRename(deviceToken, secret, move.from, move.to);
    try {
      moveFavorites(vaultPath, normalizedPath(path), move.to);
    } catch {
      // The file is decrypted. A favorite that could not follow it shows as missing, and the person can star it again.
    }
    return { path: move.to };
  }

  /**
   * Whether the remote history holds a plain version of a file, for the Encrypt question (#1110).
   * Null when Eva cannot say, such as for a file that Encrypt refuses.
   */
  async plainHistoryOf(path: string): Promise<{ plain: boolean | null }> {
    let from: string;
    try {
      from = encryptMoveOf(this.browsedVault(), path).from;
    } catch {
      return { plain: null };
    }
    const found = await this.vault.plainOnRemote([from]);
    return { plain: found === null ? null : found.length > 0 };
  }

  private browsedVault(): string {
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath === null)
      throw new EvaError("vault_not_found", "Eva needs your vault. Finish the setup in Settings, on Eva's page.");
    return vaultPath;
  }

  /** A project's `AGENTS.md` with its version, for the details editor. */
  projectFile(projectId: string): ProjectFile {
    return this.projectWork.projectFile(projectId);
  }

  /** Sets the status, tags, repositories and title. The idle sweep commits the change. */
  saveProjectDetails(projectId: string, version: string, details: ProjectDetails): ProjectFile {
    return this.projectWork.saveProjectDetails(projectId, version, details);
  }

  /** Replaces the whole `AGENTS.md`, with the line endings of the file on disk. */
  saveProjectFile(projectId: string, version: string, edited: string): ProjectFile {
    return this.projectWork.saveProjectFile(projectId, version, edited);
  }

  /**
   * Creates a project from the form, with a GitHub repository of a type and a Drive folder when
   * asked. The repository then gets the setup of its type. The idle sweep commits the new files.
   */
  createProject(input: NewProjectInput): Promise<NewProjectResult> {
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath === null)
      throw new EvaError("vault_not_found", "Eva needs your vault. Finish the setup in Settings, on Eva's page.");
    // The machine's own zone when none is set, as vault setup does: a new project is named in local time.
    const timeZone = this.options.config.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    return createProject(
      input,
      { projectsFolder: join(vaultPath, "Projects"), created: projectCreatedAt(this.options.now(), timeZone) },
      {
        createRepository: async (name, description, visibility) => {
          const token = this.settings.secrets.githubToken;
          if (token === undefined)
            throw new EvaError("github_failed", "Log in to GitHub in Settings > Connections > GitHub first.");
          const repository = await createGitHubRepository({
            token,
            name,
            ...(description === "" ? {} : { description }),
            initialize: true,
            visibility,
            ...(this.options.githubApiBaseUrl === undefined ? {} : { baseUrl: this.options.githubApiBaseUrl }),
          });
          return repository.cloneUrl.replace(/\.git$/, "");
        },
        createDriveFolder: (name) =>
          createDriveFolder(
            {
              config: this.settings.config.google,
              client: this.googleClient(),
              credentialsFolder: googleCredentialsFolder(this.options.paths),
              ...(this.options.googleBaseUrl === undefined ? {} : { baseUrl: this.options.googleBaseUrl }),
            },
            name,
          ),
        setUpRepository: (projectId, url) => this.projectWork.setUpRepository(projectId, url),
        startChat: async (projectId) => (await this.createProjectSession({ projectId, source: "web" })).id,
      },
    );
  }

  publicSettings(): PublicSettings {
    return this.settings.publicSettings();
  }

  /** Checks and saves a settings change; see `LiveSettings.update`. */
  updateSettings(patch: Readonly<Record<string, unknown>>): { saved: true; restartNeeded: boolean } {
    const saved = this.settings.update(patch);
    // Another location for a place can complete the vault (#1182, #1183).
    if ("lifePlaces" in patch) this.noticeVaultPlaces();
    return saved;
  }

  /**
   * The "Do not ask again" answer: sets each category of the request to Allow, then allows the
   * request and every other waiting request that the save now covers. The save comes first, so a
   * failed save leaves the question open. A request that
   * is gone is ignored, as any late answer is.
   */
  allowApprovalAlways(requestId: string): void {
    const pending = this.sessions.pendingApprovals().find((approval) => approval.requestId === requestId);
    if (pending === undefined) return;
    const categories = pending.categories ?? [];
    if (categories.length === 0) {
      throw new EvaError("approval_invalid", "This approval has no action to allow for good.");
    }
    this.updateSettings({ outwardActions: Object.fromEntries(categories.map((category) => [category, "allow"])) });
    this.sessions.answerApproval(requestId, "allow");
    // Subagents ask in parallel: the other requests of this action would otherwise stay open
    // though the person said not to ask again.
    const levels = this.settings.config.outwardActions;
    for (const other of this.sessions.pendingApprovals()) {
      const otherCategories = other.categories ?? [];
      if (otherCategories.length > 0 && otherCategories.every((category) => levels[category] === "allow")) {
        this.sessions.answerApproval(other.requestId, "allow");
      }
    }
  }

  /** Whose repositories Eva trusts, and the person's saved answers, for Settings. */
  trust(): TrustOverview {
    return {
      githubAccount: loadGitHubAccount(this.options.paths)?.login ?? null,
      githubLoggedIn: this.settings.secrets.githubToken !== undefined,
      owners: this.settings.config.trust.trustedRepositoryOwners,
      answers: this.trustStore.answers(),
    };
  }

  /**
   * What each engine may do, and the person's own rules, for Settings. The engines read the
   * config folder of their own runs, which holds no token.
   */
  permissions(): PermissionsOverview {
    const context = {
      vaultFolder: this.options.config.vaultPath,
      environment: engineToolEnvironment(this.facts),
      outwardActionLevels: this.settings.config.outwardActions,
    };
    return this.options.engines.flatMap((engine) =>
      engine.describePermissions === undefined ? [] : [{ engine: engine.name, ...engine.describePermissions(context) }],
    );
  }

  /** Removes a saved answer, so the next project chat on that repository asks again. */
  forgetTrustAnswer(url: string): TrustOverview {
    this.trustStore.forget(url);
    return this.trust();
  }

  /** The owners in the settings, and the account of this Eva's GitHub login: she trusts her own work. */
  private trustedOwners(): readonly string[] {
    const login = loadGitHubAccount(this.options.paths)?.login;
    // From memory, not the file: only a save through Eva changes whom she trusts while she runs.
    const owners = this.settings.config.trust.trustedRepositoryOwners;
    return login === undefined ? owners : [...owners, login];
  }

  async setupState(): Promise<EvaSetupState> {
    const { secrets: saved, config: savedConfig } = this.settings.saved();
    // The engines, git and Telegram read the tokens at start, so a token saved since then waits for a restart.
    // The engines read the Claude Code provider at start too.
    // The vault folder too: sync, Eva's work and the Assistant read it at start.
    // An engine program that the page installed starts with the next Eva.
    const restartNeeded =
      pageSecretNames.some((name) => saved[name] !== this.options.secrets[name]) ||
      JSON.stringify(savedConfig.engines.claudeCode.provider) !==
        JSON.stringify(this.options.config.engines.claudeCode.provider) ||
      this.savedVaultPath() !== this.options.config.vaultPath ||
      this.newEngines().length > 0;
    const google = this.settings.saved().config.google.email !== null;
    return {
      ...(await this.settings.setupState()),
      installedEngines: this.newEngines(),
      progress: this.setupProgress(),
      restartNeeded,
      vaultNeedsPush: await this.vaultSetup.needsPush(),
      // Only a Google account needs uv, so Eva asks for it only then.
      uvMissing: google && !(await this.uvRuns()),
    };
  }

  /**
   * Whether a chat can run uv. The page reads the setup state often, so the answer stays for a
   * minute, and an install asks again. The question needs no token.
   */
  private uvRuns(): Promise<boolean> {
    const now = this.options.now().getTime();
    if (this.uvAnswer === null || now - this.uvAnswer.at > uvAnswerKeepMs)
      this.uvAnswer = { at: now, runs: uvRuns(this.options.runner, engineToolEnvironment(this.facts)) };
    return this.uvAnswer.runs;
  }

  /** The engines whose program the page installed since the start, which no engine runs yet. */
  private newEngines(): EngineName[] {
    const started = new Set(this.options.engines.map((engine) => engine.name));
    const installed: readonly [InstallableTool, EngineName][] = [
      ["claude", "claude-code"],
      ["pi", "pi"],
    ];
    return installed.flatMap(([program, engine]) =>
      this.installedPrograms.has(program) && !started.has(engine) ? [engine] : [],
    );
  }

  /** The person's GitHub repositories, for the vault step; see `VaultSetup`. */
  vaultRepositories(): Promise<GitHubRepository[]> {
    return this.vaultSetup.repositories();
  }

  /** Clones the vault that the person picked on the page; a restart starts to use it. */
  async cloneVault(repository: string): Promise<VaultSetupResult> {
    return this.redactSetup(await this.vaultSetup.clone(repository));
  }

  /** Starts a new vault from the template, and pushes it to a new private repository. */
  async createVault(answers: NewVaultAnswers): Promise<VaultSetupResult> {
    return this.redactSetup(await this.vaultSetup.create(answers));
  }

  /** Pushes a new local vault to a new private repository, or to an empty one. */
  async pushVault(repository: string): Promise<VaultSetupResult> {
    return this.redactSetup(await this.vaultSetup.push(repository));
  }

  /** A result is no error, so it skips the API's redaction; git's text may name a typed address with a token. */
  private redactSetup(result: VaultSetupResult): VaultSetupResult {
    const redact = (text: string | null): string | null => (text === null ? null : this.redactor.redact(text));
    return {
      folder: result.folder,
      repository: redact(result.repository),
      problem: redact(result.problem),
      // Paths of the vault, with no secret in them (#1183).
      ...(result.missingPlaces === undefined ? {} : { missingPlaces: result.missingPlaces }),
    };
  }

  /**
   * The vault folder in `config.json` now, with the machine default. It skips the vault's own
   * settings file: a broken one there must not hide a vault that the page just cloned.
   */
  private savedVaultPath(): string | null {
    const paths = this.options.paths;
    if (!existsSync(paths.config)) return this.settings.config.vaultPath;
    try {
      return withMachineDefaults(loadConfig(paths), { homeRoot: paths.root, exists: existsSync }).vaultPath;
    } catch {
      return this.settings.config.vaultPath;
    }
  }

  /** Each setup step, from the files as they are now: `eva setup` may have saved a step meanwhile. */
  setupProgress(): ProgressStep[] {
    const { config, secrets } = this.settings.saved();
    return this.progressWith(secrets, config.engines.claudeCode.provider, this.newEngines());
  }

  /**
   * The step that stops every chat. The engines read the Claude token at start, so the running
   * login decides. A token that only the files hold, or a new engine program, needs a restart first.
   */
  private chatBlocker(progress: readonly ProgressStep[]): ChatBlocker | null {
    // The running engines got their provider at start too.
    const running = chatBlocker(
      this.progressWith(this.options.secrets, this.options.config.engines.claudeCode.provider, []),
    );
    if (running !== "engine") return running;
    return chatBlocker(progress) === "engine" ? "engine" : "restart";
  }

  private progressWith(
    secrets: EvaSecrets,
    provider: ClaudeProvider | null,
    newEngines: readonly EngineName[],
  ): ProgressStep[] {
    const { config } = this.settings.saved();
    const secretsSet = {
      claudeOauthToken: secrets.claudeOauthToken !== undefined,
      githubToken: secrets.githubToken !== undefined,
      telegramBotToken: secrets.telegramBotToken !== undefined,
    };
    const vaultPath = this.savedVaultPath();
    // A saved but empty folder holds no vault yet, as after a failed clone: the step offers it again.
    const vaultReady = vaultPath !== null && holdsFiles(vaultPath);
    const folders = engineFolders(this.options.paths);
    const found = new Set([...this.options.engines.map((engine) => engine.name), ...newEngines]);
    const loggedIn = {
      "claude-code": claudeCodeLoggedIn(secrets, provider, folders.claude),
      pi: piLoginState(folders.piAgent) === "ok",
    };
    return setupProgress({
      engines: (["claude-code", "pi"] as const).map((name) => ({
        name,
        found: found.has(name),
        loggedIn: loggedIn[name],
      })),
      defaultEngine: config.engines.default,
      vaultPath: vaultReady ? vaultPath : null,
      githubToken: secretsSet.githubToken,
      githubCli: githubCliAccount(folders.gh) !== null,
      remoteAccess: this.options.remoteAccess?.current() ?? null,
      devices: this.deviceLogins.count(),
      telegram: {
        token: secretsSet.telegramBotToken,
        paired: config.telegram.allowedChatId !== null,
        dismissed: config.telegram.setupDismissed,
      },
      google: config.google.email !== null,
      checks: Object.fromEntries(this.checkResults),
    });
  }

  /**
   * Saves or removes one secret of the settings page; see `LiveSettings.saveSecret`. A GitHub token
   * also waits for its account, so a restart right after the save still has the commit identity.
   * It also logs the agents' gh in or out: one login serves Eva and her agents (#244).
   * The Telegram bot follows its token at once, so that save needs no restart.
   */
  async saveSecret(name: PageSecretName, value: string | null): Promise<{ saved: true; restartNeeded: boolean }> {
    const before = this.settings.secrets.githubToken;
    const result = this.settings.saveSecret(name, value);
    if (name === "telegramBotToken") {
      // Disconnect also forgets the chat: the person can then pair another chat from the phone.
      if (value === null) this.settings.update({ telegram: { allowedChatId: null, allowedUserId: null } });
      for (const listener of [...this.telegramTokenListeners]) await listener();
      return { saved: true, restartNeeded: false };
    }
    if (name !== "githubToken") return result;
    const token = this.settings.secrets.githubToken;
    if (token === undefined) saveGitHubAccount(this.options.paths, null);
    else if (!(await this.refreshGitHubAccount(token, token !== before)))
      this.options.logger?.log("warn", "Eva could not read the GitHub account, so commits keep git's own name.");
    await this.updateGitHubCli(token);
    return result;
  }

  /**
   * Logs the agents' gh in with the saved token, or out when none is saved. One change runs at a
   * time, and only the token that is still saved reaches gh: a quick second save wins. The vault
   * works with the token alone, so a gh problem never fails the save. The GitHub step shows it.
   */
  private updateGitHubCli(token: string | undefined): Promise<void> {
    const run = async (): Promise<void> => {
      if (this.settings.secrets.githubToken !== token) return;
      const gh = {
        ghFolder: engineFolders(this.options.paths).gh,
        runner: this.options.runner,
        environment: this.options.processEnvironment,
      };
      const problem =
        token === undefined
          ? logOutGitHubCli(gh.ghFolder)
          : ((await this.ghReadyForLogin()) ?? (await logInGitHubCli({ ...gh, token })));
      if (problem !== null)
        this.options.logger?.log(
          "warn",
          `Eva could not log ${token === undefined ? "out" : "in"} the agents' gh. ${this.redactor.redact(problem)}`,
        );
    };
    // A change that failed must not stop the ones after it.
    const next = this.githubCliChanges.then(run, run);
    this.githubCliChanges = next.catch(() => undefined);
    return next;
  }

  /**
   * A machine with no gh, or one too old for the login, gets the latest one first. So the person
   * fixes a missing gh from the phone with one press of Log in. Returns why it failed, or null.
   */
  private async ghReadyForLogin(): Promise<string | null> {
    const inputs = this.toolInstallInputs();
    const found = await findGh(inputs);
    if (found !== null && !ghTooOld(found.version)) return null;
    try {
      await installGh(inputs);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  /** The account gives the commit name and email from the next start on. */
  private refreshGitHubAccount(token: string, replacesToken = false): Promise<boolean> {
    return refreshGitHubAccount(this.options.paths, token, {
      ...(this.options.githubApiBaseUrl === undefined ? {} : { baseUrl: this.options.githubApiBaseUrl }),
      replacesToken,
      isCurrent: () => this.settings.secrets.githubToken === token,
    });
  }

  async runCheck(name: CheckName): Promise<CheckResult> {
    const secrets = this.settings.secrets;
    const result = await runCheck(name, {
      vaultPath: this.options.config.vaultPath,
      runner: this.options.runner,
      environment: gitEnvironment(this.facts, secrets),
      engines: this.options.engines,
      // A real turn needs the engine's login, as a chat has it; never the GitHub token (lesson 96).
      engineEnvironment: engineEnvironment(this.facts, secrets, this.settings.config.engines.claudeCode.provider),
      model: this.settings.config.engines.defaultModel,
      redact: (text) => this.redactor.redact(text),
      telegramToken: secrets.telegramBotToken ?? null,
      githubToken: secrets.githubToken ?? null,
      ...(this.options.githubApiBaseUrl === undefined ? {} : { githubBaseUrl: this.options.githubApiBaseUrl }),
      google: {
        config: this.settings.config.google,
        client: this.googleClient(),
        credentialsFolder: googleCredentialsFolder(this.options.paths),
        readServices: true,
        ...(this.options.googleBaseUrl === undefined ? {} : { baseUrl: this.options.googleBaseUrl }),
      },
    });
    // A token from before Eva kept the account has no record, and Eva never reads it at start. The read
    // checks the token itself: the Test can fail on the agents' gh alone (#244).
    const token = secrets.githubToken;
    if (name === "github" && token !== undefined && loadGitHubAccount(this.options.paths) === null)
      await this.refreshGitHubAccount(token);
    // The Test reads the saved settings, but chats keep the Google settings of the start.
    const shown =
      name === "google" && result.ok && this.googleRestartNeeded()
        ? { ok: true, detail: `${result.detail} Press Restart Eva so that chats use these Google settings.` }
        : result;
    this.checkResults.set(name, { ...shown, at: this.options.now().toISOString() });
    return shown;
  }

  /** The address of Google's consent page, for the scopes of the saved Google settings. */
  startGoogleLogin(): { url: string } {
    const client = this.googleClient();
    if (client === null)
      throw new EvaError(
        "google_failed",
        `Save the OAuth client id and secret first (step ${String(googleStep.client)}).`,
      );
    // Google refuses a wrong client id on its own page, where Eva never sees why (#323).
    const idProblem = googleClientIdProblem(client.clientId);
    if (idProblem !== null) throw new EvaError("google_failed", idProblem);
    return this.googleLogin.start(client.clientId, googleScopes(this.settings.config.google));
  }

  /**
   * Finishes the Google login with the address that the person pasted. The login decides the
   * account, so `google.email` follows it: `workspace-mcp` reads only the login of that email.
   */
  async finishGoogleLogin(pasted: string): Promise<{ email: string; restartNeeded: boolean }> {
    const client = this.googleClient();
    if (client === null)
      throw new EvaError(
        "google_failed",
        `Save the OAuth client id and secret first (step ${String(googleStep.client)}).`,
      );
    const { email } = await this.googleLogin.finish(pasted, client);
    if (this.settings.config.google.email !== email) this.settings.update({ google: { email } });
    return { email, restartNeeded: this.googleRestartNeeded() };
  }

  /**
   * Deletes the saved Google login and clears the account. The OAuth client stays, so a new
   * login needs no new setup. Chats got the account at start, so they keep it until a restart.
   */
  async logOutOfGoogle(): Promise<{ restartNeeded: boolean }> {
    const email = this.settings.config.google.email;
    if (email !== null) {
      await this.googleLogin.forget(email);
      this.settings.update({ google: { email: null } });
    }
    return { restartNeeded: this.googleRestartNeeded() };
  }

  /** The address of Claude's login page, from `claude setup-token`. */
  startClaudeLogin(): Promise<{ url: string }> {
    return this.claudeLogin.start();
  }

  /**
   * Types the code from Claude's page and saves the token, the same as a pasted token. The
   * engines read the token at start, so it needs a restart.
   */
  async finishClaudeLogin(code: string): Promise<{ restartNeeded: true }> {
    const { token } = await this.claudeLogin.finish(code);
    return { restartNeeded: this.settings.saveSecret("claudeOauthToken", token).restartNeeded };
  }

  /** pi's providers that the page can log in to, with their login state (#811). */
  piProviders(): Promise<PiProvider[]> {
    return this.piLogins().providers(this.piLoginPlace());
  }

  /** Starts pi's login of one provider. pi reads its logins at each turn, so a login needs no restart. */
  async startPiLogin(provider: string, method: PiLoginMethod): Promise<PiLoginState> {
    return this.afterPiLogin(await this.piLogins().start(this.piLoginPlace(), provider, method));
  }

  /** Passes the person's answer to the question of pi's login. */
  async answerPiLogin(text: string): Promise<PiLoginState> {
    return this.afterPiLogin(await this.piLogins().answer(text));
  }

  /** The state of pi's login, which the page reads while the provider confirms a device code. */
  piLoginState(): PiLoginState {
    return this.afterPiLogin(this.options.piLogin?.state() ?? idlePiLogin);
  }

  stopPiLogin(): void {
    this.options.piLogin?.stop();
  }

  /** The models of pi's logins, for the tier fields of the pi card. */
  piModels(): Promise<PiModel[]> {
    return this.piLogins().models(this.piLoginPlace());
  }

  async logOutOfPi(provider: string): Promise<void> {
    await this.piLogins().logout(this.piLoginPlace(), provider);
  }

  private piLogins(): PiLogins {
    const logins = this.options.piLogin ?? null;
    if (logins === null) throw new EvaError("pi_login_failed", "This Eva cannot run the pi login.");
    return logins;
  }

  private piLoginPlace(): { cwd: string; environment: Record<string, string> } {
    return { cwd: this.options.paths.root, environment: engineToolEnvironment(this.facts) };
  }

  /**
   * A login that worked ends the alert of an expired pi login at once, before the next chat. pi's
   * own lines leave the core redacted: a provider's error can repeat the key that it refused.
   */
  private afterPiLogin(state: PiLoginState): PiLoginState {
    if (state.status === "done") this.alerts.report("engine_login:pi", null);
    const redact = (text: string | null): string | null => (text === null ? null : this.redactor.redact(text));
    return { ...state, error: redact(state.error), progress: redact(state.progress) };
  }

  /** Starts the GitHub browser login, or gives the code of the login that waits. */
  startGitHubLogin(): Promise<{ code: string; url: string }> {
    return this.githubLogin.start();
  }

  /** Waits until the person confirms the code and the token is saved. Git reads it at start. */
  async finishGitHubLogin(): Promise<{ restartNeeded: true }> {
    await this.githubLogin.finish();
    return { restartNeeded: true };
  }

  private googleClient(): { clientId: string; clientSecret: string } | null {
    const { googleOauthClientId, googleOauthClientSecret } = this.settings.secrets;
    return googleOauthClientId === undefined || googleOauthClientSecret === undefined
      ? null
      : { clientId: googleOauthClientId, clientSecret: googleOauthClientSecret };
  }

  /**
   * Removes old logs, scratch files and package caches once a day, with or without vault sync. It waits
   * for the end of an Assistant turn, so a file never goes away under a running agent (lessons 22, 30).
   */
  private cleanUpIfDue(): void {
    const now = this.options.now();
    if (this.lastHousekeepingAt !== null && now.getTime() - this.lastHousekeepingAt.getTime() < housekeepingIntervalMs)
      return;
    if (this.vaultTurnRunning()) return;
    this.lastHousekeepingAt = now;
    this.options.removeOldLogs?.();
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath !== null) cleanScratch(vaultPath, now);
    // The cache of a chat that works now stays, whatever its age (#1159).
    const cacheRoot = toolCacheRoot(this.options.paths);
    const working = this.sessions.list().filter((session) => this.sessions.isActive(session.id));
    sweepToolCaches(
      cacheRoot,
      now,
      working.map((session) => session.startFolder),
    );
    this.inBackground("The package cache delete", () => emptyToolCacheTrash(cacheRoot));
  }

  /**
   * Claims the hub when a start could not, such as before the network was up (#529). The fetch
   * comes first, so the claim never hides one that another machine pushed. The role stays "hub":
   * a vault with no claim reads as the hub, so the start already ran the vault migrations.
   */
  private claimHubAfterFetch(): void {
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath === null) return;
    // A full disk must not stop the sync step.
    try {
      if (claimHubIfUnclaimed(vaultPath, this.machine, this.options.now()))
        this.options.logger?.log("info", "No machine was the hub yet, so this machine claimed it.");
    } catch (error) {
      this.options.logger?.log("warn", "The hub claim failed.", {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private noticeRoleChange(): void {
    const role = this.role();
    if (role === this.lastRole) return;
    this.lastRole = role;
    this.options.logger?.log(
      "info",
      role === "hub" ? "This machine became the hub." : "Another machine is now the hub.",
    );
    // The start ran only the machine migrations on a satellite, and the new hub runs those of the vault.
    if (role === "hub") {
      if (this.runVaultMigrations()?.kind === "done") this.alignTemplate();
    } else {
      this.alerts.report("template_alignment", null);
    }
    // A satellite shows no warning: only the hub upgrades the vault.
    this.reportVaultStructure();
    for (const listener of this.roleListeners) listener(role);
  }

  private runVaultMigrations(): MigrationRun | null {
    const vaultPath = this.options.config.vaultPath;
    // A vault folder that is not cloned yet has no hub file, so this machine reads as the hub.
    // An open vault upgrade holds them until its end (#773).
    if (vaultPath === null || !existsSync(vaultPath) || upgradeIsOpen(vaultPath)) return null;
    const run = runMigrations({
      store: "vault",
      migrations,
      paths: this.options.paths,
      vaultPath,
      version: evaVersion,
      now: this.options.now,
    });
    this.reportMigrationRun("vault", run);
    return run;
  }

  private reportMigrationRun(store: MigrationStore, run: MigrationRun): void {
    if (run.kind === "done") {
      if (run.applied.length > 0) this.options.logger?.log("info", "Migrations ran.", { store, applied: run.applied });
      if (run.later.length > 0)
        this.options.logger?.log("info", "Migrations wait for a later start.", { store, later: run.later });
      return;
    }
    if (run.kind === "failed") {
      this.alerts.notify(`migration_failed:${store}`, "error", migrationFailedMessage(store, run.id, run.reason));
      return;
    }
    // noticeVaultAhead raises the alert of a vault that is ahead, and keeps it open until this Eva updates.
    if (store === "machine") this.alerts.notify("machine_ahead", "warn", machineAheadMessage(evaVersion));
  }

  /** The version that a vault from a newer Eva needs, "newest" when its record does not say, or undefined. */
  private vaultNeeds(): string | undefined {
    const vaultPath = this.options.config.vaultPath;
    const ahead = vaultPath === null ? null : vaultAhead(vaultPath);
    if (ahead === null) return undefined;
    return ahead.version ?? "newest";
  }

  /**
   * The walls of each Project chat (#711), with the socket filter that this computer allows (#760),
   * and whether pi's shell goes in the sandbox (#759).
   */
  private wallRoots(): WallRoots {
    const { paths, config } = this.options;
    return {
      ...projectWallRoots(paths, config.vaultPath, config.projectRoots),
      socketFilter: this.socketFilter,
      shellSandbox: this.shellSandbox,
    };
  }

  private noticeVaultAhead(): void {
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath === null) return;
    this.alerts.report("vault_ahead", vaultAheadProblem(vaultAhead(vaultPath), this.machine, evaVersion));
  }

  /** The problems of the vault's encryption, after each sync step (#707). */
  private noticeVaultSecrets(): void {
    if (this.options.config.vaultPath === null) return;
    const { hasKey, keyChanged } = this.encryption.status(null, null);
    const problems = vaultSecretsProblems({ hasKey, keyChanged, withheld: this.vault.currentState.withheldFiles });
    for (const [key, problem] of Object.entries(problems)) this.alerts.report(key, problem);
    const added = this.vaultSecrets?.takeNewDefaults() ?? [];
    if (added.length > 0) {
      // The round that took the new defaults encrypted their files, so each one carries Eva's header now.
      const files = filesFreedBy(this.options.config.vaultPath, new SecretMatcher(added), new SecretMatcher([]));
      this.alerts.notify("vault_new_secret_defaults", "news", newSecretDefaultsNews(added, files));
    }
    this.checkPlainHistory();
  }

  /** Warns about each file that Eva encrypted while the vault remote still holds it plain (#1110). */
  private checkPlainHistory(): void {
    const encrypted = this.vaultSecrets?.takeNewlyEncrypted() ?? [];
    this.plainHistory.consider(encrypted, this.encryption.takeOldNames()).catch((error: unknown) => {
      // The check never stops a sync: the person loses one warning, and the files stay encrypted.
      this.options.logger?.log("warn", "Eva could not check the vault history for plain versions.", {
        reason: String(error),
      });
    });
  }

  /**
   * Writes this machine's open problems to the vault, and the next save pushes them. Only the hub
   * runs Telegram, so the hub raises the problems of the other machines (#126).
   */
  private exchangeMachineReports(): void {
    const vaultPath = this.options.config.vaultPath;
    if (vaultPath === null) return;
    // The role reads hub.json now, because this hook runs before the tick notices a role change.
    const isHub = this.role() === "hub";
    if (!isHub) {
      // The new hub sends these problems, so a "resolved" line from here would be false.
      for (const keys of this.relayed.values()) for (const key of keys) this.alerts.dismiss(key);
      this.relayed = new Map();
      // A satellite runs no Thing of Eva, so nothing would clear their problems of its time as hub.
      for (const alert of this.alerts.openAlerts())
        if (alert.key.startsWith("eva_work:")) this.alerts.dismiss(alert.key);
      // A satellite runs no calendar pass, so nothing would close its questions and its problem.
      for (const alert of this.alerts.openAlerts())
        if (alert.key.startsWith(calendarQuestionPrefix) || alert.key === thingCalendarProblemKey)
          this.alerts.dismiss(alert.key);
    }
    const problems = this.alerts
      .openAlerts()
      // A sync problem would travel through the sync that it breaks, so it arrives only after it clears.
      .filter((alert) => alert.key !== "vault_sync" && !alert.key.startsWith("machine:"))
      // The hub warns about the vault structure itself, so a relay of it would come twice (#801).
      .filter((alert) => alert.key !== vaultStructureKey)
      // Every machine sees the same vault and warns about its places itself (#1183).
      .filter((alert) => alert.key !== vaultPlacesKey)
      // The hub sends the reminders, so it must know which notice the person hid here.
      .map((alert) => {
        if (!this.alerts.isHidden(alert.key)) return alert;
        const hiddenUntil = this.alerts.snoozedUntil(alert.key);
        return { ...alert, hidden: true as const, ...(hiddenUntil === undefined ? {} : { hiddenUntil }) };
      });
    const now = this.options.now();
    const written = writeMachineReport(vaultPath, { machine: this.machine, version: evaVersion, problems }, now);
    if (written === "no_vault") return;
    this.noticeReportName(written === "name_taken");

    if (!isHub) {
      this.forgetStaleRelayedMarks();
      return;
    }
    const relayed = new Map<string, ReadonlySet<string>>();
    for (const { file, report } of readMachineReports(vaultPath)) {
      if (report === null) {
        // A broken file, such as one in a sync conflict, keeps its problems until it reads again.
        const kept = this.relayed.get(file);
        if (kept !== undefined) relayed.set(file, kept);
        continue;
      }
      if (report.machine === this.machine) continue;
      const ageMs = report.reportedAt === undefined ? null : now.getTime() - Date.parse(report.reportedAt);
      const keys = new Set<string>();
      for (const problem of report.problems) {
        const key = `machine:${report.machine}:${problem.key}`;
        keys.add(key);
        // The person hid it on that machine, so the hub sends no alert for it either.
        this.alerts.relayMark(
          key,
          problem.hidden === true
            ? { level: problem.level, ...(problem.hiddenUntil === undefined ? {} : { until: problem.hiddenUntil }) }
            : null,
        );
        this.alerts.report(
          key,
          relayedProblem(report.machine, this.machine, machineReportFile(report.machine), problem, ageMs),
        );
      }
      relayed.set(file, keys);
    }
    for (const [file, keys] of this.relayed)
      for (const key of keys) {
        if (relayed.get(file)?.has(key) === true) continue;
        // Windows sends its gap as news now, so "The shell stays out of the vault" would be false (#825).
        if (key.endsWith(":shell_wall")) this.alerts.dismiss(key);
        // A read notice about plain versions is no fix: the remote still holds them, so "resolved" would be false (#1110).
        else if (key.includes(":vault_plain_history:")) this.alerts.dismiss(key);
        else this.alerts.report(key, null);
      }
    this.relayed = relayed;
    this.forgetStaleRelayedMarks();
  }

  /**
   * Once, after the first read of the machine reports. A relayed problem that cleared while Eva
   * was off never reports "resolved" here, so its saved mark would silence its next failure.
   */
  private forgetStaleRelayedMarks(): void {
    if (this.hiddenMarksChecked) return;
    this.hiddenMarksChecked = true;
    this.alerts.forgetHiddenUnlessOpen((key) => key.startsWith("machine:"));
  }

  /** Logs once when another machine's report holds the file of this machine's name. */
  private noticeReportName(taken: boolean): void {
    if (taken && !this.reportNameTaken)
      this.options.logger?.log("warn", "Another machine's report uses the file of this machine's name.", {
        file: machineReportFile(this.machine),
      });
    this.reportNameTaken = taken;
  }

  /**
   * An Assistant chat and a specialist chat both work in the vault (#703). `except` is a chat whose
   * turn ends now, so it no longer counts.
   */
  private vaultTurnRunning(except?: string): boolean {
    return this.sessions
      .list()
      .some((session) => chatKind(session) !== "project" && session.id !== except && this.sessions.isBusy(session.id));
  }

  /** Runs a task that nobody awaits, and logs its failure instead of losing it (lesson 50). */
  private inBackground(what: string, task: () => Promise<unknown>): void {
    task().catch((error: unknown) => {
      this.options.logger?.log("error", `${what} failed.`, {
        reason: error instanceof Error ? (error.stack ?? error.message) : String(error),
      });
    });
  }

  private downloadsOwnUpdate(): boolean {
    return this.updater?.status().phase === "updating";
  }

  /**
   * Runs one step of the engine update apart, then reports its result, so a failure reaches the
   * phone also when the page has stopped asking.
   */
  private runEngineUpdate(step: () => Promise<unknown>): void {
    const previous = this.engineUpdater?.status().last ?? null;
    this.inBackground("The engine update", async () => {
      await step();
      // A step that ran nothing keeps the old result; reporting it again would repeat its alert.
      const last = this.engineUpdater?.status().last ?? null;
      if (last !== null && last !== previous) this.alerts.report("engine_update", engineUpdateProblem(last));
    });
  }

  private noticeUpdateState(): void {
    const status = this.updater?.status();
    if (status === undefined) return;
    const problem = updateProblem(status);
    if (problem !== "keep") this.alerts.report("update", problem);
    this.announceHeldBack(status);
  }

  /**
   * Sends one message for each new held-back release, never one at each check. The file keeps
   * the newest announced version, so a restart does not send it again.
   */
  private announceHeldBack(status: UpdateStatus): void {
    const news = heldBackNews(status);
    if (news === null || status.heldBack === null) return;
    const file = this.options.paths.updatesState;
    const read = readJsonTolerant(file);
    const announced =
      read.ok && typeof read.value === "object" && read.value !== null && "announced" in read.value
        ? read.value.announced
        : null;
    if (typeof announced === "string" && !isNewerVersion(status.heldBack, announced)) return;
    writeFileAtomic(file, `${JSON.stringify({ announced: status.heldBack }, null, 2)}\n`);
    this.alerts.notify("update_held_back", "news", news);
  }

  /**
   * True when the saved Google settings differ from the ones that chats got at start.
   * `workspace-mcp` reads the login file at each call, but its flags and account come from the start.
   */
  private googleRestartNeeded(): boolean {
    const started = this.googleServer(this.options.config.google, this.options.secrets);
    const saved = this.googleServer(this.settings.config.google, this.settings.secrets);
    return JSON.stringify(started) !== JSON.stringify(saved);
  }

  private assistantMcpServers(): Record<string, McpServerSpec> {
    const google = this.googleServer(this.options.config.google, this.options.secrets);
    return google === null ? {} : { google };
  }

  private googleServer(config: EvaConfig["google"], secrets: EvaSecrets): McpServerSpec | null {
    return googleMcpServer({
      config,
      secrets,
      credentialsFolder: googleCredentialsFolder(this.options.paths),
      // Use the start value, so that a change of the vault path waits for a restart, as the chats do.
      vaultPath: this.options.config.vaultPath,
      // The agent's engine starts this server, so it gets no GitHub token (lesson 96).
      environment: buildChildEnvironment(this.options.processEnvironment, baseEnvironmentAllowlist),
    });
  }
}

/** A file in place of the folder, or a folder that Eva cannot read, holds no vault. */
function holdsFiles(folder: string): boolean {
  try {
    return readdirSync(folder).length > 0;
  } catch {
    return false;
  }
}

/** The device flow of `eva setup`, with Eva's OAuth App, or null while she has none. */
function defaultGitHubLogin(now: () => Date): DeviceLogin | null {
  const clientId = githubClientId;
  if (clientId === null) return null;
  return (show, sleep) => githubDeviceLogin({ clientId, show, sleep, clock: { now } });
}

/** The time that a permission and a question wait for the person, from the minutes of the settings. */
function answerTimeoutsOf(config: EvaConfig): AnswerTimeouts {
  const ms = (minutes: number | null): number | null => (minutes === null ? null : minutes * 60_000);
  return {
    permissionMs: ms(config.answerTimeouts.permissionMinutes),
    questionMs: ms(config.answerTimeouts.questionMinutes),
  };
}
