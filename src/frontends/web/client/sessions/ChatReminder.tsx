/** "Remind me later" of a chat or a branch (#1521): it archives it, and it comes back at the chosen time. */
import { useState, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { api } from "../api/api.ts";
import { useEscape } from "../ui/back-layer-hook.ts";
import { dialogBackdropClass } from "../ui/Dialog.tsx";
import { exitFade } from "../ui/exit-fade.ts";
import { ButtonSpinner } from "../ui/Loading.tsx";
import type { MenuItem } from "../ui/Menu.tsx";
import { useShowError } from "../ui/show-error.ts";
import type { ArchiveTarget } from "./chat-list.ts";
import { dateTimeValue, reminderChoices, timeFromValue, tomorrowMorning } from "./chat-reminders.ts";

/** The heading of the choices. It says what the item does, and to what. */
function choicesHeading(target: ArchiveTarget): string {
  return `Archive this ${target.onlyBranch ? "fork" : "chat"} until`;
}

/** Runs after the archive changed. `archived` false: the chat or the branch came back. */
export type ArchiveDone = (target: ArchiveTarget, archived: boolean) => Promise<void>;

/**
 * The menu item with its choices, and the dialog of a custom time. Draw `dialog` once, beside the menus.
 * `onDone` runs after the change. `focusBack` gives the focus back to the opener after the dialog closes.
 */
export function useRemindItem(
  onDone: ArchiveDone,
  focusBack: (target: ArchiveTarget) => void,
): {
  readonly item: (target: ArchiveTarget) => MenuItem;
  readonly dialog: ReactElement | null;
} {
  const showError = useShowError();
  const [asking, setAsking] = useState<ArchiveTarget | null>(null);
  const archiveUntil = async (target: ArchiveTarget, at: Date): Promise<void> => {
    await api.archive(target.sessionId, true, { remindAt: at.toISOString(), onlyBranch: target.onlyBranch });
  };
  return {
    item: (target) => ({
      label: "Remind me later",
      icon: "clock",
      onChoose: () => undefined,
      items: [
        ...reminderChoices(new Date()).map(({ label, hint, at }) => ({
          label,
          hint,
          group: choicesHeading(target),
          onChoose: () => {
            archiveUntil(target, at)
              .then(() => onDone(target, true))
              .catch((caught: unknown) => showError(caught));
          },
        })),
        { label: "Pick a date and time", icon: "calendar", onChoose: () => setAsking(target) },
      ],
    }),
    dialog:
      asking === null ? null : (
        <ReminderDialog
          key={asking.sessionId}
          target={asking}
          onSave={async (at) => {
            await archiveUntil(asking, at);
            // The dialog has a history entry of its own. It must go before `onDone` changes the address of the page.
            flushSync(() => setAsking(null));
            focusBack(asking);
            await onDone(asking, true);
          }}
          onClose={() => {
            flushSync(() => setAsking(null));
            focusBack(asking);
          }}
        />
      ),
  };
}

/** Asks for the date and the time. A chat that waits already starts with its own time. */
function ReminderDialog({
  target,
  onSave,
  onClose,
}: {
  readonly target: ArchiveTarget;
  /** Saves the time, and closes the dialog when it saved. */
  readonly onSave: (at: Date) => Promise<void>;
  readonly onClose: () => void;
}): ReactElement {
  const showError = useShowError();
  const [value, setValue] = useState(() =>
    dateTimeValue(target.remindAt === null ? tomorrowMorning(new Date()) : new Date(target.remindAt)),
  );
  const [saving, setSaving] = useState(false);
  const at = timeFromValue(value);
  useEscape(onClose, saving);

  const save = async (): Promise<void> => {
    if (saving || at === null) return;
    setSaving(true);
    try {
      await onSave(at);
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
            {choicesHeading(target)}
            <input
              type="datetime-local"
              value={value}
              min={dateTimeValue(new Date())}
              autoFocus
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
          <p className="field-hint">
            The {target.onlyBranch ? "fork" : "chat"} comes back to your list at this time, with a notification.
          </p>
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
