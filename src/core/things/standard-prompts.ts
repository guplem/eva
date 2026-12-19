/**
 * The prompts that ship with Eva for her standard work (#1418). A Thing of Eva names one with the header key
 * `standard`. The text lives here, not in the vault, so each Eva update brings its newest version to every person.
 */
import morningBriefing from "./morning-briefing.md" with { type: "text" };

/** The name of the standard morning briefing (D14), as the header key `standard` holds it. */
const morningBriefingName = "morning-briefing";

const standardPrompts: Readonly<Record<string, string>> = {
  [morningBriefingName]: morningBriefing.trim(),
};

/** The standard prompt with this name, or null for a name that this Eva does not know. */
export function standardPromptOf(name: string): string | null {
  return Object.hasOwn(standardPrompts, name) ? (standardPrompts[name] ?? null) : null;
}
