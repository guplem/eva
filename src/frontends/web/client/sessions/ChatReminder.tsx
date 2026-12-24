/** "Remind me later" of a chat (#1521): it archives the chat, and the chat comes back at the chosen time. */
import { useCallback, useState, type ReactElement } from "react";
import { api, type ChatFacts } from "../api/api.ts";
import { useEscape } from "../ui/back-layer-hook.ts";
import { dialogBackdropClass } from "../ui/Dialog.tsx";
import { exitFade } from "../ui/exit-fade.ts";
import { ButtonSpinner } from "../ui/Loading.tsx";
import type { MenuItem } from "../ui/Menu.tsx";
import { useShowError } from "../ui/show-error.ts";
import { dateTimeValue, reminderChoices, timeFromValue, tomorrowMorning } from "./chat-reminders.ts";

/** The heading of the choices. It says what the item does with the chat. */
const choicesHeading = "Archive this chat until";

/**
 * The menu item with its choices, and the dialog of a custom time. Draw `dialog` once, beside the menus.
 * `onDone` gets the changed chat.
 */
export function useRemindItem(onDone: (chat: ChatFacts) => Promise<void>): {
  readonly item: (chat: ChatFacts) => MenuItem;
  readonly dialog: ReactElement | null;
} {
  const showError = useShowError();
  const [asking, setAsking] = useState<ChatFacts | null>(null);
  const close = useCallback(() => setAsking(null), []);
  const remind = async (chat: ChatFacts, at: Date): Promise<void> => {
    await onDone(await api.archive(chat.id, true, at.toISOString()));
  };
  return {
    item: (chat) => ({
      label: "Remind me later",
      icon: "clock",
      onChoose: () => undefined,
      items: [
        ...reminderChoices(new Date()).map(({ label, hint, at }) => ({
          label,
          hint,
          group: choicesHeading,
          onChoose: () => {
            remind(chat, at).catch((caught: unknown) => showError(caught));
          },
        })),
        { label: "Pick a date and time", icon: "calendar", onChoose: () => setAsking(chat) },
      ],
    }),
    dialog:
      asking === null ? null : (
        <ReminderDialog key={asking.id} chat={asking} onSave={(at) => remind(asking, at)} onClose={close} />
      ),
  };
}

/** Asks for the date and the time. A chat that waits already starts with its own time. */
function ReminderDialog({
  chat,
  onSave,
  onClose,
}: {
  readonly chat: ChatFacts;
  readonly onSave: (at: Date) => Promise<void>;
  readonly onClose: () => void;
}): ReactElement {
  const showError = useShowError();
  const [value, setValue] = useState(() =>
    dateTimeValue(chat.remindAt === null ? tomorrowMorning(new Date()) : new Date(chat.remindAt)),
  );
  const [saving, setSaving] = useState(false);
  const at = timeFromValue(value);
  useEscape(onClose, saving);

  const save = async (): Promise<void> => {
    if (saving || at === null) return;
    setSaving(true);
    try {
      await onSave(at);
      onClose();
    } catch (caught) {
      // The dialog stays open, so the person can pick another time.
      showError(caught);
      setSaving(false);
    }
  };

  return (
    <div ref={exitFade} className={dialogBackdropClass("sheet-backdrop")}>
      <div className="sheet-box" role="dialog" aria-modal="true" aria-label="Remind me later">
        <h2>Remind me later</h2>
        <form
          className="sheet-form"
          // Eva refuses a time that passed, with her own words. The browser's words follow another language.
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label>
            {choicesHeading}
            <input
              type="datetime-local"
              value={value}
              min={dateTimeValue(new Date())}
              autoFocus
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
          <p className="field-hint">The chat comes back to your list at this time, with a notification.</p>
          <div className="sheet-actions">
            <button type="submit" className="primary" aria-busy={saving} disabled={saving || at === null}>
              {saving && <ButtonSpinner />}
              Save
            </button>
            <span className="spacer" />
            <button type="button" onClick={onClose} disabled={saving}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
