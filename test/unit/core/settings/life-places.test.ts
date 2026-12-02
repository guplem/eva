import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readLifePlaces } from "../../../../src/core/settings/life-places.ts";
import { discoverLifeEntities } from "../../../../src/core/life/life-catalog.ts";
import { findPinnedFiles } from "../../../../src/core/modes/pinned-files.ts";
import { lifePlacesBlock } from "../../../../src/core/modes/life-places-block.ts";
import { aboutMeFileOf, readAboutMe } from "../../../../src/core/vault/about-me.ts";
import { setClosedAboutMe } from "../../../../src/core/widgets/widget-places.ts";
import { defaultAboutMeFile, defaultLifePlaces } from "../../../../src/shared/life-places.ts";
import { answerData, placeOf, type OpenApprovedPath } from "../../../../src/core/widgets/widget-data.ts";
import { defaultPlace } from "../../../../src/core/widgets/widget-defaults.ts";
import { applySettingsChange, sharedSettingKeys, withVaultSettings } from "../../../../src/core/settings/settings.ts";
import { defaultConfig } from "../../../../src/core/settings/home.ts";

let vault: string;

function write(path: string, text: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), text);
}

function setPlaces(places: Record<string, string>): void {
  write(".eva/settings/settings.json", JSON.stringify({ lifePlaces: places }));
}

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-places-"));
});
afterEach(() => {
  setClosedAboutMe(defaultAboutMeFile);
  rmSync(vault, { recursive: true, force: true });
});

describe("the places of the About me note and the Life kinds (#1182)", () => {
  test("a vault that sets nothing keeps the default places", () => {
    expect(readLifePlaces(vault)).toEqual(defaultLifePlaces);
    write(".eva/settings/settings.json", "{ not json");
    expect(readLifePlaces(vault)).toEqual(defaultLifePlaces);
  });

  test("the setting is a vault setting, with a default and a check", () => {
    expect(sharedSettingKeys).toContain("lifePlaces");
    expect(defaultConfig.lifePlaces).toEqual(defaultLifePlaces);
    expect(applySettingsChange(defaultConfig, { lifePlaces: { cases: "Matters/" } }).lifePlaces.cases).toBe("Matters");
    expect(() => applySettingsChange(defaultConfig, { lifePlaces: { cases: "Projects/x" } })).toThrow();
    expect(() => applySettingsChange(defaultConfig, { lifePlaces: { aboutMe: "Life/me.txt" } })).toThrow();
  });

  test("the life pages and the pinned block read the new place, and not the old one", () => {
    write("Life/Cases/2026-01-01-old/Case.md", "# Old\n");
    write("Matters/2026-01-02-new/Case.md", "---\npinned: summary\nsummary: A new case\n---\n# New\n");
    setPlaces({ cases: "Matters" });
    expect(discoverLifeEntities(vault, "cases").map((entity) => entity.id)).toEqual(["2026-01-02-new"]);
    expect(findPinnedFiles(vault, { oldForm: false }).entities.map((file) => file.path)).toEqual([
      "Matters/2026-01-02-new/Case.md",
    ]);
  });

  test("the About me note is read at its new place", () => {
    write("Me/About.md", "---\nname: Alex\n---\n");
    write("Life/About me.md", "---\nname: Old\n---\n");
    setPlaces({ aboutMe: "Me/About.md" });
    expect(aboutMeFileOf(vault)).toBe("Me/About.md");
    expect(readAboutMe(vault).name).toBe("Alex");
  });

  test("a change of the file shows at once", () => {
    setPlaces({ cases: "Matters" });
    expect(readLifePlaces(vault).cases).toBe("Matters");
    setPlaces({ cases: "Other things" });
    expect(readLifePlaces(vault).cases).toBe("Other things");
  });

  test("the block names each place, and offers a move only when the old place holds notes", () => {
    setPlaces({ cases: "Matters" });
    const places = readLifePlaces(vault);
    const clean = lifePlacesBlock(vault, places);
    expect(clean).toContain("- Life kind cases: `Matters/`");
    expect(clean).toContain("- The About me note, the person's basic facts: `Life/About me.md`");
    expect(clean).not.toContain("git mv");
    // The map line shows also when the old folder is empty.
    expect(clean).toContain("fix the map");
    expect(lifePlacesBlock(vault, defaultLifePlaces)).not.toContain("fix the map");
    write("Life/Cases/2026-01-01-old/Case.md", "# Old\n");
    const left = lifePlacesBlock(vault, places);
    expect(left).toContain("`Life/Cases/` still holds notes. Its place is `Matters/`.");
    expect(left).toContain("Offer to move them with `git mv`");
    expect(left).toContain("Move them only after the person says yes");
  });

  test("the offer ignores a child that is the new place, and counts the rules file of the old folder", () => {
    setPlaces({ cases: "Life/Cases/Open" });
    write("Life/Cases/Open/2026-01-01-new/Case.md", "# New\n");
    expect(lifePlacesBlock(vault, readLifePlaces(vault))).not.toContain("still holds notes");
    write("Life/Cases/AGENTS.md", "# Rules\n");
    expect(lifePlacesBlock(vault, readLifePlaces(vault))).toContain("`Life/Cases/` still holds notes");
  });

  test("a set of places that clashes does not drop the other settings of the vault", () => {
    write(".eva/settings/settings.json", JSON.stringify({ language: "Spanish", lifePlaces: { cases: "Life/People" } }));
    const loaded = withVaultSettings({ ...defaultConfig, vaultPath: vault });
    expect(loaded.problem).toBeNull();
    expect(loaded.config.language).toBe("Spanish");
    expect(loaded.config.lifePlaces).toEqual(defaultLifePlaces);
  });

  test("a widget never reaches the About me note at its new place", () => {
    write("Me/About.md", "# About\n");
    setPlaces({ aboutMe: "Me/About.md" });
    expect(placeOf(vault, "Me/About.md")).toBeNull();
    expect(placeOf(vault, "Me")).toBe("folder");
    expect(defaultPlace(vault, "Me/about.md")).toBeNull();
    const approved = { type: "folder", path: "Me" } as OpenApprovedPath;
    expect(answerData(vault, approved, "About.md", "GET", null).status).toBe(404);
    expect(
      answerData(vault, approved, "About.md", "PUT", { body: "x", contentType: "text/plain" } as never).status,
    ).toBe(404);
  });
});
