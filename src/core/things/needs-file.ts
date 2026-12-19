/**
 * The personal list of Needs (D5): `Needs.md`, one list item for each Need, `- **Name**: sentence.`. A Need is a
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
    const match = itemPattern.exec(line);
    const name = (match?.[1] ?? match?.[2] ?? "").trim();
    if (name === "" || findNeed(needs, name) !== undefined) continue;
    needs.push({ name, sentence: (match?.[3] ?? "").trim() });
  }
  return needs;
}

export function needsText(needs: readonly Need[]): string {
  const items = needs.map((need) => `- **${need.name}**${need.sentence === "" ? "" : `: ${need.sentence}`}`);
  return [
    "# Needs",
    "",
    "The conditions that I meet or not at a moment. A Thing that names a Need waits until I meet it.",
    "",
    ...items,
    "",
  ].join("\n");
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
