/** The questions of `eva setup`, the variables that answer them in a script, and what setup needs from its caller. */
import type { HomePaths } from "../../core/settings/home.ts";
import type { FinishPlace } from "./setup-start.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";

export type SetupQuestion =
  | "timeZone"
  | "githubToken"
  | "vaultRepository"
  | "vault"
  | "createVault"
  | "createVaultPlaces"
  | "name"
  | "language"
  | "notesLanguage"
  | "topics"
  | "vaultPassword"
  | "vaultPasswordAgain"
  | "githubRepository"
  | "engine"
  | "installEngines"
  | "startService"
  | "tailscaleAccount"
  | "port"
  | "trustedOwners"
  | "claudeToken"
  | "telegramToken"
  | "telegramChatId"
  | "googleEmail"
  | "googleClientId"
  | "googleClientSecret"
  | "voiceModel";

/** The questions whose answer the terminal never shows. */
export const hiddenSetupQuestions: ReadonlySet<SetupQuestion> = new Set(["vaultPassword", "vaultPasswordAgain"]);
/** The environment variable that answers each question in `eva setup --non-interactive`. */
export const setupEnvironmentNames: Readonly<Record<SetupQuestion, string>> = {
  timeZone: "EVA_TIME_ZONE",
  githubToken: "EVA_GITHUB_TOKEN",
  vaultRepository: "EVA_VAULT_REPOSITORY",
  vault: "EVA_VAULT_PATH",
  createVault: "EVA_CREATE_VAULT",
  createVaultPlaces: "EVA_CREATE_VAULT_PLACES",
  name: "EVA_PERSON_NAME",
  language: "EVA_LANGUAGE",
  notesLanguage: "EVA_NOTES_LANGUAGE",
  topics: "EVA_TOPICS",
  vaultPassword: "EVA_VAULT_PASSWORD",
  // A script asks nothing twice, so it needs only `EVA_VAULT_PASSWORD`.
  vaultPasswordAgain: "EVA_VAULT_PASSWORD_AGAIN",
  githubRepository: "EVA_GITHUB_REPOSITORY",
  engine: "EVA_ENGINE",
  installEngines: "EVA_INSTALL_ENGINES",
  startService: "EVA_START_SERVICE",
  tailscaleAccount: "EVA_TAILSCALE_ACCOUNT",
  port: "EVA_PORT",
  trustedOwners: "EVA_TRUSTED_OWNERS",
  claudeToken: "EVA_CLAUDE_TOKEN",
  telegramToken: "EVA_TELEGRAM_BOT_TOKEN",
  telegramChatId: "EVA_TELEGRAM_CHAT_ID",
  googleEmail: "EVA_GOOGLE_EMAIL",
  googleClientId: "EVA_GOOGLE_CLIENT_ID",
  googleClientSecret: "EVA_GOOGLE_CLIENT_SECRET",
  voiceModel: "EVA_VOICE_MODEL",
};

export interface SetupOptions {
  readonly paths: HomePaths;
  readonly ask: (key: SetupQuestion, question: string) => Promise<string>;
  readonly write: (line: string) => void;
  readonly newToken: () => string;
  /** False: a bad answer stops setup instead of asking again. */
  readonly interactive: boolean;
  readonly runner: ProcessRunner;
  readonly environment: Readonly<Record<string, string>>;
  readonly platform: NodeJS.Platform;
  /** The GitHub browser login, which shows its code through `show`; null when Eva has no OAuth App yet. */
  readonly githubLogin: ((show: (code: string, link: string) => void) => Promise<string>) | null;
  /** The OS user's home folder, where the engine installers put their programs. */
  readonly userHome: string;
  /** The environment of an engine installer: the child environment plus the person's proxy settings. */
  readonly installEnvironment: Readonly<Record<string, string>>;
  readonly arch: string;
  /** The GitHub API, which lists and creates repositories; a test points it at a fake server. */
  readonly githubApiBaseUrl?: string;
  /** The pi release downloads; a test points it at a fake server. */
  readonly piReleasesBaseUrl?: string;
  /** GitHub's API answer for the latest gh release; a test points it at a fake server. */
  readonly ghReleaseUrl?: string;
  /**
   * Runs once the engines, the port and the local token are in place, before the other questions.
   * Returns where the person finishes the setup: "page" asks nothing more here.
   */
  readonly afterEssentials?: () => Promise<FinishPlace>;
}

export function splitList(text: string): string[] {
  return text
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}
