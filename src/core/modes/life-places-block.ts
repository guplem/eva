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

function holdsNotes(vaultPath: string, folder: string): boolean {
  try {
    return lstatSync(join(vaultPath, folder)).isDirectory() && childFolders(join(vaultPath, folder)).length > 0;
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
    if (holdsNotes(vaultPath, defaultLifePlaces[kind]))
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
          "Never move the notes by yourself. Offer to move them with `git mv`, and move them only after the person says yes.",
        ]),
    "",
  ].join("\n");
}
