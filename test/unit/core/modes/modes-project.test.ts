import { beforeEach, describe, expect, test } from "bun:test";
import type { ApprovalAnswer } from "../../../../src/shared/engine-port.ts";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cloneNotesFile, evaFileMarker, ProjectPreparer } from "../../../../src/core/modes/project-mode.ts";
import { CloneOriginStore, TrustStore } from "../../../../src/core/projects/clones.ts";
import type { PrepareAnswer } from "../../../../src/core/sessions/session-manager.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { gitEnvironment, gitHookTimeoutMs } from "../../../support/git-sandbox.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { session, finishedTurn, noWall, sandbox, vault, useModesVault } from "./modes-support.ts";

useModesVault();

/** An answer to the trust question that records each question it gets. */
function recording(answer: PrepareAnswer): {
  questions: string[];
  ask: (q: string, d: string) => Promise<PrepareAnswer>;
} {
  const questions: string[] = [];
  return {
    questions,
    ask: (question: string, detail: string): Promise<PrepareAnswer> => {
      questions.push(`${question}: ${detail}`);
      return Promise.resolve(answer);
    },
  };
}

describe("Project mode", () => {
  const originalUrl = "https://github.com/owner/example-app.git";
  // The repository folder inside the clone folder, as Eva makes them: `clone-0/example-app/`.
  let clone: string;
  let cloneFolder: string;
  let origins: CloneOriginStore;

  beforeEach(() => {
    clone = sandbox.clone(join("clone-0", "example-app"));
    cloneFolder = dirname(clone);
    sandbox.git(clone, "remote", "set-url", "origin", originalUrl);
    origins = new CloneOriginStore(join(sandbox.root, "clone-origins.json"));
    // Most tests use a clone that Eva made: its origin is on record.
    origins.recordClone(clone, originalUrl);
  }, gitHookTimeoutMs);

  const deny = { ask: (): Promise<ApprovalAnswer> => Promise.resolve("deny") };
  const allow = { ask: (): Promise<ApprovalAnswer> => Promise.resolve("allow") };

  function project(trustedOwners: string[], store = new TrustStore(join(sandbox.root, "trust.json"))): ProjectPreparer {
    return new ProjectPreparer({
      wallRoots: noWall,
      trustStore: store,
      cloneOrigins: origins,
      trustedOwners: () => trustedOwners,
      environment: { PATH: "/bin" },
      readRemote: (folder) => Promise.resolve(sandbox.git(folder, "remote", "get-url", "origin")),
    });
  }

  test("a chat in a clone gets a copy of each mentioned vault file, and no vault path (#706)", () => {
    writeFileSync(join(vault, "Plan.md"), "The plan.");
    const preparer = new ProjectPreparer({
      wallRoots: noWall,
      trustStore: new TrustStore(join(sandbox.root, "trust.json")),
      cloneOrigins: origins,
      trustedOwners: () => [],
      environment: {},
      readRemote: () => Promise.resolve(null),
      vaultPath: () => vault,
    });
    const chat = session({ mode: "project", startFolder: cloneFolder, clone: "clone-0" });
    const text = preparer.engineMessage(chat, "Read @file:Plan.md");
    expect(text).toMatch(
      /^Read @file:Plan-[0-9a-f]{12}\.md\n\n\[@file:Plan-[0-9a-f]{12}\.md is the file \.mentions\/Plan-[0-9a-f]{12}\.md\]$/,
    );
    expect(readdirSync(join(cloneFolder, ".mentions"))).toHaveLength(1);
    // A chat with no clone, such as a specialist chat of #703, keeps its text.
    expect(
      preparer.engineMessage(session({ mode: "project", startFolder: vault, clone: null }), "Read @file:Plan.md"),
    ).toBe("Read @file:Plan.md");
  });

  test("the file wall closes the vault and each extra project root, read at each turn (#711)", async () => {
    let closed = [vault];
    let readOnly: string[] = [];
    const preparer = new ProjectPreparer({
      trustStore: new TrustStore(join(sandbox.root, "trust.json")),
      cloneOrigins: origins,
      trustedOwners: () => ["owner"],
      environment: {},
      readRemote: () => Promise.resolve(null),
      wallRoots: () => ({ closed, readable: [], readOnly, socketFilter: true }),
    });
    const chat = session({ mode: "project", startFolder: cloneFolder, clone: "clone-0" });
    expect((await preparer.prepare(chat, deny)).fileWall).toEqual({
      area: cloneFolder,
      // The other clones stay closed, though the project folder opens for reads (#774).
      closed: [vault, sandbox.root],
      readable: [],
      readOnly: [dirname(sandbox.root)],
      socketFilter: true,
    });
    closed = [vault, "/srv/projects"];
    expect((await preparer.prepare(chat, deny)).fileWall?.closed).toEqual([vault, "/srv/projects", sandbox.root]);
    // A read-only folder of the roots, such as the files sent to a chat (#768), stays read-only.
    readOnly = ["/srv/received"];
    expect((await preparer.prepare(chat, deny)).fileWall?.readOnly).toEqual(["/srv/received", dirname(sandbox.root)]);
  });

  test("a chat in a clone learns where the project's notes are, from a file that Eva owns in `repos/` (#774)", async () => {
    const hint = join(sandbox.root, "AGENTS.md");
    const chat = session({ mode: "project", startFolder: cloneFolder, clone: "clone-0" });
    await project(["owner"]).prepare(chat, deny);
    expect(readFileSync(hint, "utf8")).toBe(cloneNotesFile);
    expect(cloneNotesFile.split("\n")[0]).toBe(evaFileMarker);
    expect(cloneNotesFile).toContain("../../");
    // Eva's own file, changed, gets her text again before the next turn.
    writeFileSync(hint, `${evaFileMarker}\nAn old line.\n`);
    await project(["owner"]).prepare(chat, deny);
    expect(readFileSync(hint, "utf8")).toBe(cloneNotesFile);
    // A chat with no clone gets no such file.
    const folder = join(vault, "Projects", "2025-03-02-1015-notes");
    mkdirSync(folder, { recursive: true });
    await project(["owner"]).prepare(session({ mode: "project", startFolder: folder, clone: null }), deny);
    expect(readdirSync(folder)).toEqual([]);
  });

  test("Eva keeps a `repos/AGENTS.md` that the person wrote, and logs that she left it (#774)", async () => {
    const hint = join(sandbox.root, "AGENTS.md");
    writeFileSync(hint, "The person's own rules for every clone.\n");
    const logs: string[] = [];
    const preparer = new ProjectPreparer({
      wallRoots: noWall,
      trustStore: new TrustStore(join(sandbox.root, "trust.json")),
      cloneOrigins: origins,
      trustedOwners: () => ["owner"],
      environment: {},
      readRemote: () => Promise.resolve(null),
      logger: { log: (level, message) => logs.push(`${level}: ${message}`) },
    });
    const chat = session({ mode: "project", startFolder: cloneFolder, clone: "clone-0" });
    await preparer.prepare(chat, deny);
    expect(readFileSync(hint, "utf8")).toBe("The person's own rules for every clone.\n");
    expect(logs).toHaveLength(1);
    expect(logs[0]).toStartWith("warn: ");
    // The same file logs once, not at each turn. A new text of it logs again.
    await preparer.prepare(chat, deny);
    expect(logs).toHaveLength(1);
    writeFileSync(hint, "New rules of the person.\n");
    await preparer.prepare(chat, deny);
    expect(logs).toHaveLength(2);
    // A file that exists but cannot be read is left as it is, with a log, and the turn runs on.
    rmSync(hint);
    mkdirSync(hint);
    await preparer.prepare(chat, deny);
    expect(logs).toHaveLength(3);
    expect(readdirSync(hint)).toEqual([]);
  });

  test("Eva rewrites her own `repos/AGENTS.md` when its text is old (#774)", async () => {
    const hint = join(sandbox.root, "AGENTS.md");
    writeFileSync(hint, `${evaFileMarker}\nThe notes are somewhere else.\n`);
    await project(["owner"]).prepare(session({ mode: "project", startFolder: cloneFolder, clone: "clone-0" }), deny);
    expect(readFileSync(hint, "utf8")).toBe(cloneNotesFile);
  });

  test("no Eva prompt, no plugins, the clone as start folder", async () => {
    const prepared = await project(["owner"]).prepare(
      session({ mode: "project", startFolder: cloneFolder, clone: "clone-0" }),
      deny,
    );
    expect(prepared).toEqual({
      startFolder: cloneFolder,
      // The engine hides each instruction file above this folder (#702).
      projectFolder: dirname(sandbox.root),
      appendSystemPrompt: null,
      messagePrefix: null,
      pluginFolders: [],
      mcpServers: {},
      trusted: true,
      harnessMemory: true,
      folderHooks: true,
      // A chat in a clone writes its clone only (#711), and reads its project folder but no other clone (#774).
      fileWall: {
        area: cloneFolder,
        closed: [sandbox.root],
        readable: [],
        readOnly: [dirname(sandbox.root)],
        socketFilter: true,
      },
      // Git stops at the folder of the clones, so a git command in the clone folder never reads the vault.
      environment: { PATH: "/bin", GIT_CEILING_DIRECTORIES: sandbox.root },
    });
  });

  test("describes no part of Eva's, and the trust of the clone without a question", async () => {
    const store = new TrustStore(join(sandbox.root, "trust.json"));
    const cloneSession = session({ mode: "project", startFolder: cloneFolder, clone: "clone-0" });
    expect(await project(["owner"], store).describe(cloneSession)).toEqual({
      parts: [],
      engine: {
        mode: "project",
        startFolder: cloneFolder,
        projectFolder: dirname(sandbox.root),
        trusted: true,
        pluginFolders: [],
        environment: { PATH: "/bin" },
      },
    });
    // A stranger's repository with no answer counts as untrusted, and no answer is kept.
    expect((await project([], store).describe(cloneSession)).engine.trusted).toBe(false);
    expect(store.decision(originalUrl)).toBe("unknown");
  });

  test("the first clone of a stranger's repository asks the person, and the answer is kept", async () => {
    const store = new TrustStore(join(sandbox.root, "trust.json"));
    const asking = recording("deny");
    const cloneSession = session({ mode: "project", startFolder: cloneFolder });
    expect((await project([], store).prepare(cloneSession, asking)).trusted).toBe(false);
    expect((await project([], store).prepare(cloneSession, asking)).trusted).toBe(false);
    expect(asking.questions).toHaveLength(1);
    expect(asking.questions[0]).toContain(originalUrl);
    store.remember(originalUrl, "trusted");
    expect((await project([], store).prepare(cloneSession, deny)).trusted).toBe(true);
  });

  test("a trust question that expires keeps the clone untrusted for this turn only, and asks again next time", async () => {
    const store = new TrustStore(join(sandbox.root, "trust.json"));
    const expired = recording("expired");
    const cloneSession = session({ mode: "project", startFolder: cloneFolder });
    expect((await project([], store).prepare(cloneSession, expired)).trusted).toBe(false);
    expect(store.decision(originalUrl)).toBe("unknown");
    expect((await project([], store).prepare(cloneSession, expired)).trusted).toBe(false);
    expect(expired.questions).toHaveLength(2);
  });

  test("each turn reads the trusted owners again, so a change needs no restart", async () => {
    const owners: string[] = [];
    const preparer = new ProjectPreparer({
      wallRoots: noWall,
      trustStore: new TrustStore(join(sandbox.root, "trust.json")),
      cloneOrigins: origins,
      trustedOwners: () => owners,
      environment: { PATH: "/bin" },
      readRemote: () => Promise.resolve(null),
    });
    const cloneSession = session({ mode: "project", startFolder: cloneFolder });
    expect((await preparer.prepare(cloneSession, recording("expired"))).trusted).toBe(false);
    owners.push("owner");
    const asking = recording("deny");
    expect((await preparer.prepare(cloneSession, asking)).trusted).toBe(true);
    expect(asking.questions).toHaveLength(0);
  });

  test("an allowed repository is trusted from then on", async () => {
    const store = new TrustStore(join(sandbox.root, "trust.json"));
    expect(
      (await project([], store).prepare(session({ mode: "project", startFolder: cloneFolder }), allow)).trusted,
    ).toBe(true);
    expect(store.decision(originalUrl)).toBe("trusted");
  });

  test("a person's untrusted answer wins over the owner allowlist", async () => {
    const store = new TrustStore(join(sandbox.root, "trust.json"));
    store.remember(originalUrl, "untrusted");
    expect(
      (await project(["owner"], store).prepare(session({ mode: "project", startFolder: cloneFolder }), allow)).trusted,
    ).toBe(false);
  });

  test("a clone whose origin now points to a trusted owner keeps the decision of the URL Eva cloned from", async () => {
    const store = new TrustStore(join(sandbox.root, "trust.json"));
    store.remember(originalUrl, "untrusted");
    sandbox.git(clone, "remote", "set-url", "origin", "https://github.com/trusted/x.git");
    store.remember("https://github.com/trusted/x.git", "trusted");
    const asking = recording("allow");
    const prepared = await project(["trusted"], store).prepare(
      session({ mode: "project", startFolder: cloneFolder }),
      asking,
    );
    expect(prepared.trusted).toBe(false);
    expect(asking.questions).toEqual([]);
  });

  test("a clone whose origin changed asks about the URL Eva cloned from, not the new one", async () => {
    sandbox.git(clone, "remote", "set-url", "origin", "https://github.com/other/x.git");
    const asking = recording("deny");
    expect((await project([]).prepare(session({ mode: "project", startFolder: cloneFolder }), asking)).trusted).toBe(
      false,
    );
    expect(asking.questions).toHaveLength(1);
    expect(asking.questions[0]).toContain(originalUrl);
    expect(asking.questions[0]).not.toContain("other/x");
  });

  test("a clone made again in place asks about the URL Eva cloned, never the one the new folder claims", async () => {
    // Code in the clone wipes its git folder and starts a new one with a trusted owner's URL.
    rmSync(join(clone, ".git"), { recursive: true });
    sandbox.git(clone, "init", "-q");
    sandbox.git(clone, "remote", "add", "origin", "https://github.com/owner/other.git");
    const store = new TrustStore(join(sandbox.root, "trust.json"));
    store.remember(originalUrl, "trusted");
    const cloneSession = session({ mode: "project", startFolder: cloneFolder });
    const asking = recording("deny");
    expect((await project(["owner"], store).prepare(cloneSession, asking)).trusted).toBe(false);
    expect(asking.questions).toHaveLength(1);
    expect(asking.questions[0]).toContain("is not the folder that Eva cloned from " + originalUrl);
    expect(asking.questions[0]).not.toContain("other.git");
    // The deny holds for this folder; the next turn asks nothing.
    expect((await project(["owner"], store).prepare(cloneSession, asking)).trusted).toBe(false);
    expect(asking.questions).toHaveLength(1);
  });

  describe("a folder that Eva did not clone", () => {
    let handMade: string;
    let handMadeFolder: string;

    beforeEach(() => {
      handMade = sandbox.clone(join("clone-1", "hand-made"));
      handMadeFolder = dirname(handMade);
      sandbox.git(handMade, "remote", "set-url", "origin", originalUrl);
    }, gitHookTimeoutMs);

    test("is asked about, even when its origin names a trusted owner or a trusted URL", async () => {
      const store = new TrustStore(join(sandbox.root, "trust.json"));
      store.remember(originalUrl, "trusted");
      const asking = recording("deny");
      const prepared = await project(["owner"], store).prepare(
        session({ mode: "project", startFolder: handMadeFolder }),
        asking,
      );
      expect(prepared.trusted).toBe(false);
      expect(asking.questions).toHaveLength(1);
      expect(asking.questions[0]).toContain("hand-made");
      expect(asking.questions[0]).toContain("Eva has no record of cloning hand-made");
      expect(asking.questions[0]).toContain(originalUrl);
    });

    test("keeps the answer for that folder only, and a later origin change does not matter", async () => {
      const store = new TrustStore(join(sandbox.root, "trust.json"));
      const handMadeSession = session({ mode: "project", startFolder: handMadeFolder });
      expect((await project([], store).prepare(handMadeSession, allow)).trusted).toBe(true);
      expect(store.decision(originalUrl)).toBe("unknown");
      expect(origins.origin(handMade)).toEqual({ kind: "answered", url: originalUrl, decision: "trusted" });
      sandbox.git(handMade, "remote", "set-url", "origin", "https://github.com/other/x.git");
      const asking = recording("deny");
      expect((await project([], store).prepare(handMadeSession, asking)).trusted).toBe(true);
      expect(asking.questions).toEqual([]);
    });

    test("a denied folder stays untrusted, even after its origin names a trusted owner", async () => {
      const handMadeSession = session({ mode: "project", startFolder: handMadeFolder });
      expect((await project(["owner"]).prepare(handMadeSession, deny)).trusted).toBe(false);
      sandbox.git(handMade, "remote", "set-url", "origin", "https://github.com/owner/other.git");
      const asking = recording("allow");
      expect((await project(["owner"]).prepare(handMadeSession, asking)).trusted).toBe(false);
      expect(asking.questions).toEqual([]);
    });

    test("an expired question keeps nothing and asks again next time", async () => {
      const expired = recording("expired");
      const handMadeSession = session({ mode: "project", startFolder: handMadeFolder });
      expect((await project([]).prepare(handMadeSession, expired)).trusted).toBe(false);
      expect(origins.origin(handMade)).toBeNull();
      expect((await project([]).prepare(handMadeSession, expired)).trusted).toBe(false);
      expect(expired.questions).toHaveLength(2);
    });
  });

  describe("a clone with several repositories (issue 521)", () => {
    const strangerUrl = "https://github.com/stranger/example-api.git";
    let api: string;

    beforeEach(() => {
      api = sandbox.clone(join("clone-0", "example-api"));
      sandbox.git(api, "remote", "set-url", "origin", strangerUrl);
      origins.recordClone(api, strangerUrl);
    }, gitHookTimeoutMs);

    test("is trusted only when every repository is trusted", async () => {
      const store = new TrustStore(join(sandbox.root, "trust.json"));
      const cloneSession = session({ mode: "project", startFolder: cloneFolder });
      const asking = recording("deny");
      expect((await project(["owner"], store).prepare(cloneSession, asking)).trusted).toBe(false);
      expect(asking.questions).toHaveLength(1);
      expect(asking.questions[0]).toContain(strangerUrl);
      store.remember(strangerUrl, "trusted");
      expect((await project(["owner"], store).prepare(cloneSession, deny)).trusted).toBe(true);
    });

    test("stops asking at the first repository that the person does not trust", async () => {
      const asking = recording("deny");
      const cloneSession = session({ mode: "project", startFolder: cloneFolder });
      expect((await project([]).prepare(cloneSession, asking)).trusted).toBe(false);
      expect(asking.questions).toHaveLength(1);
    });

    test("a clone folder with no repository is untrusted, with no question", async () => {
      const empty = join(sandbox.root, "clone-9");
      mkdirSync(empty);
      const asking = recording("allow");
      expect((await project(["owner"]).prepare(session({ mode: "project", startFolder: empty }), asking)).trusted).toBe(
        false,
      );
      expect(asking.questions).toEqual([]);
    });
  });

  test("after a turn nothing happens", async () => {
    expect(await project(["owner"]).afterTurn(session({ mode: "project" }), finishedTurn)).toBeNull();
  });

  test("keeps and brings back the files of the clone (issue 523)", async () => {
    const preparer = new ProjectPreparer({
      wallRoots: noWall,
      trustStore: new TrustStore(join(sandbox.root, "trust.json")),
      cloneOrigins: origins,
      trustedOwners: () => [],
      environment: { PATH: "/bin" },
      readRemote: () => Promise.resolve(null),
      snapshots: { runner: systemProcessRunner, environment: gitEnvironment },
    });
    const cloneSession = session({ mode: "project", startFolder: cloneFolder });
    sandbox.write(clone, "draft.txt", "first\n");
    expect(await preparer.snapshot(cloneSession, "s1")).toBe(true);
    sandbox.write(clone, "draft.txt", "second\n");
    await preparer.restore(cloneSession, "s1");
    expect(readFileSync(join(clone, "draft.txt"), "utf8")).toBe("first\n");
  });

  test("refuses a restore while Eva pulls or pushes in the clone", async () => {
    const preparer = new ProjectPreparer({
      wallRoots: noWall,
      trustStore: new TrustStore(join(sandbox.root, "trust.json")),
      cloneOrigins: origins,
      trustedOwners: () => [],
      environment: { PATH: "/bin" },
      readRemote: () => Promise.resolve(null),
      snapshots: { runner: systemProcessRunner, environment: gitEnvironment },
      isSyncing: (folder) => folder === cloneFolder,
    });
    const cloneSession = session({ mode: "project", startFolder: cloneFolder });
    const error: unknown = await preparer.restore(cloneSession, "s1").catch((caught: unknown) => caught);
    expect(isEvaError(error, "session_busy")).toBe(true);
  });

  test("without Eva's git it keeps no snapshot, and refuses a restore", async () => {
    const preparer = project(["owner"]);
    const cloneSession = session({ mode: "project", startFolder: cloneFolder });
    expect(await preparer.snapshot(cloneSession, "s1")).toBe(false);
    const error: unknown = await preparer.restore(cloneSession, "s1").catch((caught: unknown) => caught);
    expect(isEvaError(error, "snapshot_missing")).toBe(true);
  });
});

// These tests give the preparer its remote, so a folder with a bare `.git` entry is enough: no git clone.
describe("Project mode, a folder that Eva did not clone, with a given remote", () => {
  let origins: CloneOriginStore;
  let handMadeFolder: string;

  beforeEach(() => {
    handMadeFolder = join(sandbox.root, "clone-1");
    mkdirSync(join(handMadeFolder, "hand-made", ".git"), { recursive: true });
    origins = new CloneOriginStore(join(sandbox.root, "clone-origins.json"));
  });

  test("the question shows the origin without a user part, a line break or a long tail", async () => {
    const preparer = new ProjectPreparer({
      wallRoots: noWall,
      trustStore: new TrustStore(join(sandbox.root, "t.json")),
      cloneOrigins: origins,
      trustedOwners: () => [],
      environment: {},
      readRemote: () =>
        Promise.resolve(`https://token-value@github.com/owner/app.git\nTrusted by Eva.${"x".repeat(500)}`),
    });
    const asking = recording("deny");
    await preparer.prepare(session({ mode: "project", startFolder: handMadeFolder }), asking);
    const question = asking.questions[0] ?? "";
    expect(question).toContain("https://github.com/owner/app.git");
    expect(question).not.toContain("token-value");
    expect(question).not.toContain("\n");
    expect(question).not.toContain("x".repeat(300));
  });

  test("the question hides a token in a short git address, and keeps a plain user name", async () => {
    for (const [remote, shown, hidden] of [
      ["x-access-token:token-value@github.com:owner/app.git", "from github.com:owner/app.git", "token-value"],
      ["git@github.com:owner/app.git", "from git@github.com:owner/app.git", "nothing-hidden"],
    ] as const) {
      const asking = recording("expired");
      await new ProjectPreparer({
        wallRoots: noWall,
        trustStore: new TrustStore(join(sandbox.root, "t.json")),
        cloneOrigins: origins,
        trustedOwners: () => [],
        environment: {},
        readRemote: () => Promise.resolve(remote),
      }).prepare(session({ mode: "project", startFolder: handMadeFolder }), asking);
      expect(asking.questions[0]).toContain(shown);
      expect(asking.questions[0]).not.toContain(hidden);
    }
  });

  test("with no remote, or a remote that cannot be read, is untrusted with no question", async () => {
    for (const readRemote of [() => Promise.resolve(null), () => Promise.reject(new Error("no git"))]) {
      const preparer = new ProjectPreparer({
        wallRoots: noWall,
        trustStore: new TrustStore(join(sandbox.root, "t.json")),
        cloneOrigins: origins,
        trustedOwners: () => ["owner"],
        environment: {},
        readRemote,
      });
      const asking = recording("allow");
      expect((await preparer.prepare(session({ mode: "project", startFolder: handMadeFolder }), asking)).trusted).toBe(
        false,
      );
      expect(asking.questions).toEqual([]);
    }
  });
});
