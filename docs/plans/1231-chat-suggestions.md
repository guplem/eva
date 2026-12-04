# Plan: message suggestions on the empty New chat page (#1231)

## Goal

The New chat page and the home page without widgets show up to 5 suggestions. A tap fills the message box and sends nothing. The person edits the list in Settings.

## Decisions

- **Storage:** a vault setting `chatSuggestions`, a list of up to 5 texts, or null for the defaults. Source: AGENTS.md, "The person's settings live in the vault".
- **Defaults:** 5 practical prompts in English, in `src/frontends/web/client/new-chat.ts`. A default list in the code, not in the stored file, so a later change of a default reaches each person who never edited the list.
- **Reset:** "Use the usual suggestions" saves null.
- **Fill:** the text goes after the typed text, in a new paragraph (`textAfterTyped`, the pattern of a widget's text). The box takes the focus. The box names no source: the person tapped the text.
- **Edit button:** a pencil button after the cards opens Settings > Personalize > Chat suggestions. A card with one field for each suggestion, a remove button for each, an add button and a reset button. Pattern: `LifePlacesCard` and `ComposerMenuCard`.
- **Home page:** the same list and the same fill (AGENTS.md: one pattern on every page). The fact question card still sends its answer.
- **Card look:** one line of text with a chat icon. A custom suggestion has no detail line, so no card has one.
- **Live:** the key is live, so a save shows at once, with no restart.

## Gaps

None open. Each choice above follows a rule or a pattern in the code.
