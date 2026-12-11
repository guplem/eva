/**
 * The places of the vault that Eva's code reads (#1183): `.eva/`, `Projects/`, the About me note and
 * the folder of each Life kind. When one is missing, its feature shows nothing with no word, so Eva
 * warns until the vault is complete, and offers to create each place.
 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../../shared/files.ts";
import { lifeKinds, lifeKindPlaces, type LifeKind } from "../../shared/life-kinds.ts";
import { olderLifeKindPlaceOf, type LifePlaces } from "../../shared/life-places.ts";
import type { MissingVaultPlace, PlacesCreated, VaultPlaceKey } from "../../shared/vault-places.ts";
import { vaultTemplateFiles } from "./vault-template.ts";
import { newestStructureVersion, readVaultStructure, vaultStructurePath } from "./vault-structure.ts";

/**
 * The vault structure version that brought each place. A vault below it waits for the upgrade that
 * creates the place, so the place is not essential yet. Give a new fixed place the version of its
 * upgrade: an Eva update must not warn every old vault, and never adds a `Life/` folder by itself.
 */
const placeSince: Readonly<Record<VaultPlaceKey, number>> = {
  eva: 1,
  projects: 1,
  aboutMe: 1,
  cases: 3,
  people: 3,
  // Version 3 brought Life/Objects. Version 9 made it Life/Inventory. Below 9, Eva never writes the newest
  // Inventory rules into an older structure, so the v9 upgrade finds no half-built folder.
  inventory: 9,
  pets: 3,
  periods: 3,
};

/** The one file of `.eva/` that every chat needs. Eva writes other files there by herself. */
const assistantRules = ".eva/assistant.md";

/**
 * The version that the check uses. A vault with none of Eva's records had no Eva yet, so it gets
 * the whole layout. A vault with one follows its structure record, or version 2. An older hub left
 * `.eva/migrations.json` before the structure record existed.
 */
function checkedVersion(vaultPath: string): number {
  const records = [assistantRules, ".eva/migrations.json"].map((path) => join(vaultPath, path));
  const hadEva = [...records, vaultStructurePath(vaultPath)].some((path) => existsSync(path));
  return hadEva ? readVaultStructure(vaultPath) : newestStructureVersion;
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function kindPresent(vaultPath: string, places: LifePlaces, kind: LifeKind): boolean {
  if (isFolder(join(vaultPath, places[kind]))) return true;
  // A vault that waits for its upgrade keeps the kind at its older folder, such as Life/Objects.
  const older = olderLifeKindPlaceOf(places, kind);
  return older !== undefined && isFolder(join(vaultPath, older.folder));
}

/** The essential places that the vault lacks, `.eva/` and `Projects/` first. An empty list: the vault is complete. */
export function missingVaultPlaces(vaultPath: string, places: LifePlaces): MissingVaultPlace[] {
  const version = checkedVersion(vaultPath);
  const missing: MissingVaultPlace[] = [];
  if (!isFile(join(vaultPath, assistantRules))) missing.push({ key: "eva", path: ".eva/", movable: false });
  if (!isFolder(join(vaultPath, "Projects"))) missing.push({ key: "projects", path: "Projects/", movable: false });
  if (!isFile(join(vaultPath, places.aboutMe))) missing.push({ key: "aboutMe", path: places.aboutMe, movable: true });
  for (const kind of lifeKinds)
    if (!kindPresent(vaultPath, places, kind)) missing.push({ key: kind, path: `${places[kind]}/`, movable: true });
  return missing.filter((place) => version >= placeSince[place.key]);
}

/** The person's name for a new About me note, when nobody gave one. The web setup uses the same. */
export const unnamedOwner = "the owner";

/**
 * The rules file of a kind, for its folder. A moved folder gets its own path in the text, so an
 * agent that reads only this file files each note at the right place.
 */
function kindRules(template: Readonly<Record<string, string>>, places: LifePlaces, kind: LifeKind): string {
  const folder = lifeKindPlaces[kind].folder;
  return (template[`${folder}/AGENTS.md`] ?? "").replaceAll(`${folder}/`, `${places[kind]}/`);
}

/**
 * Writes what a new vault has for each missing place: the rules file of a folder, as git keeps no
 * empty folder, the template note of About me, and Eva's own files of `.eva/`. It never overwrites a
 * file. Returns the files that it wrote and the files that it could not write, from the vault root.
 * The caller commits them.
 */
export function createVaultPlaces(vaultPath: string, places: LifePlaces, name: string): PlacesCreated {
  const missing = missingVaultPlaces(vaultPath, places);
  const template = vaultTemplateFiles({ name, notesLanguage: "English", topics: [] });
  const files: [string, string][] = [];
  for (const place of missing) {
    if (place.key === "eva") {
      files.push([assistantRules, template[assistantRules] ?? ""]);
      files.push([".eva/.claude-plugin/plugin.json", template[".eva/.claude-plugin/plugin.json"] ?? ""]);
      // As in a new vault: the frozen migration would grow the new short rules. A record that exists
      // stays, and the runner still runs each migration that it does not list. No structure record:
      // a vault without one reads as version 2, so Eva offers the upgrade instead of hiding it.
      files.push([".eva/migrations.json", template[".eva/migrations.json"] ?? ""]);
    } else if (place.key === "projects") files.push(["Projects/AGENTS.md", template["Projects/AGENTS.md"] ?? ""]);
    else if (place.key === "aboutMe") files.push([places.aboutMe, template["Life/About me.md"] ?? ""]);
    else files.push([`${places[place.key]}/AGENTS.md`, kindRules(template, places, place.key)]);
  }
  const created: string[] = [];
  const failed: string[] = [];
  for (const [path, text] of files) {
    const target = join(vaultPath, path);
    if (existsSync(target)) {
      // A folder where the About me note must be: the place stays missing, so the result says why.
      if (!isFile(target)) failed.push(path);
      continue;
    }
    try {
      writeFileAtomic(target, text);
      created.push(path);
    } catch {
      // A file where a folder must be, or a locked file: the other places still come, and the warning stays.
      failed.push(path);
    }
  }
  return { created, failed };
}
