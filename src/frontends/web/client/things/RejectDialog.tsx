import { useState, type ReactElement } from "react";
import type { ThingDetails } from "../../../../core/things/thing-requests.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { ProgressBar } from "../ui/Loading.tsx";
import { draftOf, formOf, rejectionReasons, type RejectionReason, type ThingDraft } from "./thing-form.ts";
import type { Problem, ThingChangeBody } from "./thing-change.ts";
import { ActionButton } from "./ActionButton.tsx";
import {
  DurationField,
  ImportanceField,
  NeedsField,
  FrequencyField,
  ScheduleField,
  DependenciesField,
} from "./ThingFields.tsx";

/** The reasons of the original rejection page. A reason changes one part of the Thing, and the Thing is rejected. */
export function RejectDialog({
  details,
  busy,
  problem,
  onClose,
  run,
}: {
  readonly details: ThingDetails;
  readonly busy: string | null;
  readonly problem: Problem;
  readonly onClose: () => void;
  readonly run: (name: string, change: ThingChangeBody) => Promise<boolean>;
}): ReactElement {
  const { thing } = details;
  const [reason, setReason] = useState<RejectionReason | null>(null);
  const [draft, setDraft] = useState<ThingDraft>(() => draftOf(thing));
  const field: Readonly<Record<Exclude<RejectionReason, "status">, ReactElement>> = {
    need: <NeedsField draft={draft} details={details} onChange={setDraft} />,
    dependency: <DependenciesField draft={draft} details={details} onChange={setDraft} />,
    time: <DurationField draft={draft} onChange={setDraft} />,
    schedule: <ScheduleField draft={draft} onChange={setDraft} />,
    frequency: <FrequencyField draft={draft} onChange={setDraft} />,
    importance: <ImportanceField draft={draft} onChange={setDraft} />,
  };
  return (
    <Dialog
      label={`Reject ${thing.name ?? "this Thing"}`}
      onClose={onClose}
      closeLabel="Cancel"
      closeDisabled={busy !== null}
    >
      <h2>Why not now?</h2>
      <p className="field-hint">
        Eva rejects the Thing for now, and it comes back later. When it is the active Thing, it stops being active.
      </p>
      <div className="thing-reasons" role="group" aria-label="Reason">
        {rejectionReasons.map((each) => (
          <div key={each.value} className="thing-reason">
            <button
              type="button"
              aria-expanded={reason === each.value}
              className="thing-reason-head"
              onClick={() => {
                setReason(each.value);
                setDraft(draftOf(thing));
              }}
            >
              <strong>{each.title}</strong>
              <span>{each.hint}</span>
            </button>
            {reason === each.value && each.value !== "status" && (
              <div className="thing-reason-body">{field[each.value]}</div>
            )}
            {reason === each.value && each.value === "status" && (
              <div className="thing-reason-body button-row">
                <ActionButton
                  name="complete"
                  busy={busy}
                  icon="check"
                  className="primary"
                  onClick={() => run("complete", { action: "complete" })}
                >
                  Complete
                </ActionButton>
                <ActionButton
                  name="delete"
                  busy={busy}
                  icon="trash"
                  className="danger"
                  onClick={() => run("delete", { action: "delete" })}
                >
                  Delete
                </ActionButton>
              </div>
            )}
          </div>
        ))}
      </div>
      {problem !== null && (
        <div role="alert" className="callout danger">
          {problem.text}
        </div>
      )}
      {reason !== null && reason !== "status" && (
        <div className="button-row">
          <ActionButton
            name="reject"
            busy={busy}
            icon="x"
            className="primary"
            onClick={() => run("reject", { action: "reject", form: formOf(thing, draft) })}
          >
            Reject
          </ActionButton>
        </div>
      )}
      {busy !== null && <ProgressBar label="Eva changes the Thing." />}
    </Dialog>
  );
}
