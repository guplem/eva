import { describe, expect, test } from "bun:test";
import { googleMcpServer, workspaceMcpVersion } from "../../../../src/core/google/google-mcp.ts";
import { defaultConfig } from "../../../../src/core/settings/home.ts";

const secrets = { googleOauthClientId: "client-id", googleOauthClientSecret: "client-secret" };
const inputs = {
  config: { ...defaultConfig.google, email: "person@example.com" },
  secrets,
  credentialsFolder: "/eva-home/engines/google",
  vaultPath: "/vault",
  environment: { PATH: "/bin" },
};

describe("googleMcpServer", () => {
  test("runs the pinned workspace-mcp read-only, for the configured account (lesson 117)", () => {
    expect(googleMcpServer(inputs)).toEqual({
      command: "uvx",
      args: [
        `workspace-mcp==${workspaceMcpVersion}`,
        "--single-user",
        "--permissions",
        "calendar:readonly",
        "drive:readonly",
        "contacts:readonly",
        "tasks:readonly",
      ],
      environment: {
        PATH: "/bin",
        GOOGLE_OAUTH_CLIENT_ID: "client-id",
        GOOGLE_OAUTH_CLIENT_SECRET: "client-secret",
        USER_GOOGLE_EMAIL: "person@example.com",
        WORKSPACE_MCP_CREDENTIALS_DIR: "/eva-home/engines/google",
        ALLOWED_FILE_DIRS: "/vault",
      },
    });
    expect(workspaceMcpVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test("lets the server read local files only in the vault, never in the instance home (#1340)", () => {
    expect(googleMcpServer(inputs)?.environment["ALLOWED_FILE_DIRS"]).toBe("/vault");
    // Without a vault, the server keeps its own default: only its attachment folder.
    expect(googleMcpServer({ ...inputs, vaultPath: null })?.environment).not.toHaveProperty("ALLOWED_FILE_DIRS");
  });

  test("a base environment cannot widen the folders that the server reads", () => {
    const server = googleMcpServer({
      ...inputs,
      vaultPath: null,
      environment: { PATH: "/bin", ALLOWED_FILE_DIRS: "/" },
    });
    expect(server?.environment).not.toHaveProperty("ALLOWED_FILE_DIRS");
  });

  test("gives each service that is on its own level", () => {
    const server = googleMcpServer({
      ...inputs,
      config: {
        ...inputs.config,
        access: { ...inputs.config.access, contacts: "full", gmail: "drafts" },
        services: ["contacts", "gmail"],
      },
    });
    expect(server?.args).toEqual([
      `workspace-mcp==${workspaceMcpVersion}`,
      "--single-user",
      "--permissions",
      "contacts:full",
      "gmail:drafts",
    ]);
  });

  test("names each service once: workspace-mcp stops at a repeated one", () => {
    const server = googleMcpServer({ ...inputs, config: { ...inputs.config, services: ["calendar", "calendar"] } });
    expect(server?.args).toEqual([
      `workspace-mcp==${workspaceMcpVersion}`,
      "--single-user",
      "--permissions",
      "calendar:readonly",
    ]);
  });

  test("Google stays off without an account, a service, or an OAuth client", () => {
    expect(googleMcpServer({ ...inputs, config: { ...inputs.config, email: null } })).toBeNull();
    expect(googleMcpServer({ ...inputs, config: { ...inputs.config, services: [] } })).toBeNull();
    expect(googleMcpServer({ ...inputs, secrets: { googleOauthClientId: "client-id" } })).toBeNull();
  });
});
