import type { Dispatch, SetStateAction } from "react";
import type { DeviceLoginEvent, DeviceLoginRequest, PendingApproval, SessionEvent } from "../api/api.ts";
import type { UnsentTextEvent } from "../../../../core/sessions/unsent-texts.ts";
import type { ThingsChangedEvent } from "../../../../core/things/things-changed.ts";
import { applyEvent, type LiveState } from "../api/live-state.ts";
import { unsentTexts } from "../composer/page-unsent-texts.ts";
import { pendingOf } from "../sessions/approvals.ts";
import { noticeThingsChanged } from "../things/things-changes.ts";
import { cueOfEvent, playCue } from "../ui/cues.ts";

/** Puts an event of Eva in the state of the page. */
export function receivePageEvent(
  event: SessionEvent | DeviceLoginEvent | UnsentTextEvent | ThingsChangedEvent,
  {
    setLive,
    setApprovals,
    setDeviceRequests,
    refreshSessions,
    recover,
  }: {
    readonly setLive: Dispatch<SetStateAction<LiveState>>;
    readonly setApprovals: Dispatch<SetStateAction<PendingApproval[]>>;
    readonly setDeviceRequests: Dispatch<SetStateAction<DeviceLoginRequest[]>>;
    readonly refreshSessions: () => Promise<void>;
    readonly recover: () => Promise<void>;
  },
): void {
  if (event.kind === "things_changed") {
    noticeThingsChanged();
    return;
  }
  if (event.kind === "unsent_text") {
    unsentTexts.receive(event);
    return;
  }
  if (event.kind === "device_login_request") {
    setDeviceRequests((current) => [...current.filter((entry) => entry.id !== event.request.id), event.request]);
    return;
  }
  if (event.kind === "device_login_settled") {
    setDeviceRequests((current) => current.filter((entry) => entry.id !== event.id));
    return;
  }
  setLive((state) => applyEvent(state, event));
  const cue = cueOfEvent(event);
  if (cue !== null) playCue(cue);
  if (event.kind === "approval_resolved") {
    setApprovals((current) => current.filter((approval) => approval.requestId !== event.requestId));
  } else if (event.kind === "approval_needed") {
    setApprovals((current) => [
      ...current.filter((approval) => approval.requestId !== event.requestId),
      pendingOf(event),
    ]);
  } else if (event.kind === "session_deleted") {
    // Another front end deleted a chat: the list drops it. A deleted branch moves its turns to its
    // heir, before a turn that may run there: read that turn's new place too (issue 1312).
    void (event.heirId === undefined ? refreshSessions() : recover());
  } else if (event.kind === "session_renamed" || event.kind === "fork_named") {
    // A rename can come from Telegram, the terminal or another device.
    void refreshSessions();
  } else if (event.kind === "page_pinned") {
    // A pin on another device, or a removed page that left each pin (#1130): the column follows the list.
    void refreshSessions();
  } else if (event.kind === "session_seen") {
    // The person read the chat here or on another device: the list drops its unread mark.
    void refreshSessions();
  } else if (event.kind === "session_archived") {
    // An archive on another device, or a new message that brought the chat back.
    void refreshSessions();
  } else if (event.kind === "session_model_changed") {
    // A scheduled run that ended, or a choice on another device: the header names the next model (#1260).
    void refreshSessions();
  } else if (event.kind === "session_closed") {
    // Eva reused the chat's clone: its page swaps the message box for a note.
    void refreshSessions();
  } else if (event.kind === "turn_finished" || event.kind === "turn_failed") {
    void refreshSessions();
  } else if (event.kind === "message_received") {
    // A turn starts. Its first step can come much later, and the list already says that the chat works.
    void refreshSessions();
  }
}
