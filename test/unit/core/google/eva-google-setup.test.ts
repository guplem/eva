import { describe, expect, test } from "bun:test";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { loadSettings } from "../../../../src/core/settings/settings.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import type { ProcessRunner } from "../../../../src/shared/process-runner.ts";
import { fakeGoogle } from "../../../support/fake-google.ts";
import { googleScopes } from "../../../../src/core/google/google-scopes.ts";
import { googleCredentialsFolder, readGoogleCredential } from "../../../../src/core/google/google-login.ts";
import { gitEnvironment } from "../../../support/git-sandbox.ts";
import { vault, home, eva, engine, useEvaWithExampleProject } from "../../../support/eva-example-project.ts";

useEvaWithExampleProject();

describe("the Google setup", () => {
  // The Google check runs `uvx --version`; CI has no uv.
  const uvRunner: ProcessRunner = {
    run: (command, options) =>
      command[0] === "uvx"
        ? Promise.resolve({ exitCode: 0, stdout: "uv 0.9.0\n", stderr: "" })
        : systemProcessRunner.run(command, options),
  };

  test("a pasted login sets the account, and the Test reads each service", async () => {
    const google = fakeGoogle();
    google.grantedScope = googleScopes(defaultConfig.google).join(" ");
    const withGoogle = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {
        googleOauthClientId: "123456789012-clientid.apps.googleusercontent.com",
        googleOauthClientSecret: "GOCSPX-client-secret-value",
      },
      engines: [engine],
      runner: uvRunner,
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      googleBaseUrl: google.url,
    });
    try {
      const { url } = withGoogle.google.startLogin();
      const state = new URL(url).searchParams.get("state") ?? "";
      expect(await withGoogle.google.finishLogin(`http://127.0.0.1/eva-google-login?state=${state}&code=c`)).toEqual({
        email: "person@example.com",
        restartNeeded: true,
      });
      expect(loadSettings(homePaths(home)).config.google.email).toBe("person@example.com");
      expect(await withGoogle.checks.run("google")).toEqual({
        ok: true,
        detail:
          "Eva can read Calendar, Drive, Contacts and Tasks of person@example.com. Press Restart Eva so that chats use these Google settings.",
      });
    } finally {
      withGoogle.stop();
      google.stop();
    }
  });

  test("a login with the settings of the start needs no restart; a change of access does", async () => {
    const google = fakeGoogle();
    google.grantedScope = googleScopes(defaultConfig.google).join(" ");
    const started = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, google: { ...defaultConfig.google, email: "person@example.com" } },
      secrets: {
        googleOauthClientId: "123456789012-clientid.apps.googleusercontent.com",
        googleOauthClientSecret: "GOCSPX-client-secret-value",
      },
      engines: [engine],
      runner: uvRunner,
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      googleBaseUrl: google.url,
    });
    try {
      started.google.startLogin();
      expect(await started.google.finishLogin("the-code")).toEqual({
        email: "person@example.com",
        restartNeeded: false,
      });
      started.settings.update({ google: { access: { calendar: "full" } } });
      google.grantedScope = googleScopes({
        ...defaultConfig.google,
        access: { ...defaultConfig.google.access, calendar: "full" },
      }).join(" ");
      started.google.startLogin();
      expect(await started.google.finishLogin("the-code")).toEqual({
        email: "person@example.com",
        restartNeeded: true,
      });
    } finally {
      started.stop();
      google.stop();
    }
  });

  test("a log out deletes the saved login and clears the account", async () => {
    const google = fakeGoogle();
    google.grantedScope = googleScopes(defaultConfig.google).join(" ");
    const withGoogle = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, google: { ...defaultConfig.google, email: "person@example.com" } },
      secrets: {
        googleOauthClientId: "123456789012-clientid.apps.googleusercontent.com",
        googleOauthClientSecret: "GOCSPX-client-secret-value",
      },
      engines: [engine],
      runner: uvRunner,
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      googleBaseUrl: google.url,
    });
    try {
      withGoogle.google.startLogin();
      await withGoogle.google.finishLogin("the-code");
      const folder = googleCredentialsFolder(homePaths(home));
      expect(readGoogleCredential(folder, "person@example.com")).not.toBeNull();
      // Chats got the account at start, so they keep it until a restart.
      expect(await withGoogle.google.logOut()).toEqual({ restartNeeded: true });
      expect(readGoogleCredential(folder, "person@example.com")).toBeNull();
      expect(loadSettings(homePaths(home)).config.google.email).toBeNull();
      // A second log out finds nothing to delete, and still works.
      expect(await withGoogle.google.logOut()).toEqual({ restartNeeded: true });
    } finally {
      withGoogle.stop();
      google.stop();
    }
  });

  test("the login waits for an OAuth client", () => {
    expect(() => eva.google.startLogin()).toThrow("step 3");
  });
});
