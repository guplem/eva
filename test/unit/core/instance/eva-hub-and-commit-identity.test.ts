import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { claimHub, hubFilePath } from "../../../../src/core/instance/hub.ts";
import { loadGitHubAccount, saveGitHubAccount } from "../../../../src/core/instance/commit-identity.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import { gitEnvironment } from "../../../support/git-sandbox.ts";
import { sandbox, vault, home, eva, engine, useEvaWithExampleProject } from "../../../support/eva-example-project.ts";

useEvaWithExampleProject();

describe("the hub", () => {
  test("this machine is the hub until another machine claims it, and takes it back with becomeHub", async () => {
    const changes: string[] = [];
    eva.hub.onChange((role) => changes.push(role));
    expect(eva.status()).toMatchObject({ role: "hub", hub: null });
    claimHub(vault, "another-machine", new Date());
    await eva.backgroundTick();
    expect(eva.status()).toMatchObject({ role: "satellite", hub: "another-machine" });
    const status = await eva.becomeHub();
    expect(status.role).toBe("hub");
    expect(status.hub).toBe(status.machine);
    expect(changes).toEqual(["satellite", "hub"]);
    expect(sandbox.git(sandbox.remote, "show", "main:.eva/hub.json")).toContain(status.machine);
    await eva.becomeHub();
    expect(changes).toEqual(["satellite", "hub"]);
  });

  test("a broken claim file keeps the role that this machine had", async () => {
    const changes: string[] = [];
    eva.hub.onChange((role) => changes.push(role));
    mkdirSync(join(vault, ".eva"), { recursive: true });
    writeFileSync(hubFilePath(vault), "{ not json");
    await eva.backgroundTick();
    expect(eva.hub.role()).toBe("hub");
    claimHub(vault, "another-machine", new Date());
    await eva.backgroundTick();
    writeFileSync(hubFilePath(vault), "{ not json");
    await eva.backgroundTick();
    expect(eva.hub.role()).toBe("satellite");
    expect(changes).toEqual(["satellite"]);
  });

  test("an unsubscribed listener hears nothing", async () => {
    const changes: string[] = [];
    const unsubscribe = eva.hub.onChange((role) => changes.push(role));
    unsubscribe();
    claimHub(vault, "another-machine", new Date());
    await eva.backgroundTick();
    expect(changes).toEqual([]);
  });
});

describe("the commit identity of an Eva", () => {
  const account = { id: 1234, login: "example-user", name: "Example User" };
  const email = "1234+example-user@users.noreply.github.com";
  let github: ReturnType<typeof Bun.serve> | null = null;
  afterEach(async () => {
    await github?.stop(true);
    github = null;
  });
  /** A fake GitHub API that answers `GET /user` for one token. */
  const fakeAccountApi = (): string => {
    github = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) =>
        request.headers.get("authorization") === "Bearer a-page-token"
          ? Response.json(account)
          : Response.json({ message: "Bad credentials" }, { status: 401 }),
    });
    return `http://127.0.0.1:${String(github.port)}`;
  };
  const instanceWith = (secrets: Record<string, string>, githubApiBaseUrl?: string): Eva =>
    new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, timeZone: "UTC" },
      secrets,
      engines: [engine],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      ...(githubApiBaseUrl === undefined ? {} : { githubApiBaseUrl }),
    });
  const agentGitConfig = (): string => readFileSync(join(home, "engines", "git", "gitconfig"), "utf8");

  test("a token from before Eva kept the account shows as a login whose account is not read yet", () => {
    const instance = instanceWith({ githubToken: "an-old-token" });
    try {
      expect(instance.trust.overview()).toMatchObject({ githubAccount: null, githubLoggedIn: true });
    } finally {
      instance.stop();
    }
  });

  test("a start signs the agents' commits with the saved account", () => {
    saveGitHubAccount(homePaths(home), account);
    const instance = instanceWith({});
    try {
      expect(agentGitConfig()).toContain('name = "Example User"');
      expect(agentGitConfig()).toContain(`email = "${email}"`);
    } finally {
      instance.stop();
    }
  });

  test("the name and email that the person sets win over the account", () => {
    saveGitHubAccount(homePaths(home), account);
    const instance = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, timeZone: "UTC", git: { name: "Another Name", email: "another@example.com" } },
      secrets: {},
      engines: [engine],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
    });
    try {
      expect(agentGitConfig()).toContain('name = "Another Name"');
      expect(agentGitConfig()).toContain('email = "another@example.com"');
    } finally {
      instance.stop();
    }
  });

  test("a token saved on the page reads its account, and a removed token removes it", async () => {
    const instance = instanceWith({}, fakeAccountApi());
    try {
      await instance.settings.saveSecret("githubToken", "a-page-token");
      expect(loadGitHubAccount(homePaths(home))).toEqual(account);
      await instance.settings.saveSecret("githubToken", null);
      expect(loadGitHubAccount(homePaths(home))).toBeNull();
    } finally {
      instance.stop();
    }
  });

  test("a vault made on the page right after a token save carries the new account's name", async () => {
    const instance = instanceWith({}, fakeAccountApi());
    try {
      await instance.settings.saveSecret("githubToken", "a-page-token");
      mkdirSync(join(home, "notes"));
      writeFileSync(homePaths(home).config, JSON.stringify({ vaultPath: join(home, "notes") }));
      await instance.setup.createVault({
        name: "Sam",
        language: "English",
        notesLanguage: "Spanish",
        topics: [],
        password: "a long vault password",
        repository: "",
      });
      expect(sandbox.git(join(home, "notes"), "log", "-1", "--format=%an <%ae>")).toBe(`Example User <${email}>`);
    } finally {
      instance.stop();
    }
  });

  test("the GitHub check of an older install fills a missing account", async () => {
    const instance = instanceWith({ githubToken: "a-page-token" }, fakeAccountApi());
    try {
      // An older install has no gh login for the agents, so the Test fails, but the token is good.
      expect((await instance.checks.run("github")).detail).toContain("your agents cannot push their work yet");
      expect(loadGitHubAccount(homePaths(home))).toEqual(account);
    } finally {
      instance.stop();
    }
  });
});
