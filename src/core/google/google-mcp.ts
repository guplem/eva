/**
 * The Google tools of Assistant mode: the `workspace-mcp` server for
 * Calendar, Drive, Contacts and Tasks, run with `uvx` and pinned to an exact version
 * (lesson 117). Google stays off until the person sets an account and an OAuth client.
 */
import type { McpServerSpec } from "../../shared/engine-port.ts";
import type { EvaConfig, EvaSecrets } from "../settings/home.ts";

/** Change it on purpose only, after a check of the new tool names (the approval rule reads them). */
export const workspaceMcpVersion = "2.1.0";

export interface GoogleMcpInputs {
  readonly config: EvaConfig["google"];
  readonly secrets: EvaSecrets;
  /** Where the server keeps the person's Google login, in the instance home. */
  readonly credentialsFolder: string;
  /** The one folder, besides its own attachment folder, where the server may read a file to upload. */
  readonly vaultPath: string | null;
  /** The allowlisted base environment (lesson 96). */
  readonly environment: Readonly<Record<string, string>>;
}

export function googleMcpServer(inputs: GoogleMcpInputs): McpServerSpec | null {
  const { config, secrets } = inputs;
  if (
    config.email === null ||
    config.services.length === 0 ||
    secrets.googleOauthClientId === undefined ||
    secrets.googleOauthClientSecret === undefined
  ) {
    return null;
  }
  return {
    command: "uvx",
    args: [
      `workspace-mcp==${workspaceMcpVersion}`,
      "--single-user",
      // The levels also pick the services, so this flag replaces `--tools` and `--read-only`.
      "--permissions",
      ...[...new Set(config.services)].map((service) => `${service}:${config.access[service]}`),
    ],
    environment: {
      ...withoutKey(inputs.environment, fileFoldersVariable),
      GOOGLE_OAUTH_CLIENT_ID: secrets.googleOauthClientId,
      GOOGLE_OAUTH_CLIENT_SECRET: secrets.googleOauthClientSecret,
      USER_GOOGLE_EMAIL: config.email,
      WORKSPACE_MCP_CREDENTIALS_DIR: inputs.credentialsFolder,
      // Without it, an upload of a vault file fails (#1340). Only the vault: the login files in the
      // instance home stay out of reach, so an injected prompt cannot upload them. The server itself
      // refuses `.env` files and other key files, also inside the vault.
      ...(inputs.vaultPath === null ? {} : { [fileFoldersVariable]: inputs.vaultPath }),
    },
  };
}

/** The `workspace-mcp` variable that lists the folders where it may read local files. */
const fileFoldersVariable = "ALLOWED_FILE_DIRS";

function withoutKey(environment: Readonly<Record<string, string>>, key: string): Record<string, string> {
  return Object.fromEntries(Object.entries(environment).filter(([name]) => name.toUpperCase() !== key));
}
