/**
 * The prompts that ship with Eva for her standard work (#1418). A Thing of Eva names one with the header key
 * `standard`, which marks where its body came from. The body is the whole prompt that runs (#1442): the person reads
 * and edits it in the vault. The template alignment brings each new text here into the body, and asks first when the
 * person changed it (`template-alignment.ts`).
 */
import morningBriefing from "./morning-briefing.md" with { type: "text" };

/** The name of the standard morning briefing (D14), as the header key `standard` holds it. */
const morningBriefingName = "morning-briefing";

/** The text of each standard prompt, by the name that the header key `standard` holds. */
export const standardPrompts: Readonly<Record<string, string>> = {
  [morningBriefingName]: morningBriefing.trim(),
};

/** The standard prompt with this name, or null for a name that this Eva does not know. */
export function standardPromptOf(name: string): string | null {
  return Object.hasOwn(standardPrompts, name) ? (standardPrompts[name] ?? null) : null;
}
