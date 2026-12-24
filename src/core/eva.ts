import { hostname } from "node:os";
import { join } from "node:path";
import { backgroundRunner, type InBackground } from "../shared/background.ts";
import { defaultLifePlaces } from "../shared/life-places.ts";
import { readRecentLogEntries, type LogEntry, type RecentLogQuery } from "../shared/logger.ts";
import { worksInClones } from "../shared/project-types.ts";
import { Redactor } from "../shared/redaction.ts";
import { systemTerminalProcessStarter } from "../shared/terminal-process.ts";
import { evaVersion } from "../shared/version.ts";
import type { AlertCenter } from "./alerts/alert-center.ts";
import { ChatNotifications, holdingChat } from "./alerts/chat-notifications.ts";
import { EngineAlerts } from "./alerts/engine-alerts.ts";
import { MachineRelay } from "./alerts/machine-relay.ts";
import { Problems } from "./alerts/problems.ts";
import { PushAlerts } from "./alerts/push-alerts.ts";
import { openAlertCenter } from "./alerts/saved-alerts.ts";
import { ComposerMenu } from "./composer-menu/composer-menu.ts";
import { InstallLock } from "./engine-install/install-lock.ts";
import { Tools } from "./engine-install/tools.ts";
import type { EvaOptions } from "./eva-options.ts";
import type { EvaStatus, LastTurnStatus } from "./eva-status.ts";
import { Files } from "./files/files.ts";
import { SearchIndex } from "./files/search-index.ts";
import { receivedFolder } from "./files/vault-files.ts";
import { GoogleCalendar } from "./google/google-calendar.ts";
import { GoogleConnection } from "./google/google-connection.ts";
import { GoogleTasks } from "./google/google-tasks.ts";
import { GoogleThingCalendar } from "./google/google-thing-calendar.ts";
import {
  engineEnvironment,
  engineToolEnvironment,
  gitEnvironment,
  toolCacheRoot,
  type InstanceFacts,
} from "./instance/child-environments.ts";
import { commitIdentity } from "./instance/commit-identity.ts";
import { Housekeeping } from "./instance/housekeeping.ts";
import { HubRole } from "./instance/hub-role.ts";
import { readHubClaim } from "./instance/hub.ts";
import { Life } from "./life/life.ts";
import { Location } from "./location/location.ts";
import type { StartMigrations } from "./migrations/migrations.ts";
import { VaultMigrations } from "./migrations/vault-migrations.ts";
import { ModelCalls } from "./model-calls/model-calls.ts";
import { AssistantPreparer } from "./modes/assistant-mode.ts";
import { AssistantRules } from "./modes/assistant-rules.ts";
import { EvaCore } from "./modes/eva-core.ts";
import { formatSettingsOf } from "./modes/format-block.ts";
import { ProjectPreparer } from "./modes/project-mode.ts";
import { SpecialistPreparer } from "./modes/specialist-mode.ts";
import { ChatPages } from "./pages/chat-pages.ts";
import { PageKeeper } from "./pages/page-keeper.ts";
import { CloneOriginStore, readOriginUrl, TrustStore } from "./projects/clones.ts";
import { ProjectWork } from "./projects/project-work.ts";
import { Projects } from "./projects/projects.ts";
import { ghApiRequest } from "./projects/repository-facts.ts";
import { TrustedRepositories } from "./projects/trusted-repositories.ts";
import { DeviceLogins } from "./remote-access/device-logins.ts";
import { PhoneAccess } from "./remote-access/phone-access.ts";
import { ChatNamer } from "./sessions/chat-namer.ts";
import { ChatSummarizer } from "./sessions/chat-summary.ts";
import { Chats } from "./sessions/chats.ts";
import { Explanations } from "./sessions/explanations.ts";
import { refsStillNamed } from "./sessions/retry-undo.ts";
import { ScheduledChats } from "./sessions/scheduled-chats.ts";
import type { AnswerTimeouts } from "./sessions/session-approvals.ts";
import { SessionManager } from "./sessions/session-manager.ts";
import { SessionStore } from "./sessions/session-store.ts";
import { ChatPromptStore } from "./sessions/chat-prompt-store.ts";
import { StepDetailsStore } from "./sessions/step-details-store.ts";
import { UnsentTextStore } from "./sessions/unsent-texts.ts";
import { EvaSettings } from "./settings/eva-settings.ts";
import type { EvaConfig } from "./settings/home.ts";
import { readLifePlaces } from "./settings/life-places.ts";
import { LiveSettings } from "./settings/live-settings.ts";
import { effectiveTimeZone } from "./settings/time-zone.ts";
import { ConnectionChecks } from "./setup/connection-checks.ts";
import { EngineLogins } from "./setup/engine-logins.ts";
import { missingSteps } from "./setup/progress.ts";
import { Setup } from "./setup/setup.ts";
import { ShellWalls } from "./shell-sandbox/shell-walls.ts";
import { EvaWork } from "./things/eva-work.ts";
import { standardPrompts } from "./things/standard-prompts.ts";
import { ThingCalendarKeeper } from "./things/thing-calendar-keeper.ts";
import { Things } from "./things/things.ts";
import { EngineUpdates } from "./updates/engine-updates.ts";
import { Updates } from "./updates/updates.ts";
import { EssentialPlaces } from "./vault/essential-places.ts";
import { GitHubConnection } from "./vault/github-connection.ts";
import { PersonalFacts } from "./vault/personal-facts.ts";
import { SecretNotices } from "./vault/secret-notices.ts";
import { StructureUpgrades } from "./vault/structure-upgrades.ts";
import { TemplateAlignment, templateHistory } from "./vault/template-alignment.ts";
import { TemplateParts } from "./vault/template-parts.ts";
import { VaultEncryption } from "./vault/vault-encryption.ts";
import { VaultKeys } from "./vault/vault-keys.ts";
import { VaultSecrets } from "./vault/vault-secrets.ts";
import { VaultSync } from "./vault/vault-sync.ts";
import { templateParts } from "./vault/vault-template.ts";
import { VaultUpgrade } from "./vault/vault-upgrade.ts";
import { VaultUpkeep } from "./vault/vault-upkeep.ts";
import { Voice } from "./voice/voice.ts";
import { baseWidgets } from "./widgets/base-widgets.ts";
import { DataFormatRecord, dataFormatEditedMessage } from "./widgets/data-format-writer.ts";
import { WidgetApprovals } from "./widgets/widget-approvals.ts";
import { WidgetCopies } from "./widgets/widget-copies.ts";
import { PreviewGrants } from "./widgets/widget-previews.ts";
import { WidgetUpdates } from "./widgets/widget-updates.ts";
import { Widgets } from "./widgets/widgets.ts";

/** A turn may run long (a big refactor), but never for ever. */
const turnTimeoutMs = 2 * 60 * 60_000;
/** A running chat pauses the vault sync and the updates, so even a wait for the person ends (#938). */
const turnCapMs = 12 * 60 * 60_000;
/** The runner of Eva's work checks each minute whether its interval passed. */
const evaWorkTickMs = 60_000;
/** A cold start of an engine and one short answer. */
const modelCallTimeoutMs = 90_000;
/** How often the background tick runs. */
const backgroundTickMs = 60_000;
/** The front end that asked for a restart answers first, then Eva stops. */
const restartDelayMs = 500;
/** The most entries that `recentLogs` gives. */
export const maxLogEntries = 100;

/**
 * One Eva instance: the core that every front end talks to. This class makes the services, joins them, and says in
 * what order they start, tick and stop. The work itself lives in the services.
 *
 * The services never import each other. A service that needs another one gets a callback in its options.
 */
export class Eva {
  // The hub and the vault.
  /** Whether this machine is the hub of the vault. */
  readonly hub: HubRole;
  /** The vault sync and its upkeep. */
  readonly vault: VaultUpkeep;
  /** The encryption of the vault's secret files (#707): only a device's own request decrypts. */
  readonly encryption: VaultEncryption;
  /** The template parts of the vault, and the person's choices for them. */
  readonly templateParts: TemplateParts;
  /** The places that Eva needs in the vault (#1183). */
  readonly vaultPlaces: EssentialPlaces;
  /** The structure version of the vault, and its upgrades (#773). */
  readonly vaultUpgrades: StructureUpgrades;
  /** The person's facts from `Life/About me.md`. */
  readonly facts: PersonalFacts;
  private readonly migrations: VaultMigrations;
  private readonly secretNotices: SecretNotices;

  // The alerts and the devices.
  /** The open problems and the notification history. */
  readonly problems: Problems;
  /** Eva's alerts as notifications on the person's devices. */
  readonly push: PushAlerts;
  /** The alerts about the engines. */
  readonly engineAlerts: EngineAlerts;
  /** The web UI's device logins, which the Telegram bot confirms. */
  readonly deviceLogins: DeviceLogins;
  /** The place of the person, from the phone and from the vault. */
  readonly location: Location;
  private readonly alerts: AlertCenter;
  private readonly relay: MachineRelay;

  // The settings, the accounts and the setup.
  /** The settings and the secrets, as the front ends read and change them. */
  readonly settings: EvaSettings;
  /** The person's Google account: its login, and the inputs of the calls to Google. */
  readonly google: GoogleConnection;
  /** The person's GitHub account: its login, and the login of the agents' gh. */
  readonly github: GitHubConnection;
  /** The logins of the engines from the page: Claude's, and the ones of pi's providers. */
  readonly engineLogins: EngineLogins;
  /** Whose repositories Eva trusts, and the person's saved answers. */
  readonly trust: TrustedRepositories;
  /** The Test buttons of the page, with their last results. */
  readonly checks: ConnectionChecks;
  /** What the setup still needs, and the vault step of the page. */
  readonly setup: Setup;
  /** The settings as changed since the start, for Eva's own reads and saves. */
  private readonly live: LiveSettings;

  // The chats.
  /** The chats and their turns: every message, answer and event of an engine goes through here. */
  readonly sessions: SessionManager;
  /** What the person does with a chat: start, fork, retry, name it, and allow its requests. */
  readonly chats: Chats;
  /** The plain-words explanations of the steps and of the requests that wait for permission. */
  readonly explanations: Explanations;
  /** The unsent text of each chat, which every page of the web app shows. */
  readonly unsentTexts: UnsentTextStore;
  /** The person's rules for chat names. Null when no vault is configured. */
  readonly chatNames: ChatNamer | null;
  /** The text actions and saved prompts of the message box, or null without a vault. */
  readonly composerMenu: ComposerMenu | null;
  /** The person's rules for Eva, in `.eva/assistant.md`. Null when no vault is configured. */
  readonly assistantRules: AssistantRules | null;
  /** One question to a model with one answer, for any feature that needs a short text. */
  readonly modelCalls: ModelCalls;

  // The projects, the files, the pages and the widgets.
  /** The projects of the vault: the list, and the new project. */
  readonly projects: Projects;
  /** The work on projects: chats, clones and repository setup. */
  readonly projectWork: ProjectWork;
  /** The vault's files for the file explorer and the chats. */
  readonly files: Files;
  /** The entities of `Life/`. */
  readonly life: Life;
  /** The pages that answers show (#1129). Null when no vault is configured. */
  readonly pages: ChatPages | null;
  /** Keeps and pins the pages of the chat answers. */
  readonly savedPages: PageKeeper;
  /** The widgets of the home page (#691). Null when no vault is configured. */
  readonly widgets: Widgets | null;
  private readonly searchIndex: SearchIndex;

  // The Things.
  /** The Things of the person and of Eva, for the front ends. */
  readonly things: Things;
  /** The Google Calendar events of the narrow Things (#1414). */
  readonly thingCalendar: ThingCalendarKeeper;
  /** The runs of Eva's own Things (#1415). */
  readonly evaWork: EvaWork;

  // The programs and the updates.
  /** The versions and the installs of the tools, for the Updates page. */
  readonly tools: Tools;
  /** Voice notes and read aloud, with their models. */
  readonly voice: Voice;
  /** Eva's own updates. */
  readonly updates: Updates;
  /** The update of Claude Code. */
  readonly engineUpdates: EngineUpdates;
  /** Phone access through Tailscale. */
  readonly phoneAccess: PhoneAccess;
  private readonly shellWalls: ShellWalls;
  private readonly housekeeping: Housekeeping;

  // Eva's own state.
  private readonly options: EvaOptions;
  private readonly redactor: Redactor;
  /** Runs a task that nobody awaits, and logs its failure. */
  private readonly inBackground: InBackground;
  private lastTurn: LastTurnStatus | null;
  private sweepTimer: ReturnType<typeof setInterval> | null;
  private backgroundTimer: ReturnType<typeof setInterval> | null;
  /** Ticks the runner of Eva's work, which also runs the calendar pass of the Things. */
  private evaWorkTimer: ReturnType<typeof setInterval> | null;
  /** A slow git step can outlast a timer period; this flag keeps the tick from running twice at once. */
  private backgroundTicking: boolean;

  /**
   * Makes and joins the services. Nothing runs yet: `startBackgroundWork` and `reportStartMigrations` start the work.
   *
   * A callback, such as `() => this.vault.pull()`, runs only after the construction. So a service can call one that
   * comes later. A service that goes in directly must come first: the comments name the places where this matters.
   */
  constructor(options: EvaOptions) {
    this.options = options;
    this.lastTurn = null;
    this.sweepTimer = null;
    this.backgroundTimer = null;
    this.evaWorkTimer = null;
    this.backgroundTicking = false;
    const { config, paths, runner, now } = options;
    const vaultPath = config.vaultPath;
    const inBackground = backgroundRunner(options.logger);
    this.inBackground = inBackground;
    // An absent logger stays out of the options of a service: `exactOptionalPropertyTypes` refuses `undefined`.
    const logger = options.logger === undefined ? {} : { logger: options.logger };

    // The redactor learns every secret first: a service can log while it starts.
    const redactor = new Redactor();
    for (const secret of Object.values(options.secrets)) redactor.addSecret(secret);
    this.redactor = redactor;

    // What many services share.
    const redact = (text: string): string => redactor.redact(text);
    const isHub = (): boolean => this.hub.role() === "hub";
    const exclusive = <Result>(work: () => Result): Promise<Result> => this.vault.exclusive(work);
    const vaultTurnRunning = (except?: string): boolean => this.chats.vaultTurnRunning(except);
    const timeZone = (): string => effectiveTimeZone(this.live.config.timeZone);
    const instanceFacts: InstanceFacts = {
      paths,
      processEnvironment: options.processEnvironment,
      ...(options.evaCommand === undefined ? {} : { evaCommand: options.evaCommand }),
      commitIdentity: commitIdentity(paths, config),
    };
    const ownGitEnvironment = gitEnvironment(instanceFacts, options.secrets);
    const agentEnvironment = engineEnvironment(instanceFacts, options.secrets, config.engines.claudeCode.provider);
    const engineNames = options.engines.map((engine) => engine.name);
    const platform = options.toolPlaces?.platform ?? process.platform;
    const githubApi = options.githubApiBaseUrl === undefined ? {} : { githubApiBaseUrl: options.githubApiBaseUrl };

    this.alerts = openAlertCenter({ paths, now, redactor, ...logger });
    const alerts = this.alerts;
    this.live = new LiveSettings({
      paths,
      config,
      secrets: options.secrets,
      redactor,
      readVaultRemote: () =>
        vaultPath === null ? Promise.resolve(null) : readOriginUrl(vaultPath, runner, ownGitEnvironment),
      engines: engineNames,
    });
    const live = this.live;

    // The hub. Its role exists before every service, as many of them ask for it.
    this.hub = new HubRole({
      vaultPath,
      machine: config.machineName ?? hostname(),
      now,
      ...logger,
      syncNow: () => this.vault.syncNow(),
      beforeListeners: (role) => {
        // The start ran only the machine migrations on a satellite, and the new hub runs those of the vault.
        if (role === "hub") {
          if (this.migrations.run()?.kind === "done") this.templateParts.align();
        } else {
          this.templateParts.clearProblem();
        }
        // A satellite shows no warning: only the hub upgrades the vault.
        this.vaultUpgrades.report();
      },
    });
    const machine = this.hub.machine;
    this.migrations = new VaultMigrations({ paths, vaultPath, machine, now, alerts, ...logger });

    // The vault. The sync, the encryption and the notices share the one `VaultSecrets`.
    const vaultSecrets =
      vaultPath === null
        ? null
        : new VaultSecrets({ vaultPath, machineStatePath: join(paths.stateFolder, "vault-secrets.json") });
    const gitSync =
      vaultPath === null
        ? null
        : new VaultSync({
            vaultPath,
            runner,
            environment: ownGitEnvironment,
            now,
            redact,
            ...(vaultSecrets === null ? {} : { secrets: vaultSecrets }),
            ...logger,
          });
    const evaCore = new EvaCore(paths.enginesFolder, options.logger ?? null);
    const vaultUpgrade =
      vaultPath === null || gitSync === null
        ? null
        : new VaultUpgrade({
            vaultPath,
            sync: gitSync,
            isHub,
            syncEnabled: () => config.sync.enabled,
            stateFolder: join(paths.stateFolder, "vault-upgrade"),
            skillFolder: () => evaCore.skillFolder("vault-upgrade"),
            // The open branch held these back. Only the hub runs the vault migrations: a drop also runs on a satellite.
            afterBranch: () => {
              if (isHub() && this.migrations.run()?.kind === "done") this.templateParts.align();
              inBackground("The location write", () => this.location.writeIfDue());
            },
          });
    this.vault = new VaultUpkeep({
      vaultSync: gitSync,
      now,
      // The start value, as the sweep timer reads it: a change of the setting waits for a restart.
      syncEnabled: () => config.sync.enabled,
      vaultTurnRunning,
      reportProblem: (problem) => {
        alerts.report("vault_sync", problem);
      },
      afterSync: () => {
        this.migrations.noticeAhead();
        this.secretNotices.notice();
        this.templateParts.notice();
        this.vaultPlaces.notice();
        // A pull can bring a widget list that another computer changed. `syncFormats` never throws.
        if (isHub()) void this.widgets?.syncFormats();
        // Last, so the report of this machine holds the problems that the checks above raised.
        // A full disk or a reserved file name must not stop the sync step.
        try {
          this.relay.exchange();
        } catch (error) {
          options.logger?.log("warn", "The machine report failed.", {
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      },
      afterFetch: () => {
        this.hub.claimAfterFetch();
      },
      ...logger,
    });
    this.deviceLogins = new DeviceLogins({ path: paths.devices, now });
    // A removed device must not see the start of a reply on its lock screen.
    this.deviceLogins.onForget(() => {
      this.push.keepDevices(new Set(this.deviceLogins.list(null).map((device) => device.id)));
    });
    this.encryption = new VaultEncryption({
      vaultPath: () => vaultPath,
      secrets: () => vaultSecrets,
      // Each use checks the device again, so a forgotten device's key stops working at once.
      keys: new VaultKeys({
        vaultPath: () => vaultPath,
        now,
        isDeviceValid: (token) => this.deviceLogins.isValidToken(token),
      }),
      vault: this.vault,
    });
    this.secretNotices = new SecretNotices({
      vaultPath,
      secrets: vaultSecrets,
      encryption: this.encryption,
      vault: this.vault,
      statePath: paths.plainHistoryState,
      alerts,
      ...logger,
    });
    this.templateParts = new TemplateParts({
      alignment:
        vaultPath === null
          ? null
          : new TemplateAlignment({
              vaultPath,
              parts: templateParts,
              history: templateHistory,
              standards: standardPrompts,
              evaVersion,
              now,
            }),
      vaultPath,
      isHub,
      alerts,
      ...logger,
    });
    this.vaultPlaces = new EssentialPlaces({ vaultPath, paths, vault: this.vault, vaultTurnRunning, alerts });
    this.vaultUpgrades = new StructureUpgrades({
      upgrade: vaultUpgrade,
      vaultPath,
      stateFile: paths.vaultStructureState,
      isHub,
      alerts,
      ...logger,
      reportSyncState: () => {
        this.vault.reportState();
      },
      noticePlaces: () => {
        this.vaultPlaces.notice();
      },
    });
    this.facts = new PersonalFacts({ vaultPath, runner, gitEnvironment: ownGitEnvironment });

    // The alerts.
    this.problems = new Problems({
      alerts,
      readStructureWarning: () => this.vaultUpgrades.markRead(),
      readPlainHistory: (key) => this.secretNotices.read(key),
    });
    this.push = new PushAlerts({
      paths,
      now,
      ...(options.pushSender === undefined ? {} : { send: options.pushSender }),
      ...logger,
      isHub,
      deviceIdOf: (token) => this.deviceLogins.list(token).find((each) => each.current)?.id ?? null,
    });
    // Only the hub pushes, as only the hub runs Telegram: it relays the problems of the other
    // machines, so a device that also subscribed on a satellite would get each one twice.
    // It subscribes here, so the push goes out before the Telegram message.
    alerts.onAlert((alert) => (isHub() ? this.push.send(alert, "alerts") : undefined));
    this.engineAlerts = new EngineAlerts({
      alerts,
      sessions: { list: () => this.sessions.list() },
      startEngines: config.engines,
      startSecrets: options.secrets,
      engineNames,
      ...(options.locateEngine === undefined ? {} : { locateEngine: options.locateEngine }),
      platform,
    });
    this.relay = new MachineRelay({ alerts, vaultPath, machine, isHub, now, ...logger });
    this.location = new Location({
      vaultPath,
      paths,
      now,
      isHub,
      exclusive,
      vaultTurnRunning,
      alerts,
      ...logger,
      inBackground,
    });

    // The accounts, the settings and the setup. Google comes before the session manager, which reads its tools
    // while it starts.
    this.google = new GoogleConnection({
      paths,
      startGoogle: config.google,
      startSecrets: options.secrets,
      vaultPath,
      processEnvironment: options.processEnvironment,
      live,
      now,
      ...(options.googleBaseUrl === undefined ? {} : { baseUrl: options.googleBaseUrl }),
    });
    this.engineLogins = new EngineLogins({
      piLogin: options.piLogin ?? null,
      startTerminal: options.startTerminal ?? systemTerminalProcessStarter,
      claudeProgram: () => options.claudeExecutable ?? this.tools.programOf("claude"),
      facts: instanceFacts,
      live,
      alerts,
      redact,
    });
    // The browser login saves its token as a pasted one, and each save of a token comes back to `tokenSaved`.
    this.github = new GitHubConnection({
      paths,
      live,
      runner,
      processEnvironment: options.processEnvironment,
      installInputs: () => this.tools.installInputs(),
      saveToken: (token) => this.settings.saveSecret("githubToken", token),
      ...(options.githubBrowserLogin === undefined ? {} : { browserLogin: options.githubBrowserLogin }),
      ...(options.githubApiBaseUrl === undefined ? {} : { apiBaseUrl: options.githubApiBaseUrl }),
      now,
      redact,
      ...logger,
    });
    this.settings = new EvaSettings({
      live,
      vaultPath,
      engines: options.engines,
      facts: instanceFacts,
      githubTokenSaved: (before) => this.github.tokenSaved(before),
      lifePlacesSaved: () => {
        this.vaultPlaces.notice();
      },
    });
    // The page and the preparer of the Project chats share the one trust store.
    const trustStore = new TrustStore(paths.trust);
    this.trust = new TrustedRepositories({ store: trustStore, paths, live });
    this.checks = new ConnectionChecks({
      vaultPath,
      facts: instanceFacts,
      engines: options.engines,
      runner,
      live,
      redact,
      now,
      googleInputs: () => this.google.inputs(),
      googleRestartNeeded: () => this.google.restartNeeded(),
      refreshGitHubAccount: (token) => this.github.refreshAccount(token),
      ...githubApi,
    });
    this.setup = new Setup({
      startConfig: config,
      startSecrets: options.secrets,
      live,
      facts: instanceFacts,
      runner,
      engineNames,
      newEngines: () => this.tools.newEngines(),
      uvRuns: () => this.tools.uvRuns(),
      remoteAccess: () => this.phoneAccess.current(),
      deviceCount: () => this.deviceLogins.count(),
      checkResults: () => this.checks.results(),
      redact,
      ...githubApi,
    });

    // The model calls, and the texts around a chat.
    this.modelCalls = new ModelCalls({
      engines: options.engines,
      environment: agentEnvironment,
      redact,
      timeoutMs: modelCallTimeoutMs,
    });
    this.chatNames =
      vaultPath === null
        ? null
        : new ChatNamer({
            vaultPath,
            modelCalls: this.modelCalls,
            settings: () => live.config.chatNames,
            ...logger,
          });
    const chatSummaries = new ChatSummarizer({ modelCalls: this.modelCalls, ...logger });
    this.composerMenu = vaultPath === null ? null : new ComposerMenu({ vaultPath, modelCalls: this.modelCalls });
    this.unsentTexts = new UnsentTextStore(paths.unsentTexts, redactor);
    this.assistantRules =
      vaultPath === null
        ? null
        : new AssistantRules({
            vaultPath,
            basePrompt: options.basePrompt,
            now,
            timeZone: config.timeZone ?? "UTC",
          });

    // The chats, with one preparer for each mode. An Assistant chat and a specialist chat both work in the vault (#703).
    const cloneOrigins = new CloneOriginStore(paths.cloneOrigins);
    // One store: the preparer writes the prompts, and the session manager copies and deletes them.
    const chatPrompts = new ChatPromptStore(paths.chatPrompts, options.logger);
    this.sessions = new SessionManager({
      ...(this.chatNames === null ? {} : { chatNaming: this.chatNames }),
      engines: options.engines,
      chatDefaults: (mode) => this.chats.defaults(mode),
      outwardActionLevels: () => live.config.outwardActions,
      store: new SessionStore(paths.sessions, { now, ...logger }),
      stepDetails: new StepDetailsStore(paths.stepDetails),
      chatPrompts,
      ...logger,
      preparers: {
        assistant: new AssistantPreparer({
          vaultPath: vaultPath ?? "",
          vaultSync: this.vault,
          beforeEndSnapshot: (sessionId) => this.location.writeIfDue(sessionId),
          basePrompt: options.basePrompt,
          evaCore,
          prompts: chatPrompts,
          vaultStructureLine: () => this.vaultUpgrades.takePromptLine(),
          vaultPlacesLine: () => this.vaultPlaces.promptLine(),
          runner,
          environment: agentEnvironment,
          now,
          timeZone: config.timeZone ?? "UTC",
          todayTimeZone: config.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
          mcpServers: this.google.mcpServers(),
          // From memory: a save on the Settings page reaches the next new chat with no restart. With no
          // time zone set, the chat says the zone it uses: the computer's, as for today's date.
          formatSettings: () => formatSettingsOf({ ...live.config, timeZone: timeZone() }, vaultPath),
          // From memory, as the format block: a change reaches the next new chat, and a denied call tells the model at once.
          outwardActionLevels: () => live.config.outwardActions,
          projects: () => this.projects.list(),
          // Read at each call: the widgets exist only after the session manager.
          widgetLines: () => this.widgets?.formats.promptLines() ?? [],
          checkWidgetData: (changed) => this.widgets?.formats.check(changed) ?? [],
          ...logger,
        }),
        project: new ProjectPreparer({
          trustStore,
          cloneOrigins,
          trustedOwners: () => this.trust.owners(),
          environment: agentEnvironment,
          readRemote: (folder) => readOriginUrl(folder, runner, ownGitEnvironment),
          snapshots: { runner, environment: ownGitEnvironment },
          // Read at each restore: the project work exists only after the session manager.
          isSyncing: (folder) => this.projectWork.isSyncingFolder(folder),
          vaultPath: () => vaultPath,
          wallRoots: () => this.shellWalls.roots(),
          ...logger,
        }),
        specialist: new SpecialistPreparer({
          vaultSync: this.vault,
          environment: agentEnvironment,
          // A project that is gone keeps its chat's refusal to the engine: its folder no longer exists.
          isSpecialist: (projectId) => {
            const type = this.projects.list().find((project) => project.id === projectId)?.frontMatter.type;
            return type === undefined || !worksInClones(type);
          },
          wallRoots: () => this.shellWalls.roots(),
          vaultPath: () => vaultPath,
          receivedFolder: (projectId) => (vaultPath === null ? null : join(vaultPath, receivedFolder(projectId))),
        }),
      },
      now,
      newId: () => crypto.randomUUID(),
      redactor,
      gatherMs: options.gatherMs ?? 1_000,
      answerTimeouts: () => answerTimeoutsOf(live.config),
      turnTimeoutMs,
      turnCapMs,
    });
    this.projectWork = new ProjectWork({
      sessions: this.sessions,
      engineEnvironment: agentEnvironment,
      summarizer: chatSummaries,
      projects: () => this.projects.list(),
      defaultEngine: config.engines.default,
      runner,
      gitEnvironment: ownGitEnvironment,
      cloneOrigins,
      inBackground,
      modelCalls: this.modelCalls,
      onClonesChanged: () => this.searchIndex.request(),
      toolCacheRoot: toolCacheRoot(paths),
      ...(options.githubRequest === undefined ? {} : { githubRequest: options.githubRequest }),
      ...(options.githubWrite === undefined ? {} : { githubWrite: options.githubWrite }),
      ...logger,
    });
    this.chats = new Chats({
      sessions: this.sessions,
      projectWork: this.projectWork,
      vaultPath,
      defaultEngine: config.engines.default,
      live,
      namer: this.chatNames,
      summarizer: chatSummaries,
      vault: this.vault,
      updateSettings: (patch) => this.settings.update(patch),
    });
    this.explanations = new Explanations({
      sessions: this.sessions,
      modelCalls: this.modelCalls,
      redact,
      ...logger,
    });

    // The projects, the files and the pages.
    this.projects = new Projects({
      vaultPath,
      projectRoots: config.projectRoots,
      timeZone: config.timeZone,
      now,
      githubToken: () => live.secrets.githubToken,
      ...githubApi,
      driveInputs: () => this.google.inputs(),
      setUpRepository: (projectId, url) => this.projectWork.setUpRepository(projectId, url),
      startChat: async (projectId) => (await this.projectWork.createSession({ projectId, source: "web" })).id,
    });
    this.searchIndex = new SearchIndex({
      vaultPath,
      ...(options.searchIndex === undefined ? {} : { sync: options.searchIndex }),
      runner,
      gitEnvironment: ownGitEnvironment,
      alerts,
      ...logger,
      inBackground,
    });
    this.files = new Files({
      vaultPath,
      redact,
      chatOf: (sessionId) => this.sessions.get(sessionId),
      projects: () => this.projects.list(),
      encryption: this.encryption,
      plainOnRemote: (files) => this.vault.plainOnRemote(files),
      checkPlainHistory: () => {
        this.secretNotices.checkPlainHistory();
      },
    });
    this.pages = vaultPath === null ? null : new ChatPages({ vaultPath, now });
    this.savedPages = new PageKeeper({
      vaultPath,
      now,
      sessions: this.sessions,
      projects: () => this.projects.list(),
      favorites: () => this.files.favorites(),
    });
    this.life = new Life({ vaultPath, redact });

    // The Things and the widgets. The calls to Google read the login and the settings at each call, so a change
    // applies at once.
    const googleFeed = { inputs: () => this.google.inputs(), now };
    this.things = new Things({
      vaultPath,
      now,
      timeZone,
      redact,
      ...logger,
      exclusive,
      personChanged: (entry) => {
        this.thingCalendar.changed(entry);
      },
      reported: (report) => {
        this.thingCalendar.reported(report);
      },
    });
    this.thingCalendar = new ThingCalendarKeeper({
      vaultPath,
      things: this.things.person,
      port: new GoogleThingCalendar(googleFeed),
      timeZone,
      now,
      isHub,
      exclusive,
      vaultTurnRunning,
      alerts,
      ...logger,
      inBackground,
    });
    this.widgets =
      vaultPath === null
        ? null
        : new Widgets({
            vaultPath,
            approvals: new WidgetApprovals(paths.widgetApprovals),
            copies: new WidgetCopies({
              folder: paths.widgetsFolder,
              runner,
              environment: ownGitEnvironment,
              ...(options.widgetRemote === undefined ? {} : { remoteOf: options.widgetRemote }),
            }),
            projects: () => this.projects.list(),
            baseWidgets: options.baseWidgets ?? baseWidgets,
            location: () => this.location.newest(),
            calendar: new GoogleCalendar(googleFeed),
            tasks: new GoogleTasks(googleFeed),
            exclusive,
            redact,
            now,
            formats: {
              record: new DataFormatRecord(paths.dataFormats),
              isHub,
              notify: (edited) => {
                alerts.notify("data_format_edited", "warn", dataFormatEditedMessage(edited));
              },
              log: (reason) => options.logger?.log("warn", "Eva could not write the data formats.", { reason }),
              // With sync off, Eva takes no snapshot, so a write during a turn changes no undo.
              vaultBusy: () => config.sync.enabled && vaultTurnRunning(),
            },
            previewGrants: new PreviewGrants(paths.widgetPreviews),
            updates: {
              state: new WidgetUpdates(paths.widgetUpdates),
              // Read at each check, so a new interval applies with no restart.
              ownMinutes: () => live.config.widgets.checkIntervalMinutes,
              report: (key, problem) => alerts.report(key, problem),
              dismiss: (key) => alerts.dismiss(key),
              github: options.githubRequest ?? ghApiRequest(runner, ownGitEnvironment),
              log: (reason) => options.logger?.log("warn", "Eva could not check a widget for updates.", { reason }),
            },
          });

    // The programs of this computer and the updates. The voice reads the inputs of an install while it starts, so
    // the tools come before it. The installs, the downloads and Eva's own update share the one lock.
    this.phoneAccess = new PhoneAccess({ control: options.remoteAccess ?? null, ...logger });
    this.shellWalls = new ShellWalls({
      paths,
      vaultPath,
      projectRoots: config.projectRoots,
      platform,
      hasEngines: options.engines.length > 0,
      ...(options.shellWallGap === undefined ? {} : { shellWallGap: options.shellWallGap }),
      ...(options.bwrapProfileLeft === undefined ? {} : { bwrapProfileLeft: options.bwrapProfileLeft }),
      ...(options.nestedSandbox === undefined ? {} : { nestedSandbox: options.nestedSandbox }),
      alerts,
    });
    this.housekeeping = new Housekeeping({
      now,
      vaultTurnRunning,
      ...(options.removeOldLogs === undefined ? {} : { removeOldLogs: options.removeOldLogs }),
      vaultPath,
      cacheRoot: toolCacheRoot(paths),
      workingFolders: () =>
        this.sessions
          .list()
          .filter((session) => this.sessions.isActive(session.id))
          .map((session) => session.startFolder),
      inBackground,
    });
    const installLock = new InstallLock();
    this.tools = new Tools({
      runner,
      facts: instanceFacts,
      claudeExecutable: options.claudeExecutable ?? null,
      piExecutable: config.engines.pi.executable,
      engineNames,
      ...(options.toolPlaces === undefined ? {} : { toolPlaces: options.toolPlaces }),
      ...(options.toolInstall === undefined ? {} : { toolInstall: options.toolInstall }),
      ...(options.toolLatestSources === undefined ? {} : { latestSources: options.toolLatestSources }),
      now,
      redact,
      lock: installLock,
      workRuns: () => this.workRuns(),
      voiceModelPath: () => this.voice.modelPath(),
      voiceNotesOn: () => this.voice.notesOn(),
    });
    this.voice = new Voice({
      paths,
      startVoice: config.voice,
      live,
      runner,
      gitEnvironment: ownGitEnvironment,
      processEnvironment: options.processEnvironment,
      now,
      redact,
      lock: installLock,
      workRuns: () => this.workRuns(),
      installInputs: () => this.tools.installInputs(),
      missingParts: async () => (await this.tools.versions()).voiceNotes.missing,
      ...(options.voiceProgramPlaces === undefined ? {} : { programPlaces: options.voiceProgramPlaces }),
    });
    this.updates = new Updates({
      channel: options.updateChannel ?? null,
      live,
      requiredVersion: () => this.migrations.neededVersion(),
      // A waiting engine update runs first: the restart would lose it, as it lives in memory.
      // A restart during a tool install leaves the tool half installed (#565).
      isIdle: () => !this.workRuns() && !installLock.taken && this.engineUpdates.phase !== "waiting_for_idle",
      restart: options.restartForUpdate ?? ((): void => undefined),
      now,
      alerts,
      stateFile: paths.updatesState,
      ...githubApi,
      ...logger,
    });
    this.engineUpdates = new EngineUpdates({
      executable: options.claudeExecutable ?? null,
      runner,
      environment: engineToolEnvironment(instanceFacts),
      // A restart would cut `claude update` off, so it waits for Eva's own download. Once the
      // new version is in place, her restart waits for this update instead.
      isIdle: () => !this.workRuns() && !this.updates.downloading(),
      now,
      alerts,
      redact,
      inBackground,
      ...logger,
    });

    // What follows each event of a chat. The listeners run in this order.
    this.sessions.subscribe((event) => {
      if (event.kind === "turn_failed")
        options.logger?.log("warn", "A turn failed.", { sessionId: event.sessionId, reason: event.reason });
      if (event.kind === "turn_failed" || event.kind === "turn_finished") this.engineAlerts.reportLogin(event);
      if (event.kind === "session_deleted") {
        this.unsentTexts.remove(event.sessionId);
        // After the delete of one branch, its forks still name the snapshots of the turns that they took.
        // The deleted turns can also be the last that named the snapshots of a branch that went before.
        for (const id of [event.sessionId, ...(event.snapshotsOf ?? [])]) {
          const keep = refsStillNamed(this.sessions.list(), id);
          inBackground("The delete of the snapshots of a chat", () => this.vault.deleteSnapshots(id, keep));
        }
      }
      if (event.kind !== "turn_finished") return;
      // A turn can make a file for the Start menu to skip, such as `node_modules` in a clone or a secret
      // file in the vault. A sync with no change starts no PowerShell, so each turn can ask.
      this.searchIndex.request();
      this.lastTurn = { ...event.usage, at: event.at, costUsd: event.costUsd };
      // The cache counts go in the log too, so a broken prompt cache shows (lesson 120).
      options.logger?.log("info", "A turn finished.", { sessionId: event.sessionId, ...event.usage });
    });
    // Every machine sends the notifications of its own chats: a satellite's chats run only there.
    const chatNotifications = new ChatNotifications({
      chatOf: (sessionId) => this.sessions.list().find((session) => session.id === sessionId) ?? null,
      onNotification: (notification) => {
        void this.push.send(
          {
            key: notification.key,
            level: "news",
            message: notification.body,
            at: now().toISOString(),
            title: notification.title,
            url: `/#/chat/${encodeURIComponent(notification.sessionId)}`,
          },
          notification.kind,
          holdingChat(notification),
          notification.sessionId,
        );
      },
    });
    const scheduledChats = new ScheduledChats({
      sessions: this.sessions,
      createAssistant: (input) => this.chats.createAssistant(input),
      chatDefaults: (mode) => this.chats.defaults(mode),
      notifications: chatNotifications,
      ...logger,
    });
    this.sessions.subscribe((event) => {
      chatNotifications.handle(event);
      scheduledChats.noteMessage(event);
    });
    this.sessions.onIdle((sessionId, state) => {
      chatNotifications.idle(sessionId, state);
    });

    this.evaWork = new EvaWork({
      vaultPath,
      things: this.things.ofEva,
      chats: scheduledChats,
      now,
      isHub,
      exclusive,
      intervalMinutes: () => live.config.evaWork.intervalMinutes,
      calendarPass: () => this.thingCalendar.pass(),
      alerts,
      ...logger,
    });
  }

  /** Starts the idle sweep, the background tick and the rounds of Eva's work. */
  startBackgroundWork(): void {
    if (this.sweepTimer === null && this.options.config.sync.enabled) {
      this.sweepTimer = setInterval(() => {
        this.inBackground("The idle sweep", () => this.vault.sweep());
      }, this.options.config.sync.sweepSeconds * 1_000);
    }
    this.backgroundTimer ??= setInterval(() => {
      this.inBackground("The vault fetch and the update check", () => this.backgroundTick());
    }, backgroundTickMs);
    const evaWork = this.evaWork;
    if (this.evaWorkTimer === null && evaWork.active) {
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
    // Before the guard too: a slow fetch must not make a reminder or an alert at a start come minutes late.
    this.sessions.wakeReminders();
    this.thingCalendar.alertStarts();
    if (this.backgroundTicking) return;
    this.backgroundTicking = true;
    try {
      // The interval applies at once; sync.enabled waits for a restart, as the sweep and the turn sync do.
      await this.vault.pullIfDue({ ...this.live.config.sync, enabled: this.options.config.sync.enabled });
      this.hub.noticeChange();
      this.housekeeping.runIfDue();
      // Apart from the tick: it waits for the sync queue, which a slow push can hold for minutes.
      this.inBackground("The location write", () => this.location.writeIfDue());
      // On every computer, not only the hub: each one has its own copies and approvals (#693).
      const widgets = this.widgets;
      if (widgets !== null) this.inBackground("The widget update check", () => widgets.checkUpdates());
      this.engineAlerts.noticeDefault();
      // The engine update starts first, so Eva's own update sees it and waits. It runs apart:
      // its download can take minutes, and the next ticks must still fetch the vault.
      this.engineUpdates.tick();
      await this.updates.tick();
      this.updates.notice();
    } finally {
      this.backgroundTicking = false;
    }
  }

  /** "Make this machine the hub", and the status after it. */
  async becomeHub(): Promise<EvaStatus> {
    await this.hub.become();
    return this.status();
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

  /**
   * Reports the migrations that ran at start. Call it after the Telegram bot starts, so that a
   * failure reaches Telegram on the hub.
   */
  reportStartMigrations(result: StartMigrations): void {
    this.migrations.report("machine", result.machine);
    if (result.vault !== null) this.migrations.report("vault", result.vault);
    if (result.vault?.kind === "done") this.templateParts.align();
    this.migrations.noticeAhead();
    this.vaultUpgrades.report();
    this.vaultPlaces.notice();
    // A restart lost the open notices about plain versions: the unread ones open again, unsent (#1110).
    this.secretNotices.reopen();
    this.shellWalls.check();
    this.searchIndex.request();
    this.secretNotices.notice();
    this.secretNotices.encryptAtStart();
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
      this.engineUpdates.phase === "updating" ||
      this.evaWork.isRunningThing() ||
      this.sessions.list().some((session) => this.sessions.isActive(session.id))
    );
  }

  /** Stops the logins that wait for the person, then the three timers. A running turn goes on. */
  stop(): void {
    this.engineLogins.stop();
    this.github.stop();
    if (this.sweepTimer !== null) clearInterval(this.sweepTimer);
    if (this.backgroundTimer !== null) clearInterval(this.backgroundTimer);
    this.sweepTimer = null;
    this.backgroundTimer = null;
    if (this.evaWorkTimer !== null) clearInterval(this.evaWorkTimer);
    this.evaWorkTimer = null;
  }

  /** Removes secrets from a text that leaves the core, such as an error message (lesson 95). */
  redact(text: string): string {
    return this.redactor.redact(text);
  }

  /** The state of this Eva now, for every front end. */
  status(): EvaStatus {
    const { vaultPath, sync, port } = this.options.config;
    const sessions = this.sessions.list();
    const progress = this.setup.progress();
    return {
      version: evaVersion,
      vaultPath,
      role: this.hub.role(),
      machine: this.hub.machine,
      hub: vaultPath === null ? this.hub.machine : (readHubClaim(vaultPath)?.machine ?? null),
      vaultSync: this.vault.currentState,
      vaultAutoSync: sync.enabled,
      sessionCount: sessions.length,
      busySessionIds: sessions.filter((session) => this.sessions.isBusy(session.id)).map((session) => session.id),
      lastTurn: this.lastTurn,
      update: this.updates.status(),
      remoteAccess: this.phoneAccess.current(),
      localUrl: `http://127.0.0.1:${String(port)}`,
      problems: this.alerts.openProblems(),
      problemDetails: this.alerts.problemDetails(),
      setupMissing: missingSteps(progress),
      chatBlocker: this.setup.chatBlocker(progress),
      voiceNotes: this.voice.notesOn(),
      format: this.settings.displayFormat(),
      lifePlaces: vaultPath === null ? defaultLifePlaces : readLifePlaces(vaultPath),
    };
  }
}

/** The time that a permission and a question wait for the person, from the minutes of the settings. */
function answerTimeoutsOf(config: EvaConfig): AnswerTimeouts {
  const ms = (minutes: number | null): number | null => (minutes === null ? null : minutes * 60_000);
  return {
    permissionMs: ms(config.answerTimeouts.permissionMinutes),
    questionMs: ms(config.answerTimeouts.questionMinutes),
  };
}
