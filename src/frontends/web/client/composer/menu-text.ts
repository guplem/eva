/** The items of the message box menu, and where a saved prompt goes in the typed text (issue 661). */
import type { ComposerMenuItems } from "../api/api.ts";
import type { MenuItem } from "../ui/Menu.tsx";

export interface Selection {
  readonly start: number;
  readonly end: number;
}

/** The text with `inserted` in place of the selection, and the cursor just after it. */
export function insertedText(
  text: string,
  selection: Selection,
  inserted: string,
): { readonly text: string; readonly cursor: number } {
  const end = Math.min(selection.end, text.length);
  const start = Math.min(selection.start, end);
  return { text: text.slice(0, start) + inserted + text.slice(end), cursor: start + inserted.length };
}

export interface ComposerMenuChoices {
  /** False for an empty box: a text action has nothing to rewrite. */
  readonly canRewrite: boolean;
  readonly onAction: (name: string) => void;
  readonly onPrompt: (text: string) => void;
}

export function composerMenuItems(items: ComposerMenuItems, choices: ComposerMenuChoices): MenuItem[] {
  return [
    // Each item has its own icon, so its name lines up with the sources above it, such as Camera (#1314).
    ...items.textActions.map((action) => ({
      group: "Text actions",
      icon: "wand" as const,
      label: action.name,
      disabled: !choices.canRewrite,
      ...(choices.canRewrite ? {} : { hint: "Type first" }),
      onChoose: () => choices.onAction(action.name),
    })),
    ...items.savedPrompts.map((prompt) => ({
      group: "Saved prompts",
      icon: "clipboard" as const,
      label: prompt.name,
      onChoose: () => choices.onPrompt(prompt.text),
    })),
  ];
}
