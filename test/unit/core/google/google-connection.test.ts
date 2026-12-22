import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GoogleConnection } from "../../../../src/core/google/google-connection.ts";
import { googleCredentialsFolder } from "../../../../src/core/google/google-login.ts";
import { defaultConfig, homePaths, type EvaConfig, type EvaSecrets } from "../../../../src/core/settings/home.ts";
import { LiveSettings } from "../../../../src/core/settings/live-settings.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";

const client: EvaSecrets = {
  googleOauthClientId: "123456789012-abc123.apps.googleusercontent.com",
  googleOauthClientSecret: "example-client-secret",
};

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-google-connection-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function make(secrets: EvaSecrets, email: string | null): { google: GoogleConnection; live: LiveSettings } {
  const paths = homePaths(home);
  const config: EvaConfig = { ...defaultConfig, google: { ...defaultConfig.google, email } };
  const live = new LiveSettings({
    paths,
    config,
    secrets,
    redactor: new Redactor(),
    readVaultRemote: () => Promise.resolve(null),
    engines: [],
  });
  const google = new GoogleConnection({
    paths,
    startGoogle: config.google,
    startSecrets: secrets,
    vaultPath: null,
    processEnvironment: { PATH: "/bin", GITHUB_TOKEN: "example-github-token" },
    live,
    now: () => new Date("2026-10-14T10:30:00Z"),
    baseUrl: "http://127.0.0.1:9",
  });
  return { google, live };
}

/** The code and the message of an `EvaError`. */
function failure(thrown: unknown): { code: string; message: string } | null {
  return isEvaError(thrown) ? { code: thrown.code, message: thrown.message } : null;
}

describe("GoogleConnection", () => {
  test("a login with no OAuth client names the step that saves it", async () => {
    const { google } = make({}, null);
    const message = "Save the OAuth client id and secret first (step 3).";
    let thrown: unknown = null;
    try {
      google.startLogin();
    } catch (error) {
      thrown = error;
    }
    expect(failure(thrown)).toEqual({ code: "google_failed", message });
    expect(failure(await google.finishLogin("code").catch((error: unknown) => error))).toEqual({
      code: "google_failed",
      message,
    });
  });

  test("a client id that Google would refuse stops the login in Eva", () => {
    const { google } = make({ ...client, googleOauthClientId: "no-client-id" }, null);
    expect(() => google.startLogin()).toThrow("This is not a Google client id.");
  });

  test("the tools of the chats keep the account of the start, and the inputs follow the settings", () => {
    const { google, live } = make(client, "person@example.com");
    expect(google.restartNeeded()).toBe(false);
    live.update({ google: { email: "other@example.com" } });
    expect(google.mcpServers()["google"]?.environment["USER_GOOGLE_EMAIL"]).toBe("person@example.com");
    expect(google.mcpServers()["google"]?.environment["GITHUB_TOKEN"]).toBeUndefined();
    expect(google.inputs()).toEqual({
      config: { ...defaultConfig.google, email: "other@example.com" },
      client: { clientId: client.googleOauthClientId ?? "", clientSecret: client.googleOauthClientSecret ?? "" },
      credentialsFolder: googleCredentialsFolder(homePaths(home)),
      baseUrl: "http://127.0.0.1:9",
    });
    expect(google.restartNeeded()).toBe(true);
  });

  test("a logout with no account changes nothing, and the chats have no Google tools", async () => {
    const { google } = make(client, null);
    expect(await google.logOut()).toEqual({ restartNeeded: false });
    expect(google.mcpServers()).toEqual({});
  });
});
