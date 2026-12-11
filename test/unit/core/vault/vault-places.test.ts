import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createVaultPlaces, missingVaultPlaces } from "../../../../src/core/vault/vault-places.ts";
import { vaultTemplateFiles } from "../../../../src/core/vault/vault-template.ts";
import { vaultFoldersHint } from "../../../../src/core/vault/vault-folders.ts";
import { lifeKinds } from "../../../../src/shared/life-kinds.ts";
import { defaultLifePlaces, type LifePlaces } from "../../../../src/shared/life-places.ts";

let vault: string;
beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-places-"));
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function write(path: string, text = "x"): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), text);
}

/** A complete vault, as a new one from the template. */
function completeVault(): void {
  for (const [path, text] of Object.entries(vaultTemplateFiles({ name: "Alex", notesLanguage: "English", topics: [] })))
    write(path, text);
}

const paths = (places: LifePlaces = defaultLifePlaces): string[] =>
  missingVaultPlaces(vault, places).map((place) => place.path);

describe("missingVaultPlaces", () => {
  test("a complete vault misses nothing", () => {
    completeVault();
    expect(paths()).toEqual([]);
  });

  test("names each missing place, the fixed ones first", () => {
    completeVault();
    rmSync(join(vault, "Projects"), { recursive: true });
    rmSync(join(vault, "Life", "Cases"), { recursive: true });
    rmSync(join(vault, "Life", "About me.md"));
    expect(missingVaultPlaces(vault, defaultLifePlaces)).toEqual([
      { key: "projects", path: "Projects/", movable: false },
      { key: "aboutMe", path: "Life/About me.md", movable: true },
      { key: "cases", path: "Life/Cases/", movable: true },
    ]);
  });

  test("an empty folder counts: the person may add notes later", () => {
    completeVault();
    rmSync(join(vault, "Life", "Pets"), { recursive: true });
    mkdirSync(join(vault, "Life", "Pets"));
    expect(paths()).toEqual([]);
  });

  test("a file where a folder must be is missing", () => {
    completeVault();
    rmSync(join(vault, "Projects"), { recursive: true });
    write("Projects", "not a folder");
    expect(paths()).toEqual(["Projects/"]);
  });

  test("reads each movable place where the person put it", () => {
    completeVault();
    const places = { ...defaultLifePlaces, cases: "Admin/Cases", aboutMe: "Me.md" };
    expect(paths(places)).toEqual(["Me.md", "Admin/Cases/"]);
    write("Me.md");
    mkdirSync(join(vault, "Admin", "Cases"), { recursive: true });
    expect(paths(places)).toEqual([]);
  });

  test("an older place of a kind counts while the vault waits for its upgrade", () => {
    completeVault();
    rmSync(join(vault, "Life", "Inventory"), { recursive: true });
    mkdirSync(join(vault, "Life", "Objects"), { recursive: true });
    expect(paths()).toEqual([]);
  });

  test("a vault without Eva's folder misses every place", () => {
    expect(paths()).toEqual([
      ".eva/",
      "Projects/",
      "Life/About me.md",
      "Life/Cases/",
      "Life/People/",
      "Life/Inventory/",
      "Life/Pets/",
      "Life/Periods/",
    ]);
  });

  test("Eva's own writes in .eva do not make the folder count", () => {
    // Each sync step writes the machine reports, also in a vault that lacks .eva.
    write(".eva/machines/laptop.json", "{}");
    expect(paths()[0]).toBe(".eva/");
  });

  test("a structure record alone counts as a vault that had Eva", () => {
    write(".eva/vault-structure.json", JSON.stringify({ version: 2 }));
    mkdirSync(join(vault, "Projects"));
    write("Life/About me.md");
    expect(paths()).toEqual([".eva/"]);
  });

  test("a place that a newer structure brings is not essential before the vault upgrade", () => {
    // A vault from before the record follows version 2, which had no Life kind folders.
    write(".eva/assistant.md");
    mkdirSync(join(vault, "Projects"));
    write("Life/About me.md");
    expect(paths()).toEqual([]);
    write(".eva/vault-structure.json", JSON.stringify({ version: 3 }));
    expect(paths()).toContain("Life/Cases/");
  });

  test("a migrations record alone counts as a vault that had Eva", () => {
    // An older hub ran migrations before the structure record existed: the vault follows version 2.
    write(".eva/migrations.json", "{}");
    mkdirSync(join(vault, "Projects"));
    write("Life/About me.md");
    expect(paths()).toEqual([".eva/"]);
  });

  test("Inventory waits for version 9, which renamed Life/Objects", () => {
    write(".eva/assistant.md");
    mkdirSync(join(vault, "Projects"));
    write("Life/About me.md");
    for (const folder of ["Cases", "People", "Pets", "Periods"]) mkdirSync(join(vault, "Life", folder));
    write(".eva/vault-structure.json", JSON.stringify({ version: 8 }));
    expect(paths()).toEqual([]);
    write(".eva/vault-structure.json", JSON.stringify({ version: 9 }));
    expect(paths()).toEqual(["Life/Inventory/"]);
  });
});

describe("createVaultPlaces", () => {
  test("writes what a new vault has for each missing place, and nothing else", () => {
    const { created } = createVaultPlaces(vault, defaultLifePlaces, "Alex");
    expect(paths()).toEqual([]);
    expect(created).toContain(".eva/assistant.md");
    expect(created).toContain("Projects/AGENTS.md");
    expect(created).toContain("Life/Cases/AGENTS.md");
    expect(created).not.toContain("Life/Health/AGENTS.md");
    expect(existsSync(join(vault, "AGENTS.md"))).toBe(false);
    const template = vaultTemplateFiles({ name: "Alex", notesLanguage: "English", topics: [] });
    expect(readFileSync(join(vault, "Life", "Cases", "AGENTS.md"), "utf-8")).toBe(
      template["Life/Cases/AGENTS.md"] ?? "",
    );
    expect(readFileSync(join(vault, "Life", "About me.md"), "utf-8")).toContain("Alex");
    // No structure record: the vault reads as version 2, so Eva offers the upgrade instead of hiding it.
    expect(existsSync(join(vault, ".eva", "vault-structure.json"))).toBe(false);
    expect(created).toContain(".eva/migrations.json");
  });

  test("a moved kind gets its rules with its own path", () => {
    completeVault();
    const places = { ...defaultLifePlaces, cases: "Admin/Cases" };
    createVaultPlaces(vault, places, "Alex");
    const rules = readFileSync(join(vault, "Admin", "Cases", "AGENTS.md"), "utf-8");
    expect(rules).toContain("Admin/Cases/");
    expect(rules).not.toContain("Life/Cases/");
  });

  test("names a folder where the About me note must be", () => {
    completeVault();
    rmSync(join(vault, "Life", "About me.md"));
    mkdirSync(join(vault, "Life", "About me.md"));
    expect(createVaultPlaces(vault, defaultLifePlaces, "Alex")).toEqual({ created: [], failed: ["Life/About me.md"] });
  });

  test("never overwrites a file that exists", () => {
    write(".eva/.claude-plugin/plugin.json", "{}");
    const { created } = createVaultPlaces(vault, defaultLifePlaces, "Alex");
    expect(readFileSync(join(vault, ".eva", ".claude-plugin", "plugin.json"), "utf-8")).toBe("{}");
    expect(created).toContain(".eva/assistant.md");
    expect(created).not.toContain(".eva/.claude-plugin/plugin.json");
  });

  test("names a place that it cannot create, and creates the others", () => {
    write("Projects", "a file in the way");
    const result = createVaultPlaces(vault, defaultLifePlaces, "Alex");
    expect(readFileSync(join(vault, "Projects"), "utf-8")).toBe("a file in the way");
    expect(result.failed).toEqual(["Projects/AGENTS.md"]);
    expect(paths()).toEqual(["Projects/"]);
  });

  test("an old vault keeps its records", () => {
    write(".eva/migrations.json", '{"applied":[]}');
    createVaultPlaces(vault, defaultLifePlaces, "Alex");
    expect(readFileSync(join(vault, ".eva", "migrations.json"), "utf-8")).toBe('{"applied":[]}');
    expect(existsSync(join(vault, ".eva", "vault-structure.json"))).toBe(false);
  });

  test("creates a moved place where the person put it", () => {
    completeVault();
    const places = { ...defaultLifePlaces, cases: "Admin/Cases", aboutMe: "Me.md" };
    const { created } = createVaultPlaces(vault, places, "Alex");
    expect(created).toEqual(["Me.md", "Admin/Cases/AGENTS.md"]);
    expect(paths(places)).toEqual([]);
  });

  test("a complete vault gets no file", () => {
    completeVault();
    expect(createVaultPlaces(vault, defaultLifePlaces, "Alex")).toEqual({ created: [], failed: [] });
  });
});

describe("vaultFoldersHint", () => {
  test("names each essential place, so the setup offers to remove only the others", () => {
    for (const word of [".eva", "Projects", "About me", ...lifeKinds]) expect(vaultFoldersHint).toContain(word);
  });
});
