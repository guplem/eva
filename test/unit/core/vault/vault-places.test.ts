import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  createVaultPlaces,
  describeVaultPlaces,
  missingVaultPlaces,
  vaultPlacesPromptLine,
} from "../../../../src/core/vault/vault-places.ts";
import { vaultTemplateFiles } from "../../../../src/core/vault/vault-template.ts";
import { newestStructureVersion } from "../../../../src/core/vault/vault-structure.ts";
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

  test("a place that a newer structure brings is not essential before the vault upgrade", () => {
    // A vault from before the record follows version 2, which had no Life kind folders.
    write(".eva/assistant.md");
    mkdirSync(join(vault, "Projects"));
    write("Life/About me.md");
    expect(paths()).toEqual([]);
    write(".eva/vault-structure.json", JSON.stringify({ version: 3 }));
    expect(paths()).toContain("Life/Cases/");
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
    expect(JSON.parse(readFileSync(join(vault, ".eva", "vault-structure.json"), "utf-8"))).toEqual({
      version: newestStructureVersion,
    });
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

describe("vaultPlacesPromptLine", () => {
  test("a complete vault gets no line", () => {
    expect(vaultPlacesPromptLine([])).toBeNull();
  });

  test("names the missing places and the command that creates them", () => {
    expect(
      vaultPlacesPromptLine([
        { key: "projects", path: "Projects/", movable: false },
        { key: "cases", path: "Life/Cases/", movable: true },
      ]),
    ).toBe("[Vault places missing: Projects/, Life/Cases/. Run `eva vault-places create` when the person agrees.]");
  });
});

describe("describeVaultPlaces", () => {
  test("says what Eva created, and that the vault is complete", () => {
    expect(describeVaultPlaces({ created: ["Projects/AGENTS.md"], failed: [], missing: [] })).toBe(
      "Eva created Projects/AGENTS.md. The vault has every place that Eva needs.",
    );
  });

  test("names what Eva could not write, and what is still missing", () => {
    const text = describeVaultPlaces({
      created: [],
      failed: ["Projects/AGENTS.md"],
      missing: [{ key: "projects", path: "Projects/", movable: false }],
    });
    expect(text).toStartWith("Eva created no file. Eva could not write Projects/AGENTS.md");
    expect(text).toEndWith("Still missing: Projects/.");
  });
});
