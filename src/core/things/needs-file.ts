/**
 * The personal list of Needs (#1410): `Needs.md`, one list item for each Need, `- **Name**: sentence.`. A Need is a
 * condition that the person meets or not at a moment, such as "At home". Its name is its id for the engine.
 */
import { NeedDefinition } from "./engine/models.ts";

export const needsFileName = "Needs.md";

export interface Need {
  readonly name: string;
  /** One sentence that says when the Need is met. Empty when Eva added the Need and nobody wrote it yet. */
  readonly sentence: string;
}

const itemPattern = /^\s*[-*+]\s+(?:\*\*(.+?)\*\*|([^:]+?))\s*(?::\s*(.*?))?\s*$/u;

/** The Needs of the file, in its order. A line that is no list item is ignored. A repeated name counts once. */
export function parseNeeds(text: string): Need[] {
  const needs: Need[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const name = nameOfLine(line);
    if (name === null || findNeed(needs, name) !== undefined) continue;
    needs.push({ name, sentence: (itemPattern.exec(line)?.[3] ?? "").trim() });
  }
  return needs;
}

const itemLine = (need: Need): string => `- **${need.name}**${need.sentence === "" ? "" : `: ${need.sentence}`}`;

/** The name of the Need of a line, or null when the line is no list item. */
function nameOfLine(line: string): string | null {
  const match = itemPattern.exec(line);
  const name = (match?.[1] ?? match?.[2] ?? "").trim();
  return name === "" ? null : name;
}

/** The text of a new Needs file. */
const newNeedsText = (): string =>
  "# Needs\n\nThe conditions that I meet or not at a moment. A Thing that names a Need waits until I meet it.\n\n";

/**
 * [text] with [need] in it: its line changes when the list has the name, else a new line follows the last item.
 * Every other line stays, so the notes of the person are never lost.
 */
export function withNeed(text: string | null, need: Need): string {
  const lines = (text ?? newNeedsText()).replace(/\r\n/gu, "\n").split("\n");
  const index = lines.findIndex((line) => {
    const name = nameOfLine(line);
    return name !== null && findNeed([{ name, sentence: "" }], need.name) !== undefined;
  });
  if (index >= 0) lines[index] = itemLine(need);
  else {
    const last = lines.findLastIndex((line) => nameOfLine(line) !== null);
    const at = last >= 0 ? last + 1 : lines.at(-1) === "" ? lines.length - 1 : lines.length;
    lines.splice(at, 0, itemLine(need));
  }
  // A file with Windows line ends keeps them in every line.
  return lines.join(text?.includes("\r\n") === true ? "\r\n" : "\n");
}

/** [text] without the line of the Need with [name]. Every other line stays. */
export function withoutNeed(text: string, name: string): string {
  return text
    .split("\n")
    .filter((line) => {
      const found = nameOfLine(line);
      return found === null || findNeed([{ name: found, sentence: "" }], name) === undefined;
    })
    .join("\n");
}

/** The Need of [needs] with [name], matched as the original does: without case, spaces or accents. */
export function findNeed(needs: readonly Need[], name: string): Need | undefined {
  const key = NeedDefinition.normalizeForMatching(name);
  return needs.find((need) => NeedDefinition.normalizeForMatching(need.name) === key);
}

/** [name] as the list spells it, or [name] itself when the list does not have it. */
export function canonicalNeedName(needs: readonly Need[], name: string): string {
  return findNeed(needs, name)?.name ?? name;
}
