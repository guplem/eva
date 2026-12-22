import { useEffect, useMemo, useState, type ReactElement } from "react";
import { noteShown, sentKey, takeShown } from "./shown-messages.ts";
import {
  sentFiles,
  senderName,
  deliveryState,
  deliveryWords,
  type DeliveryState,
  type PendingMessage,
} from "./conversation-parts.ts";
import { outbox } from "../composer/page-outbox.ts";
import { FileChips } from "../composer/FileChips.tsx";
import { Icon } from "../ui/icons.tsx";
import { RawText } from "../text/RawText.tsx";
import { RawToggle } from "./RawToggle.tsx";

/**
 * Where a sent message is on its way to Eva, with the person's actions on it: an unsent one (#945),
 * or one that waits behind her running turn (#1341).
 */
interface Delivery {
  readonly state: DeliveryState;
  readonly reason: string | null;
  /** True once a try failed. A first try shows its state only when it is slow. */
  readonly retried: boolean;
  readonly onRetry: () => void;
  readonly onEdit: () => void;
  readonly onCancel: () => void;
}

/** The actions on a message that Eva has not started on, by its id. */
export interface DeliveryActions {
  readonly edit: (id: string) => void;
  readonly cancel: (id: string) => void;
}

export function deliveryOf(message: PendingMessage, queued: boolean, actions: DeliveryActions): Delivery | null {
  const { id } = message;
  const state = deliveryState(message.state, queued);
  if (id === undefined || state === null) return null;
  return {
    state,
    reason: message.reason ?? null,
    retried: message.retried ?? false,
    onRetry: () => outbox.retry(id),
    onEdit: () => actions.edit(id),
    onCancel: () => actions.cancel(id),
  };
}

/** The person's message. A voice note is text too: the person read and fixed it in the box. */
export function UserMessage({
  text,
  fromEva = false,
  turnKey,
  delivery = null,
}: {
  readonly text: string;
  /** Eva sent it, such as a project work result. */
  readonly fromEva?: boolean;
  /** The key of its turn, so a pick in the branch map can scroll to it. */
  readonly turnKey?: string | undefined;
  /** The state of a message that Eva does not have yet, or null. */
  readonly delivery?: Delivery | null;
}): ReactElement {
  // A sent message gets a new bubble up to three times: on the chat's own page, in the running turn, and in the stored
  // turn. The person saw it already, so each new bubble takes the place of the last one with no fade (#1053).
  const [settled] = useState(() => takeShown(sentKey(text)));
  // Only a stored turn has a key. A bubble without one waits for the bubble that takes its place.
  const waits = turnKey === undefined;
  useEffect(() => {
    if (waits) noteShown(sentKey(text));
  }, [waits, text]);
  // The note of each sent file tells the agent where it is. The person sees the file itself (#1302).
  const shown = useMemo(() => sentFiles(text), [text]);
  const [raw, setRaw] = useState(false);
  return (
    <div className={`msg me${delivery === null ? "" : ` ${delivery.state}`}`} data-turn={turnKey}>
      <div className={`message user${settled ? " settled" : ""}`}>
        <div className="who">{senderName(fromEva)}</div>
        {raw ? <RawText path="message.md" text={shown.text} wrap className="message-raw" /> : shown.text}
        <FileChips files={shown.files} />
        {/* After the text, so a screen reader reads the message first. A bubble that waits for its stored copy has no
            switch: the copy takes its place, as a live answer gets its actions only once it is stored. */}
        {!waits && shown.text !== "" && (
          <RawToggle raw={raw} onToggle={() => setRaw((on) => !on)} className="user-raw-toggle" />
        )}
      </div>
      {delivery !== null && <DeliveryLine delivery={delivery} />}
    </div>
  );
}

/** The state line under an unsent message. The state shows with an icon and a word, not with colour alone. */
function DeliveryLine({ delivery }: { readonly delivery: Delivery }): ReactElement {
  const { state, reason } = delivery;
  return (
    <div className={`delivery ${state}${delivery.retried ? "" : " first-try"}`} role="status">
      <Icon name={state === "sending" || state === "queued" ? "clock" : "alert"} />
      <span>{deliveryWords(state, reason)}</span>
      {(state === "failed" || state === "queued") && (
        <span className="delivery-actions">
          {state === "failed" && (
            <button className="ghost" onClick={delivery.onRetry}>
              <Icon name="restart" />
              Try again
            </button>
          )}
          <button className="ghost" onClick={delivery.onEdit}>
            <Icon name="pen" />
            Edit
          </button>
          {state === "queued" && (
            <button className="ghost" onClick={delivery.onCancel}>
              <Icon name="x" />
              Cancel
            </button>
          )}
        </span>
      )}
    </div>
  );
}
