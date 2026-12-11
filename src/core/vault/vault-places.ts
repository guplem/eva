/**
 * The places of the vault that Eva's code reads (#1183): `.eva/`, `Projects/`, the About me note and
 * the folder of each Life kind. When one is missing, its feature shows nothing with no word, so Eva
 * warns until the vault is complete, and offers to create each place.
 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../../shared/files.ts";
import { lifeKinds, lifeKindPlaces, type LifeKind } from "../../shared/life-kinds.ts";
import { olderLifeKindPlaceOf, type LifePlaceKey, type LifePlaces } from "../../shared/life-places.ts";
import { vaultTemplateFiles } from "./vault-template.ts";
import { newestStructureVersion, readVaultStructure, vaultStructurePath } from "./vault-structure.ts";

export type VaultPlaceKey = "eva" | "projects" | LifePlaceKey;

export interface MissingVaultPlace {
  readonly key: VaultPlaceKey;
  /** From the vault root. A folder ends with `/`. */
  readonly path: string;
  /** The person can choose another location for it in Settings (#1182). */
  readonly movable: boolean;
}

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
  inventory: 3,
  pets: 3,
  periods: 3,
};

/** The one file of `.eva/` that every chat needs. Eva writes other files there by herself. */
const assistantRules = ".eva/assistant.md";

/** The version that the check uses. A vault that no Eva set up gets the whole layout. */
function checkedVersion(vaultPath: string): number {
  return existsSync(join(vaultPath, assistantRules)) ? readVaultStructure(vaultPath) : newestStructureVersion;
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

export interface PlacesCreated {
  readonly created: readonly string[];
  readonly failed: readonly string[];
}

/** The person's name for a new About me note, when nobody gave one. The web setup uses the same. */
export const unnamedOwner = "the owner";

/**
 * Writes what a new vault has for each missing place: the rules file of a folder, as git keeps no
 * empty folder, the template note of About me, and Eva's own files of `.eva/`. It never overwrites a
 * file. Returns the files that it wrote and the files that it could not write, from the vault root.
 * The caller commits them.
 */
export function createVaultPlaces(vaultPath: string, places: LifePlaces, name: string): PlacesCreated {
  const missing = missingVaultPlaces(vaultPath, places);
  // Read before any write: the new assistant.md would change the version that the check uses.
  const firstEva =
    !existsSync(join(vaultPath, ".eva", "migrations.json")) && !existsSync(vaultStructurePath(vaultPath));
  const template = vaultTemplateFiles({ name, notesLanguage: "English", topics: [] });
  const files: [string, string][] = [];
  for (const place of missing) {
    if (place.key === "eva") {
      files.push([assistantRules, template[assistantRules] ?? ""]);
      files.push([".eva/.claude-plugin/plugin.json", template[".eva/.claude-plugin/plugin.json"] ?? ""]);
      // A vault that no Eva ran on starts as a new vault: the newest structure, and the migration that
      // a new vault skips. An older vault keeps its records, so no upgrade or migration hides.
      if (firstEva)
        for (const path of [".eva/vault-structure.json", ".eva/migrations.json", ".eva/schedules.json"])
          files.push([path, template[path] ?? ""]);
    } else if (place.key === "projects") files.push(["Projects/AGENTS.md", template["Projects/AGENTS.md"] ?? ""]);
    else if (place.key === "aboutMe") files.push([places.aboutMe, template["Life/About me.md"] ?? ""]);
    else
      files.push([`${places[place.key]}/AGENTS.md`, template[`${lifeKindPlaces[place.key].folder}/AGENTS.md`] ?? ""]);
  }
  const created: string[] = [];
  const failed: string[] = [];
  for (const [path, text] of files) {
    const target = join(vaultPath, path);
    if (existsSync(target)) continue;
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

/**
 * The line that each new Assistant chat gets while a place is missing. The base prompt says what to
 * do with it. Eva builds it once per chat, so the prompt cache holds (lesson 40).
 */
export function vaultPlacesPromptLine(missing: readonly MissingVaultPlace[]): string | null {
  if (missing.length === 0) return null;
  return `[Vault places missing: ${missing.map((place) => place.path).join(", ")}. Run \`eva vault-places create\` when the person agrees.]`;
}

/** What "Create them" did: the files that it wrote, the ones that it could not, and the places still missing. */
export interface VaultPlacesResult extends PlacesCreated {
  readonly missing: readonly MissingVaultPlace[];
}

/** The result in words, for a chat, the terminal and Telegram. */
export function describeVaultPlaces(result: VaultPlacesResult): string {
  return [
    result.created.length === 0 ? "Eva created no file." : `Eva created ${result.created.join(", ")}.`,
    result.failed.length === 0
      ? ""
      : `Eva could not write ${result.failed.join(", ")}: a file may be in the way, or another program may lock the folder.`,
    result.missing.length === 0
      ? "The vault has every place that Eva needs."
      : `Still missing: ${result.missing.map((place) => place.path).join(", ")}.`,
  ]
    .filter((part) => part !== "")
    .join(" ");
}
