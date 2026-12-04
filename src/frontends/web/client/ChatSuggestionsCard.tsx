/**
 * The message suggestions of an empty chat (#1231). The person adds, edits and removes them. The list lives in the
 * vault, so each device shows the same one.
 */
import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { maxChatSuggestionLength, maxChatSuggestions } from "../../../shared/chat-suggestions.ts";
import { Icon } from "./icons.tsx";
import { cleanSuggestions, defaultChatSuggestions, suggestions } from "./new-chat.ts";
import { SaveButton } from "./SaveButton.tsx";
import { Card, type SettingsContext } from "./SettingsParts.tsx";
import { useLeaveGuard } from "./UnsavedChangesDialog.tsx";

/** A text as the form edits it. The key keeps the focus in its field when a field above it goes. */
interface Row {
  readonly key: number;
  readonly text: string;
}

function rowsOf(texts: readonly string[]): readonly Row[] {
  return texts.map((text, key) => ({ key, text }));
}

function sameTexts(one: readonly string[], other: readonly string[]): boolean {
  return one.length === other.length && one.every((text, index) => text === other[index]);
}

export function ChatSuggestionsCard({ context }: { readonly context: SettingsContext }): ReactElement {
  const saved = context.settings.config.chatSuggestions;
  const shown = suggestions(saved);
  const [rows, setRows] = useState<readonly Row[]>(() => rowsOf(shown));
  const [nextKey, setNextKey] = useState(shown.length);
  const cleaned = cleanSuggestions(rows.map((row) => row.text));
  const changed = !sameTexts(cleaned, shown);
  const full = rows.length >= maxChatSuggestions;
  const id = useId();
  const addButton = useRef<HTMLButtonElement>(null);
  // The row to focus after the next render: a new row, so the person types at once.
  const [focusKey, setFocusKey] = useState<number | null>(null);
  useEffect(() => {
    if (focusKey === null) return;
    document.getElementById(`${id}-${String(focusKey)}`)?.focus();
    setFocusKey(null);
  }, [focusKey, id]);

  // A null list follows the defaults, so a later change of a default reaches this person too.
  const save = (): Promise<boolean> =>
    context.saveNow({ chatSuggestions: sameTexts(cleaned, defaultChatSuggestions) ? null : cleaned });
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
              // The button goes with its row, so the focus goes to Add instead of the page.
              addButton.current?.focus();
            }}
          >
            <Icon name="trash" />
          </button>
        </div>
      ))}
      <div className="button-row">
        <button
          className="ghost"
          ref={addButton}
          disabled={full}
          onClick={() => {
            setRows([...rows, { key: nextKey, text: "" }]);
            setNextKey(nextKey + 1);
            setFocusKey(nextKey);
          }}
        >
          <Icon name="plus" />
          Add a suggestion
        </button>
      </div>
      <div className="save-bar">
        <SaveButton className="primary" disabled={!changed} onSave={save}>
          Save
        </SaveButton>
        <button
          disabled={sameTexts(cleaned, defaultChatSuggestions)}
          onClick={() => {
            setRows(rowsOf(defaultChatSuggestions));
            setNextKey(defaultChatSuggestions.length);
          }}
        >
          Use the usual ones
        </button>
      </div>
    </Card>
  );
}
