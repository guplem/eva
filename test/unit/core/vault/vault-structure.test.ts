import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  newestStructureVersion,
  parseChangelog,
  readStructureNotices,
  readVaultStructure,
  structureChanges,
  structureWarning,
  structurePromptLine,
  upgradeBranchVersion,
  vaultStructurePath,
  writeStructureNotices,
  writeVaultStructure,
} from "../../../../src/core/vault/vault-structure.ts";
import { vaultTemplateFiles } from "../../../../src/core/vault/vault-template.ts";
import { migrations } from "../../../../src/core/migrations/migrations.ts";

let vault: string;
beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-structure-"));
  mkdirSync(join(vault, ".eva"));
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

describe("the CHANGELOG", () => {
  test("its first entry is v3, with a short summary and the migrations that run first", () => {
    const v3 = structureChanges.find((change) => change.version === 3);
    expect(v3?.summary).toStartWith("Your notes in Life/ get one folder for each thing");
    expect(v3?.migrations).toEqual([
      "2026-11-02-eva-scratch",
      "2026-11-02-general-project-type",
      "2026-11-02-pinned-files",
      "2026-11-03-format-settings",
    ]);
    expect(newestStructureVersion).toBe(structureChanges.at(-1)?.version ?? 0);
  });

  test("v5 adds the folder rule for Principles/ and Methods/, with no migration of its own (#851)", () => {
    const v5 = structureChanges.find((change) => change.version === 5);
    expect(v5?.summary).toStartWith("Eva reads your principles and your methods before she acts");
    expect(v5?.migrations).toEqual([]);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(5);
  });

  test("v9 merges Life/Objects/ and Life/Finances/ into Life/Inventory/, links included (#940)", () => {
    const v9 = structureChanges.find((change) => change.version === 9);
    expect(v9?.summary).toStartWith("Everything you have or use");
    expect(v9?.migrations).toEqual([]);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(9);
  });

  test("v10 offers the rules for file groups, small files, spreadsheets and job records (#949)", () => {
    const v10 = structureChanges.find((change) => change.version === 10);
    expect(v10?.summary).toStartWith("Clearer rules for the files you keep");
    expect(v10?.migrations).toEqual([]);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(10);
  });

  test("v11 gives habits of any kind their own folder, Life/Habits/, and moves nothing (#1001)", () => {
    const v11 = structureChanges.find((change) => change.version === 11);
    expect(v11?.summary).toStartWith("Your habits get a folder of their own");
    expect(v11?.migrations).toEqual([]);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(11);
  });

  test("v12 withdraws v11: a new vault gets no Life/Habits/, and a habit file never moves (#1028)", () => {
    const v12 = structureChanges.find((change) => change.version === 12);
    expect(v12?.summary).toStartWith("Life/Habits leaves the vault map");
    expect(v12?.migrations).toEqual([]);
    // The v11 entry stays: some vaults applied it, and v12 tells them how to go back.
    expect(structureChanges.some((change) => change.version === 11)).toBe(true);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(12);
    // The upgrade deletes Life/Habits/AGENTS.md only when it matches this text byte for byte.
    const changelog = readFileSync(
      join(import.meta.dir, "../../../../templates/eva-core/skills/vault-upgrade/CHANGELOG.md"),
      "utf-8",
    );
    expect(changelog).toContain(
      "**Not here:**\n- The steps of a routine or a training plan → `Methods/`. A habit file can name the method in its `note`.\n",
    );
  });

  test("v13 offers the rule that judges the rigor of a source, and moves nothing (#1031)", () => {
    const v13 = structureChanges.find((change) => change.version === 13);
    expect(v13?.summary).toStartWith("Eva checks how serious a source is");
    expect(v13?.migrations).toEqual([]);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(13);
    const changelog = readFileSync(
      join(import.meta.dir, "../../../../templates/eva-core/skills/vault-upgrade/CHANGELOG.md"),
      "utf-8",
    );
    // The upgrade never judges an old Health note, so it moves none.
    expect(changelog).toContain("A note that is already in `Life/Health/` stays where it is.");
  });

  test("v14 offers the cloud drive rules for files needed away from Eva or shared, and moves nothing alone (#1065)", () => {
    const v14 = structureChanges.find((change) => change.version === 14);
    expect(v14?.summary).toStartWith("Files you need in a hurry");
    expect(v14?.migrations).toEqual([]);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(14);
  });

  test("v15 offers the task app link of a project and the rule for what to do now, and moves nothing (#1093)", () => {
    const v15 = structureChanges.find((change) => change.version === 15);
    expect(v15?.summary).toStartWith("A project can link its own list in your task app");
    expect(v15?.migrations).toEqual([]);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(15);
  });

  test("v16 offers the rule for where each secret goes, and its detection lines are in the template (#1095)", () => {
    const v16 = structureChanges.find((change) => change.version === 16);
    expect(v16?.summary).toStartWith("Eva knows where each kind of secret goes");
    expect(v16?.migrations).toEqual([]);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(16);
    // A reworded line would make the upgrade miss a vault that already has v16.
    const files = vaultTemplateFiles({ name: "Sam", notesLanguage: "English", topics: [] });
    expect(files["AGENTS.md"]).toContain("**Where a secret goes.**");
    expect(files["AGENTS.md"]).toContain("Does it open or recover the password manager itself?");
    expect(files["Life/Inventory/AGENTS.md"]).toContain("**The password manager is an item too.**");
  });

  test("v17 renames the project key task-app to task-app-list, and keeps its value (#1143)", () => {
    const v17 = structureChanges.find((change) => change.version === 17);
    expect(v17?.summary).toStartWith("The project key task-app is now task-app-list");
    expect(v17?.migrations).toEqual([]);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(17);
    const changelog = readFileSync(
      join(import.meta.dir, "../../../../templates/eva-core/skills/vault-upgrade/CHANGELOG.md"),
      "utf-8",
    );
    // Each project keeps the link: only the key name changes.
    expect(changelog).toContain("rename `task-app:` to `task-app-list:`, and keep its value");
  });

  test("v18 offers the mirror tasks of case steps and the reminder app, and creates nothing outside alone (#1147)", () => {
    const v18 = structureChanges.find((change) => change.version === 18);
    expect(v18?.summary).toStartWith("You say whether your task app chooses what to do");
    expect(v18?.migrations).toEqual([]);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(18);
    const changelog = readFileSync(
      join(import.meta.dir, "../../../../templates/eva-core/skills/vault-upgrade/CHANGELOG.md"),
      "utf-8",
    );
    const entry = changelog.slice(changelog.indexOf("\n## v18\n"));
    // A write to an outside app is in no commit, so `undo` cannot take it back.
    expect(entry).toContain("The upgrade creates no task and no reminder.");
    expect(entry).toContain('The default is "create none"');
    // A reworded line would make the upgrade miss a vault that already has v18.
    const files = vaultTemplateFiles({ name: "Sam", notesLanguage: "English", topics: [] });
    // Since v20, the upgrade replaces the root AGENTS.md whole and skips its older checks, so the
    // template may word "When the task app chooses" in another way. Since v22, the template has a
    // new rule for a due day, and v22 tells a pending v18 to skip the rules that it replaces.
    expect(entry).toContain("- **When the task app chooses,**");
    for (const line of [
      "**A thing to do with a due day**",
      "| A reminder on a given day | The reminder app |",
      "A reminder on a given day always goes to the reminder app.",
    ])
      expect(entry).toContain(line);
    for (const line of ["| The reminder app | not set |", "| What chooses the next thing to do | not set |"]) {
      expect(entry).toContain(line);
      expect(files["AGENTS.md"]).toContain(line);
    }
    expect(entry).toContain("**When the task app chooses what to do,**");
    expect(files["Life/Cases/AGENTS.md"]).toContain("**When the task app chooses what to do,**");
    expect(entry).toContain("**A due day gets a dated reminder:**");
    expect(entry).toContain("A single payment reminder → the reminder app.");
    const v22 = changelog.slice(changelog.indexOf("\n## v22\n"));
    for (const line of [
      "**A thing to do with a due day**",
      "**A due day gets a dated reminder:**",
      "A single payment reminder → the reminder app.",
    ])
      expect(v22).toContain(line);
  });

  test("v19 keeps the task reference on each step and leaves project lists out of a general question (#1147)", () => {
    const v19 = structureChanges.find((change) => change.version === 19);
    expect(v19?.summary).toStartWith("Each step of a case keeps the reference of its task");
    expect(v19?.migrations).toEqual([]);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(19);
    const changelog = readFileSync(
      join(import.meta.dir, "../../../../templates/eva-core/skills/vault-upgrade/CHANGELOG.md"),
      "utf-8",
    );
    const entry = changelog.slice(changelog.indexOf("\n## v19\n"));
    // A reworded line would make the upgrade miss a vault that already has v19.
    const files = vaultTemplateFiles({ name: "Sam", notesLanguage: "English", topics: [] });
    // Since v20, the upgrade replaces the root AGENTS.md whole and skips its older checks.
    expect(entry).toContain("Leave out each list that a project's `task-app-list` links.");
    expect(changelog.slice(changelog.indexOf("\n## v20\n"))).toContain(
      'Also skip each check of an older entry\'s "How to detect" that reads that part',
    );
    const cases = "`task` is the reference of the step's mirror task in the task app";
    expect(entry).toContain(cases);
    expect(files["Life/Cases/AGENTS.md"]).toContain(cases);
  });

  test("v21 names each new secret file with the .eva-secret end, and renames no file (#1358)", () => {
    const v21 = structureChanges.find((change) => change.version === 21);
    expect(v21?.summary).toStartWith("Eva names each new encrypted file with the .eva-secret end");
    expect(v21?.migrations).toEqual([]);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(21);
    const changelog = readFileSync(
      join(import.meta.dir, "../../../../templates/eva-core/skills/vault-upgrade/CHANGELOG.md"),
      "utf-8",
    );
    const entry = changelog.slice(changelog.indexOf("\n## v21\n"));
    // The default pattern still encrypts an old `.secrets` file, so a rename would only add risk.
    expect(entry).toContain("Each existing `.secrets` file stays as it is.");
    // A reworded line would make the upgrade miss a vault that already has v21.
    const files = vaultTemplateFiles({ name: "Sam", notesLanguage: "English", topics: [] });
    for (const path of ["AGENTS.md", "Life/Inventory/AGENTS.md"]) {
      expect(files[path]).toContain("`Recovery kit.txt.eva-secret`");
      expect(files[path]).not.toContain(".secrets`");
    }
    expect(entry).toContain("`Recovery kit.txt.eva-secret`");
    const detect = "To create a secret file, add `.eva-secret` to the end of the file's full name.";
    expect(entry).toContain(detect);
    expect(files["AGENTS.md"]).toContain(detect);
    // A renamed file keeps its old name sealed inside, so only this rename still decrypts.
    expect(entry).toContain("such as `Licence.secrets` to `Licence.eva-secret`");
  });

  test("v22 keeps reminders for fixed moments, and creates no task, reminder or schedule alone (#1404)", () => {
    const v22 = structureChanges.find((change) => change.version === 22);
    expect(v22?.summary).toStartWith("Your reminder app holds only what must happen at a fixed moment");
    expect(v22?.migrations).toEqual([]);
    expect(newestStructureVersion).toBeGreaterThanOrEqual(22);
    const changelog = readFileSync(
      join(import.meta.dir, "../../../../templates/eva-core/skills/vault-upgrade/CHANGELOG.md"),
      "utf-8",
    );
    const entry = changelog.slice(changelog.indexOf("\n## v22\n"));
    // A write to an outside app is in no commit, so `undo` cannot take it back.
    expect(entry).toContain("The upgrade creates, moves or deletes no task, no reminder and no schedule");
    expect(entry).toContain('The default is "show the list, change nothing".');
    expect(entry).toContain("_Personal rules_ stays byte for byte.");
    // A reworded line would make the upgrade miss a vault that already has v22.
    const files = vaultTemplateFiles({ name: "Sam", notesLanguage: "English", topics: [] });
    const detect = {
      "AGENTS.md": "**A near due day reaches the person without the task app.**",
      "Life/Cases/AGENTS.md": "**A step with `waiting-for` gets a watch, not a task or a reminder.**",
    };
    for (const [path, line] of Object.entries(detect)) {
      expect(entry).toContain(line);
      expect(files[path]).toContain(line);
    }
    for (const line of [
      "A reminder at a fixed moment always goes to the reminder app.",
      "Eva's `due-soon` schedule warns of it",
    ]) {
      expect(entry).toContain(line);
      expect(files["Projects/AGENTS.md"]).toContain(line);
    }
    expect(files["Life/Inventory/AGENTS.md"]).toContain("A single payment to make");
  });

  test("names only migrations that this Eva knows", () => {
    const known = new Set(
      migrations.filter((migration) => migration.store === "vault").map((migration) => migration.id),
    );
    for (const change of structureChanges) for (const id of change.migrations) expect(known.has(id)).toBe(true);
  });

  test("a parse keeps the entries in version order and leaves out one with no whole version", () => {
    const text = [
      "# Changes",
      "## v5",
      "- **Version:** 5",
      "- **Summary:** Five.",
      "## draft",
      "- **Version:** soon",
      "## v4",
      "- **Version:** 4",
      "- **Summary:** Four.",
      "- **Migrations first:** a, b",
    ].join("\n");
    expect(parseChangelog(text)).toEqual([
      { version: 4, summary: "Four.", migrations: ["a", "b"] },
      { version: 5, summary: "Five.", migrations: [] },
    ]);
  });

  test("a new vault records the newest version, so it shows no upgrade", () => {
    const files = vaultTemplateFiles({ name: "Sam", notesLanguage: "English", topics: [] });
    expect(JSON.parse(files[".eva/vault-structure.json"] ?? "")).toEqual({ version: newestStructureVersion });
  });
});

describe("the record", () => {
  test("a missing, damaged or odd record reads as version 2", () => {
    expect(readVaultStructure(vault)).toBe(2);
    for (const text of ["{", "[]", '{"version":"3"}', '{"version":2.5}', '{"version":-1}']) {
      writeFileSync(vaultStructurePath(vault), text);
      expect(readVaultStructure(vault)).toBe(2);
    }
    writeFileSync(vaultStructurePath(vault), '{"version":3}');
    expect(readVaultStructure(vault)).toBe(3);
  });

  test("a write keeps the fields of a newer Eva", () => {
    writeFileSync(vaultStructurePath(vault), '{"version":2,"newer":true}');
    writeVaultStructure(vault, 3);
    expect(JSON.parse(readFileSync(vaultStructurePath(vault), "utf-8"))).toEqual({ version: 3, newer: true });
  });

  test("the hub's notices read tolerantly", () => {
    const path = join(vault, "notices.json");
    expect(readStructureNotices(path)).toEqual({ announced: 0, prompted: 0, read: 0 });
    writeFileSync(path, "{");
    expect(readStructureNotices(path)).toEqual({ announced: 0, prompted: 0, read: 0 });
    // The file of #773 has no read version.
    writeFileSync(path, JSON.stringify({ announced: 3, prompted: 3 }));
    expect(readStructureNotices(path)).toEqual({ announced: 3, prompted: 3, read: 0 });
    writeStructureNotices(path, { announced: 3, prompted: 0, read: 3 });
    expect(readStructureNotices(path)).toEqual({ announced: 3, prompted: 0, read: 3 });
  });
});

describe("the words", () => {
  test("the prompt line is exact", () => {
    expect(structurePromptLine(3, 2)).toBe(
      "[Vault structure: version 3 is available. This vault is at version 2. Run the vault-upgrade skill when the person agrees.]",
    );
  });

  test("the warning gives the versions and the Settings card, and names no slash command", () => {
    expect(structureWarning(3, 2)).toBe(
      "A new vault structure (version 3) is ready. Your vault is at version 2. To update it, open Settings, Vault and sync, Vault structure, or ask the Assistant.",
    );
  });

  test("only an upgrade branch has a version", () => {
    expect(upgradeBranchVersion("upgrade-v3")).toBe(3);
    expect(upgradeBranchVersion("main")).toBeNull();
    expect(upgradeBranchVersion("upgrade-v3-old")).toBeNull();
  });
});
