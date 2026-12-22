/**
 * The message suggestions of an empty chat (#1231). The person adds, edits and removes them. The list lives in the
 * vault, so each device shows the same one.
 */
import { useEffect, useId, useState, type ReactElement } from "react";
import { maxChatSuggestionLength, maxChatSuggestions } from "../../../../shared/chat-suggestions.ts";
import { Icon } from "../ui/icons.tsx";
import { cleanSuggestions, defaultChatSuggestions, suggestions } from "../new-chat/new-chat.ts";
import { SaveButton } from "../ui/SaveButton.tsx";
import { Card, type SettingsContext } from "./SettingsParts.tsx";
import { useLeaveGuard } from "../ui/UnsavedChangesDialog.tsx";

/** A text as the form edits it. The key keeps the focus in its field when a field above it goes. */
interface Row {
  readonly key: number;
  readonly text: string;
}

function rowsOf(texts: readonly string[]): readonly Row[] {
  return texts.map((text, key) => ({ key, text }));
}

// The form trims each text, as the core does. So it compares trimmed texts: the trailing space of a default, such as
// "Note this down: ", is no change (#1402).
const usual = cleanSuggestions(defaultChatSuggestions);

function sameTexts(one: readonly string[], other: readonly string[]): boolean {
  return one.length === other.length && one.every((text, index) => text === other[index]);
}

export function ChatSuggestionsCard({ context }: { readonly context: SettingsContext }): ReactElement {
  const saved = context.settings.config.chatSuggestions;
  const shown = cleanSuggestions(suggestions(saved));
  const [rows, setRows] = useState<readonly Row[]>(() => rowsOf(shown));
  const [nextKey, setNextKey] = useState(shown.length);
  const cleaned = cleanSuggestions(rows.map((row) => row.text));
  const changed = !sameTexts(cleaned, shown);
  const full = rows.length >= maxChatSuggestions;
  const id = useId();
  // What to focus after the next render: a new row, so the person types at once, or Add after a removal, as the
  // button goes with its row. After the render, Add is on, so it takes the focus.
  const [focusTarget, setFocusTarget] = useState<number | "add" | null>(null);
  useEffect(() => {
    if (focusTarget === null) return;
    document.getElementById(`${id}-${String(focusTarget)}`)?.focus();
    setFocusTarget(null);
  }, [focusTarget, id]);

  // A null list follows the defaults, so a later change of a default reaches this person too.
  const save = (): Promise<boolean> => context.saveNow({ chatSuggestions: sameTexts(cleaned, usual) ? null : cleaned });
  useLeaveGuard(changed, save);

  return (
    <Card
      item="chat-suggestions"
      title="Chat suggestions"
      description={`A new chat shows these, up to ${String(maxChatSuggestions)}. A tap puts the text in the message box, and you send it.`}
    >
      {rows.map((row, index) => (
        <div className="inline-form" key={row.key}>
          <label className="field grow">
            <span className="field-label">Suggestion {index + 1}</span>
            <input
              value={row.text}
              id={`${id}-${String(row.key)}`}
              maxLength={maxChatSuggestionLength}
              onChange={(event) =>
                setRows(rows.map((each) => (each.key === row.key ? { ...each, text: event.target.value } : each)))
              }
            />
          </label>
          <button
            className="ghost"
            aria-label={`Remove suggestion ${String(index + 1)}`}
            onClick={() => {
              setRows(rows.filter((each) => each.key !== row.key));
              setFocusTarget("add");
            }}
          >
            <Icon name="trash" />
          </button>
        </div>
      ))}
      <div className="button-row">
        <button
          className="ghost"
          id={`${id}-add`}
          disabled={full}
          onClick={() => {
            setRows([...rows, { key: nextKey, text: "" }]);
            setNextKey(nextKey + 1);
            setFocusTarget(nextKey);
          }}
        >
          <Icon name="plus" />
          Add a suggestion
        </button>
      </div>
      <div className="save-bar">
        <SaveButton className="primary" disabled={!changed} onSave={save}>
          Save the list
        </SaveButton>
        <button
          disabled={sameTexts(cleaned, usual)}
          onClick={() => {
            setRows(rowsOf(usual));
            setNextKey(usual.length);
          }}
        >
          Use the usual ones
        </button>
      </div>
    </Card>
  );
}
