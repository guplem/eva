/**
 * The vault paths in a plain text, such as a note of a case or a value of its front matter (#911).
 * A path of a Life entity links to its page, but only when it names a known entity: a name holds
 * spaces, so only the real names tell where it ends. Any other path under a root folder links to
 * the Files page when its end is sure. Each link comes from a parsed path, never from markup.
 */
import { lifeKinds, type LifeKind, type LifeKindPlace } from "../../../../shared/life-kinds.ts";
import {
  defaultLifePlaces,
  lifeKindPlacesOf,
  olderLifeKindPlaceOf,
  type LifePlaces,
} from "../../../../shared/life-places.ts";
import { fileAddressOf } from "../files/file-paths.ts";
import { lifeAddressOf } from "../life/life-routes.ts";

/** A piece of a text. A piece with `href` names a vault path, kept in `title`. */
export interface VaultTextPart {
  readonly text: string;
  readonly href?: string;
  readonly title?: string;
}

/** The ids of the entities of each kind that the page knows. A kind that is missing links nothing. */
export type KnownLifeIds = Partial<Readonly<Record<LifeKind, readonly string[]>>>;

/** The root folders of the vault template. A path under another folder is too likely to be code. */
const rootFolders = ["Life", "Projects", "Principles", "Methods", "Toolbox", "Library"];

/** Everything that depends on where the person keeps the Life kinds (#1182). */
interface Tables {
  readonly placeByFolder: ReadonlyMap<string, readonly [LifeKind, LifeKindPlace]>;
  readonly kindByFolder: ReadonlyMap<string, LifeKind>;
  readonly kindFolders: string;
  /** The folders of two names or more: a path that prose seldom holds. */
  readonly pathFolders: string;
  readonly rootPattern: RegExp;
  readonly kindPattern: RegExp;
  readonly filePattern: RegExp;
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** A path ends at the end of the text, at a space, a mark, or a dot or colon that ends a sentence. */
const end = String.raw`(?=$|[\s,;()<>"'\`]|[.:](?:\s|$))`;

function tablesFor(lifePlaces: LifePlaces): Tables {
  const kindPlaces = lifeKindPlacesOf(lifePlaces);
  // Each place of a kind, the older one of a vault that waits for its upgrade too (#940).
  const places: (readonly [LifeKind, LifeKindPlace])[] = lifeKinds.flatMap((kind) =>
    [kindPlaces[kind], olderLifeKindPlaceOf(lifePlaces, kind)].flatMap((place) =>
      place === undefined ? [] : [[kind, place] as const],
    ),
  );
  const placeByFolder = new Map<string, readonly [LifeKind, LifeKindPlace]>(
    places.map((entry) => [entry[1].folder, entry]),
  );
  const kindByFolder = new Map<string, LifeKind>([...placeByFolder].map(([folder, [kind]]) => [folder, kind]));
  const kindFolders = [...kindByFolder.keys()].map(escaped).join("|");
  // A kind that the person moved can live under a folder that is no root of the template.
  const rootNames = [...new Set([...rootFolders, ...places.map(([, place]) => place.folder.split("/")[0] ?? "")])];
  const roots = rootNames.map(escaped).join("|");
  return {
    placeByFolder,
    kindByFolder,
    kindFolders,
    pathFolders: [...kindByFolder.keys()]
      .filter((folder) => folder.includes("/"))
      .map(escaped)
      .join("|"),
    // The start of a vault path: a root folder after a space or a mark, never inside a word or another path.
    rootPattern: new RegExp(String.raw`(?<![\w/.-])(?:${roots})\/`, "g"),
    // The folder of a Life kind.
    kindPattern: new RegExp(String.raw`^(${kindFolders})\/`),
    // A path whose end is sure: a file name with an extension, which can hold spaces, or a path with no space.
    filePattern: new RegExp(
      String.raw`^(?:(?:${roots})\/(?:(?!\s(?:${roots})\/)[^,;()\n<>"'\`])*?\.[A-Za-z0-9]{1,8}${end}|(?:${roots})\/[^\s,;()<>"'\`]*[^\s,;()<>"'\`.:/]\/?${end})`,
    ),
  };
}

let tables = tablesFor(defaultLifePlaces);

/**
 * Tells the module where the person keeps the Life kinds, from the settings. The links of a text
 * follow the places from then on.
 */
export function setLifePlaces(lifePlaces: LifePlaces): void {
  tables = tablesFor(lifePlaces);
}

/** A letter, a digit or a joining mark: an id that a word goes on after is not the id. */
const wordGoesOn = /^[\p{L}\p{N}_-]/u;

/** The longest known id that the text starts with and that ends where a word ends. */
function knownIdAt(rest: string, ids: readonly string[]): string | null {
  let found: string | null = null;
  for (const id of ids) {
    if (id === "" || !rest.startsWith(id) || wordGoesOn.test(rest.slice(id.length))) continue;
    if (found === null || id.length > found.length) found = id;
  }
  return found;
}

/** The link that starts at the front of `text`, and its length, or null. */
function linkAt(text: string, known: KnownLifeIds): { readonly part: VaultTextPart; readonly length: number } | null {
  const file = (): { readonly part: VaultTextPart; readonly length: number } | null => {
    const path = tables.filePattern.exec(text)?.[0];
    if (path === undefined) return null;
    return { part: { text: path, href: fileAddressOf(path.replace(/\/$/, "")), title: path }, length: path.length };
  };
  const folder = tables.kindPattern.exec(text);
  const place = tables.placeByFolder.get(folder?.[1] ?? "");
  if (folder === null || place === undefined) return file();
  const [kind, { mainFile: main }] = place;
  const rest = text.slice(folder[0].length);
  const id = knownIdAt(rest, known[kind] ?? []);
  if (id === null) return null;
  const after = rest.slice(id.length);
  const mainFile = `/${main}`;
  // Another file beside the main file opens in Files.
  if (after.startsWith("/") && !after.startsWith(mainFile)) return file();
  const length = folder[0].length + id.length + (after.startsWith(mainFile) ? mainFile.length : 0);
  const path = text.slice(0, length);
  return { part: { text: id, href: lifeAddressOf(kind, id), title: path }, length };
}

/** The text with each vault path whose end is sure as a link. */
export function vaultTextParts(text: string, known: KnownLifeIds = {}): VaultTextPart[] {
  const parts: VaultTextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(tables.rootPattern)) {
    // A match inside a path that is already a link adds nothing.
    if (match.index < last) continue;
    const link = linkAt(text.slice(match.index), known);
    if (link === null) continue;
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    parts.push(link.part);
    last = match.index + link.length;
  }
  if (last < text.length || parts.length === 0) parts.push({ text: text.slice(last) });
  return parts;
}

/** Each Life kind that the text names a path of, in the order of `lifeKinds`, so a page loads only their ids. */
export function lifeKindsNamed(text: string): LifeKind[] {
  const named = new Set(
    [...text.matchAll(new RegExp(String.raw`(?<![\w/])(${tables.kindFolders})\/`, "g"))].map((match) =>
      tables.kindByFolder.get(match[1] ?? ""),
    ),
  );
  return lifeKinds.filter((kind) => named.has(kind));
}

/**
 * The text with each Life path as the name of its folder, for a card: a card holds no link, and it
 * knows no ids, so a path ends where the value or the sentence ends, as a relation or an owner does.
 */
export function withEntityNames(text: string): string {
  // A folder of one name, such as `Cases`, would also match ordinary prose, so only a path of two names or more counts.
  if (tables.pathFolders === "") return text;
  return text.replace(
    new RegExp(
      String.raw`(?<![\w/])(?:${tables.pathFolders})\/([^,;()\n/]+?)(?:\/[^,;()\n/]+\.md|\/)?(?=$|[,;()\n]|\.(?:\s|$))`,
      "g",
    ),
    (_path, id: string) => id.trim(),
  );
}
