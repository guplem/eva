import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SpecialistPreparer } from "../../../../src/core/modes/specialist-mode.ts";
import type { SessionRecord } from "../../../../src/core/sessions/session-store.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { FakeSync, session, finishedTurn, noWall, vault, useModesVault } from "./modes-support.ts";

useModesVault();

describe("Specialist mode (#703)", () => {
  const coachId = "2025-03-02-1015-coach";

  function specialist(sync = new FakeSync()): SpecialistPreparer {
    return new SpecialistPreparer({ vaultSync: sync, environment: { PATH: "/bin" }, wallRoots: noWall });
  }

  test("a specialist's wall closes the vault and each extra project root (#711)", async () => {
    const preparer = new SpecialistPreparer({
      vaultSync: new FakeSync(),
      environment: {},
      wallRoots: () => ({ closed: [vault, "/srv/projects"], readable: ["/srv/gh"], socketFilter: true }),
    });
    const folder = join(vault, "Projects", coachId);
    const chat = session({ mode: "project", startFolder: folder, projectId: coachId, clone: null });
    expect((await preparer.prepare(chat)).fileWall).toEqual({
      area: folder,
      closed: [vault, "/srv/projects"],
      readable: ["/srv/gh"],
      socketFilter: true,
    });
  });

  function coachSession(overrides: Partial<SessionRecord> = {}): SessionRecord {
    const folder = join(vault, "Projects", coachId);
    return session({ mode: "project", startFolder: folder, projectId: coachId, clone: null, ...overrides });
  }

  test("the project folder as start folder, with no Eva prompt, no hooks and no harness memory", async () => {
    const sync = new FakeSync();
    const folder = join(vault, "Projects", coachId);
    const prepared = await specialist(sync).prepare(coachSession());
    expect(prepared).toEqual({
      startFolder: folder,
      // The engine hides each instruction file above the specialist, such as the vault's map (#702).
      projectFolder: folder,
      appendSystemPrompt: null,
      messagePrefix: null,
      pluginFolders: [],
      mcpServers: {},
      trusted: true,
      harnessMemory: false,
      folderHooks: false,
      // The specialist reads and writes its own folder only (#711).
      fileWall: { area: folder, closed: [], readable: [], socketFilter: true },
      // Git stops above the specialist, so a git command there never finds the vault's repository.
      environment: { PATH: "/bin", GIT_CEILING_DIRECTORIES: join(vault, "Projects") },
    });
  });

  test("syncs the vault around each turn, as Assistant mode does", async () => {
    const sync = new FakeSync();
    const preparer = specialist(sync);
    await preparer.prepare(coachSession());
    expect(sync.calls).toEqual(["pull", "snapshot refs/eva/turns/s1/0/before"]);
    expect(await preparer.afterTurn(coachSession(), finishedTurn)).toBeNull();
    expect(sync.calls.slice(2)).toEqual(["snapshot refs/eva/turns/s1/0/after", "save"]);
  });

  test("a chat whose project is no specialist any more takes no message, and touches no file", async () => {
    const sync = new FakeSync();
    const preparer = new SpecialistPreparer({
      wallRoots: noWall,
      vaultSync: sync,
      environment: { PATH: "/bin" },
      isSpecialist: () => false,
    });
    const caught = await preparer.prepare(coachSession()).catch((error: unknown) => error);
    expect(isEvaError(caught, "project_invalid")).toBe(true);
    expect(sync.calls).toEqual([]);
  });

  test("a specialist chat gets a copy of a mentioned vault file, removed before the snapshot after its turn (#753)", async () => {
    const folder = join(vault, "Projects", coachId);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(vault, "Plan.md"), "The plan.");
    writeFileSync(join(folder, "log.md"), "Ran 5 km.");
    const copies: string[][] = [];
    const sync = new FakeSync();
    const snapshot = sync.snapshot.bind(sync);
    sync.snapshot = (ref: string): Promise<void> => {
      copies.push(existsSync(join(folder, ".mentions")) ? readdirSync(join(folder, ".mentions")) : []);
      return snapshot(ref);
    };
    const preparer = new SpecialistPreparer({
      vaultSync: sync,
      environment: {},
      wallRoots: noWall,
      vaultPath: () => vault,
    });
    const chat = coachSession();
    await preparer.prepare(chat);
    const text = preparer.engineMessage(chat, `Read @file:Plan.md and @file:Projects/${coachId}/log.md`);
    expect(text).toMatch(
      /^Read @file:Plan-[0-9a-f]{12}\.md and @file:log\.md\n\n\[@file:Plan-[0-9a-f]{12}\.md is the file \.mentions\/s1\/Plan-[0-9a-f]{12}\.md\]$/,
    );
    expect(readdirSync(join(folder, ".mentions", "s1"))).toHaveLength(1);
    await preparer.afterTurn(chat, finishedTurn);
    // The snapshot before the turn has no copy yet, and the one after it has none any more.
    expect(copies).toEqual([[], []]);
    expect(existsSync(join(folder, ".mentions"))).toBe(false);
    // A copy that a crash left behind goes at the next turn: one turn holds the folder at a time.
    mkdirSync(join(folder, ".mentions", "s0"), { recursive: true });
    writeFileSync(join(folder, ".mentions", "s0", "Old-0123456789ab.md"), "Left behind.");
    await preparer.prepare(chat);
    expect(existsSync(join(folder, ".mentions"))).toBe(false);
    // With no vault, a mention stays as it is.
    expect(specialist().engineMessage(chat, "Read @file:Plan.md")).toBe("Read @file:Plan.md");
  });

  test("describes no part of Eva's, and changes nothing", async () => {
    const sync = new FakeSync();
    const folder = join(vault, "Projects", coachId);
    expect(await specialist(sync).describe(coachSession())).toEqual({
      parts: [],
      engine: {
        mode: "project",
        startFolder: folder,
        projectFolder: folder,
        trusted: true,
        pluginFolders: [],
        environment: { PATH: "/bin" },
      },
    });
    expect(sync.calls).toEqual([]);
  });
});
