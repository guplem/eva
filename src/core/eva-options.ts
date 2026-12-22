import type { EngineName, EnginePort } from "../shared/engine-port.ts";
import type { EnvironmentMap } from "../shared/environment.ts";
import type { Logger } from "../shared/logger.ts";
import type { PiLogins } from "../shared/pi-login.ts";
import type { ProcessRunner } from "../shared/process-runner.ts";
import type { TerminalProcessStarter } from "../shared/terminal-process.ts";
import type { PushSender } from "./alerts/web-push.ts";
import type { VoiceInstallInputs, VoiceProgramPlaces } from "./engine-install/voice-install.ts";
import type { VaultSearchIndex } from "./files/windows-search.ts";
import type { GithubRequest } from "./projects/repository-facts.ts";
import type { GithubWrite } from "./projects/repository-fixes.ts";
import type { RemoteAccessControl } from "./remote-access/remote-access.ts";
import type { EvaConfig, EvaSecrets, HomePaths } from "./settings/home.ts";
import type { ShellWallGap } from "./shell-wall.ts";
import type { LatestVersionSources } from "./tool-latest.ts";
import type { ToolPlaces } from "./tool-versions.ts";
import type { UpdateChannel } from "./updates/updater.ts";
import type { DeviceLogin } from "./vault/github-browser-login.ts";
import type { BaseWidget } from "./widgets/base-widgets.ts";
import type { WidgetAddress } from "./widgets/widget-address.ts";

/** What one Eva gets from `src/main.ts`: her folders, her settings, and the seams that a test replaces. */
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
