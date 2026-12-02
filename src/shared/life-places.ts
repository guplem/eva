/**
 * Where the About me note and each Life kind live in the vault (#1182). The person can move them.
 * `.eva/` and `Projects/` stay fixed. Every default is the path that Eva used before the setting.
 */
import { lifeKinds, lifeKindPlaces, olderLifeKindPlaces, type LifeKind, type LifeKindPlace } from "./life-kinds.ts";

export interface LifePlaces {
  /** The About me note: a Markdown file, from the vault root. */
  readonly aboutMe: string;
  /** The folder of each kind, from the vault root. */
  readonly cases: string;
  readonly people: string;
  readonly inventory: string;
  readonly pets: string;
  readonly periods: string;
}

export const defaultAboutMeFile = "Life/About me.md";

export const defaultLifePlaces: LifePlaces = {
  aboutMe: defaultAboutMeFile,
  cases: lifeKindPlaces.cases.folder,
  people: lifeKindPlaces.people.folder,
  inventory: lifeKindPlaces.inventory.folder,
  pets: lifeKindPlaces.pets.folder,
  periods: lifeKindPlaces.periods.folder,
};

export const lifePlaceKeys = ["aboutMe", ...lifeKinds] as const satisfies readonly (keyof LifePlaces)[];
export type LifePlaceKey = (typeof lifePlaceKeys)[number];

/** The folders that Eva keeps at fixed paths, so no place may be inside them. */
const fixedRoots = [".eva", "Projects", ".git"];

/** A path with `/` between names, no empty name, no `.` or `..`, and no control character. Null when it is not one. */
export function cleanVaultPath(text: string): string | null {
  const path = text.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (path === "" || path.startsWith("/") || /^[A-Za-z]:/.test(path)) return null;
  const names = path.split("/");
  const bad = names.some(
    (name) =>
      name.trim() === "" ||
      name === "." ||
      name === ".." ||
      // Windows reads `foo.` and `foo ` as `foo`, so two places could be one folder.
      name.endsWith(".") ||
      name.endsWith(" ") ||
      /\p{Cc}/u.test(name) ||
      /[<>:"|?*]/.test(name),
  );
  return bad ? null : path;
}

const same = (first: string, second: string): boolean => first.toLowerCase() === second.toLowerCase();

/** True when `path` is `folder` or inside it. Case does not count: Windows and macOS ignore it. */
function isInside(path: string, folder: string): boolean {
  const lower = path.toLowerCase();
  const prefix = folder.toLowerCase();
  return lower === prefix || lower.startsWith(`${prefix}/`);
}

function insideFixedRoot(path: string): boolean {
  return fixedRoots.some((root) => isInside(path, root));
}

/** One sentence that names the first problem of the places, or null when they are right. */
export function lifePlacesProblem(places: LifePlaces): string | null {
  const about = cleanVaultPath(places.aboutMe);
  if (about === null || about !== places.aboutMe)
    return "The About me note must be a path inside the vault, such as Life/About me.md.";
  if (!/\.md$/i.test(about)) return "The About me note must be a Markdown file, with the name ending in .md.";
  if (insideFixedRoot(about)) return "The About me note cannot be inside .eva, .git or Projects.";
  // Eva writes the last location into this note, and a vault upgrade replaces the rules files.
  if (/(^|\/)(agents|readme|claude)\.md$/i.test(about))
    return "The About me note cannot be AGENTS.md, README.md or CLAUDE.md.";
  for (const kind of lifeKinds) {
    const folder = cleanVaultPath(places[kind]);
    if (folder === null || folder !== places[kind])
      return `The folder of ${kind} must be a folder inside the vault, such as ${defaultLifePlaces[kind]}.`;
    if (insideFixedRoot(folder)) return `The folder of ${kind} cannot be inside .eva, .git or Projects.`;
    // Linux keeps `life/cases` and `Life/Cases` apart, but Windows and macOS do not: a vault would break on them.
    if (same(folder, defaultLifePlaces[kind]) && folder !== defaultLifePlaces[kind])
      return `The folder of ${kind} differs from ${defaultLifePlaces[kind]} only in letter case. Use another name, or the usual one.`;
    if (isInside(about, folder)) return `The About me note cannot be inside the folder of ${kind}.`;
    // A vault that waits for its upgrade keeps a kind at an older folder, such as Life/Objects. No other kind may use it.
    for (const [older, place] of Object.entries(olderLifeKindPlaces))
      if (older !== kind && isInside(folder, place.folder))
        return `The folder of ${kind} cannot be inside ${place.folder}, the older folder of ${older}.`;
    for (const other of lifeKinds) {
      if (other === kind) continue;
      if (isInside(places[other], folder))
        return `The folder of ${other} cannot be the same as, or inside, the folder of ${kind}.`;
    }
  }
  return null;
}

/** The places, with each bad or missing one at its default. Reads a stored value tolerantly. */
export function lifePlacesFrom(value: unknown): LifePlaces {
  const given = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const picked = Object.fromEntries(
    lifePlaceKeys.map((key) => {
      const text = given[key];
      const clean = typeof text === "string" ? cleanVaultPath(text) : null;
      return [key, clean ?? defaultLifePlaces[key]];
    }),
  ) as unknown as LifePlaces;
  // A set that clashes as a whole is not used: a half-read set could send a note to the wrong folder.
  return lifePlacesProblem(picked) === null ? picked : defaultLifePlaces;
}

/** The place of each kind: the folder from the person's setting, and the fixed name of the main file. */
export function lifeKindPlacesOf(places: LifePlaces): Readonly<Record<LifeKind, LifeKindPlace>> {
  return Object.fromEntries(
    lifeKinds.map((kind) => [kind, { folder: places[kind], mainFile: lifeKindPlaces[kind].mainFile }]),
  ) as Record<LifeKind, LifeKindPlace>;
}

/**
 * The older place of a kind, for a vault that waits for its upgrade. Once the person moves the kind,
 * Eva reads only the new place (#1182).
 */
export function olderLifeKindPlaceOf(places: LifePlaces, kind: LifeKind): LifeKindPlace | undefined {
  return same(places[kind], defaultLifePlaces[kind]) ? olderLifeKindPlaces[kind] : undefined;
}

/** The kinds that the person moved away from their default folder. */
export function movedLifeKinds(places: LifePlaces): LifeKind[] {
  return lifeKinds.filter((kind) => !same(places[kind], defaultLifePlaces[kind]));
}

export function aboutMeMoved(places: LifePlaces): boolean {
  return !same(places.aboutMe, defaultAboutMeFile);
}
