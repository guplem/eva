/**
 * The block of the prompt that names where the About me note and each Life kind live (#1182). The
 * person can move them in Settings, so Eva builds the block from the setting at the start of each
 * chat, and the prompt cache holds (lesson 40).
 */
import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { lifeKinds, type LifeKind } from "../../shared/life-kinds.ts";
import { defaultLifePlaces, movedLifeKinds, aboutMeMoved, type LifePlaces } from "../../shared/life-places.ts";
import { childFolders } from "../files/bounded-reading.ts";

const kindWords: Readonly<Record<LifeKind, string>> = {
  cases: "cases",
  people: "people",
  inventory: "inventory",
  pets: "pets",
  periods: "periods",
};

/** True when the old folder holds a note folder. A child that is, or holds, the new place is no note. */
function holdsNotes(vaultPath: string, folder: string, newPlace: string): boolean {
  try {
    if (!lstatSync(join(vaultPath, folder)).isDirectory()) return false;
    const target = newPlace.toLowerCase();
    // The folder's own rules file stays behind when the notes move, so it counts as a note too.
    if (existsSync(join(vaultPath, folder, "AGENTS.md"))) return true;
    return childFolders(join(vaultPath, folder)).some((child) => {
      const path = `${folder}/${child}`.toLowerCase();
      return target !== path && !target.startsWith(`${path}/`);
    });
  } catch {
    return false;
  }
}

/** The places that the person moved and whose old place still holds notes, as the lines of the move offer. */
function leftBehind(vaultPath: string, places: LifePlaces): string[] {
  const lines: string[] = [];
  if (aboutMeMoved(places) && existsSync(join(vaultPath, defaultLifePlaces.aboutMe)))
    lines.push(
      `- The About me note: \`${defaultLifePlaces.aboutMe}\` still exists. Its place is \`${places.aboutMe}\`.`,
    );
  for (const kind of movedLifeKinds(places))
    if (holdsNotes(vaultPath, defaultLifePlaces[kind], places[kind]))
      lines.push(
        `- ${kindWords[kind]}: \`${defaultLifePlaces[kind]}/\` still holds notes. Its place is \`${places[kind]}/\`.`,
      );
  return lines;
}

export function lifePlacesBlock(vaultPath: string, places: LifePlaces): string {
  const old = leftBehind(vaultPath, places);
  return [
    "# Where the person keeps their notes",
    "",
    "Eva's code reads these places. Keep each at its path, and file each new note there. A skill or a rule that names one of them at another path means this one:",
    "",
    `- The About me note, the person's basic facts: \`${places.aboutMe}\``,
    ...lifeKinds.map((kind) => `- Life kind ${kind}: \`${places[kind]}/\``),
    ...(old.length === 0
      ? []
      : [
          "",
          "The person moved these places, and the old place still holds notes:",
          "",
          ...old,
          "",
          "Never move the notes by yourself. Offer to move them with `git mv`, with the `AGENTS.md` of the old folder, which holds its rules. Move them only after the person says yes, and never into a folder that exists: ask first.",
        ]),
    // The vault's own map may still name the usual places, also when the old folder is empty.
    ...(movedLifeKinds(places).length === 0 && !aboutMeMoved(places)
      ? []
      : [
          "",
          "The person moved a place. When the vault's `AGENTS.md` names the old one, fix the map and its line about the fixed places in the same turn.",
        ]),
    "",
  ].join("\n");
}
