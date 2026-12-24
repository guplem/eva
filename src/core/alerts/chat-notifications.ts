/**
 * Turns the events of the chats into notifications for the person's devices (#360): Eva is done,
 * a schedule's work is done, an approval waits, or a chat came back with a reminder. A person who left the page learns that Eva
 * needs them.
 */
import type { MessageOrigin, SessionEvent } from "../../shared/events.ts";
import { extractFileMarkers } from "../../shared/file-markers.ts";
import { plainLine } from "../../shared/plain-line.ts";
import type { SessionRecord } from "../sessions/session-store.ts";

/** What a device can get. Each device picks its own kinds. `alerts` are Eva's problem alerts. */
export const notificationKinds = ["replies", "schedules", "approvals", "alerts"] as const;

export type NotificationKind = (typeof notificationKinds)[number];

export interface ChatNotification {
  readonly kind: Exclude<NotificationKind, "alerts">;
  readonly sessionId: string;
  /**
   * A new notification with the same key replaces the old one on the device. The answer and the
   * approval of a chat share it, so the answer replaces an approval that is no longer open.
   */
  readonly key: string;
  readonly title: string;
  readonly body: string;
}

export interface ChatNotificationsOptions {
  /** The chat's title, or null when the chat is gone. */
  readonly chatOf: (sessionId: string) => Pick<SessionRecord, "title"> | null;
  readonly onNotification: (notification: ChatNotification) => void;
}

/**
 * The chat whose page in view holds the push back, or null when any page in view holds it back.
 * The person who reads another chat still wants to know that this one has an answer (#614). An
 * approval shows as a notice on every page of the app, so a push would only say it twice.
 */
export function holdingChat(notification: ChatNotification): string | null {
  return notification.kind === "approvals" ? null : notification.sessionId;
}

/** The words of a reminder (#1521). The title of the notification names the chat. */
const chatIsBack = "You asked for a reminder. This chat is back in your list.";

/** A lock screen shows about two lines. */
const maxBodyLength = 160;

export class ChatNotifications {
  private readonly options: ChatNotificationsOptions;
  /**
   * Who sent the last message of each chat. A follow-up turn of the mode and a retry have no
   * message of their own, so the origin stays until the next message.
   */
  private readonly origins: Map<string, MessageOrigin>;
  /** The newest text of the chat's current run of turns. */
  private readonly lastTexts: Map<string, string>;
  /** How the last turn ended: the body of the notification that the chat sends when it is free. */
  private readonly endings: Map<string, string>;
  /** The project chats that report back to another chat: the report is the notification. */
  private readonly reportingChats: Set<string>;
  /** The scheduled runs that wait for their end, with the push that the run will send, once known. */
  private readonly heldRuns: Map<string, { kind: ChatNotification["kind"]; body: string } | null>;

  constructor(options: ChatNotificationsOptions) {
    this.options = options;
    this.origins = new Map();
    this.lastTexts = new Map();
    this.endings = new Map();
    this.reportingChats = new Set();
    this.heldRuns = new Map();
  }

  handle(event: SessionEvent): void {
    const { sessionId } = event;
    switch (event.kind) {
      case "message_received":
        // Eva's own message, such as a project chat's report or a retry, carries on the run of the last person.
        if (event.origin !== "eva" || !this.origins.has(sessionId)) this.origins.set(sessionId, event.origin);
        return;
      case "text": {
        // A block of file markers only adds no words, so the text before it stays the body.
        const shown = extractFileMarkers(event.text).text;
        if (shown !== "") this.lastTexts.set(sessionId, shown);
        return;
      }
      case "approval_needed":
        // The summary of a question request is its first question.
        this.send(
          sessionId,
          "approvals",
          event.questions === undefined
            ? `Eva waits for your approval: ${event.summary}`
            : event.questions.length === 1
              ? `Eva has a question: ${event.summary}`
              : `Eva has ${String(event.questions.length)} questions: ${event.summary}`,
        );
        return;
      case "turn_finished":
        // A lock screen shows plain text, so Markdown marks would show as they are (#1106). An
        // approval keeps its marks: they are part of the command that the person approves.
        this.endings.set(
          sessionId,
          plainLine(this.lastTexts.get(sessionId) ?? "", maxBodyLength * 4) || "Eva finished.",
        );
        return;
      case "turn_failed":
        this.endings.set(sessionId, `Eva could not finish: ${event.reason}`);
        return;
      case "project_work_started":
        this.reportingChats.add(event.projectSessionId);
        return;
      case "session_archived":
        // The person asked for it, so it comes for a chat of Telegram too (#1521).
        if (event.remindedBranchId !== undefined)
          this.notify(sessionId, "schedules", chatIsBack, event.remindedBranchId);
        return;
      case "session_deleted":
        this.forget(sessionId);
        this.origins.delete(sessionId);
        this.reportingChats.delete(sessionId);
        this.heldRuns.delete(sessionId);
        return;
      default:
        return;
    }
  }

  /**
   * The chat is free again. Only now Eva is done: a turn end can still have a follow-up turn of
   * the mode after it. A run that the person stopped sends nothing: they know already.
   */
  idle(sessionId: string, state: { readonly stopped: boolean }): void {
    const ending = this.endings.get(sessionId);
    this.forget(sessionId);
    // The project chat's report reaches the chat that asked, as a turn there: one notification is enough.
    // The mark goes first, also after a stop, so it never silences a later run of the person's own.
    const reports = this.reportingChats.delete(sessionId);
    if (ending === undefined || state.stopped || reports) return;
    const kind = this.origins.get(sessionId) === "schedule" ? "schedules" : "replies";
    // A scheduled run may end quiet, so its push waits for the scheduler's word (#687).
    if (this.heldRuns.has(sessionId)) {
      this.heldRuns.set(sessionId, { kind, body: ending });
      return;
    }
    this.send(sessionId, kind, ending);
  }

  /** A scheduled run starts in this chat: its push waits for `endRun`. */
  holdRun(sessionId: string): void {
    this.heldRuns.set(sessionId, null);
  }

  /** The scheduled run is over. `deliver` false: a quiet run, so its push goes nowhere. */
  endRun(sessionId: string, deliver: boolean): void {
    const held = this.heldRuns.get(sessionId);
    this.heldRuns.delete(sessionId);
    if (deliver && held !== undefined && held !== null) this.send(sessionId, held.kind, held.body);
  }

  private forget(sessionId: string): void {
    this.lastTexts.delete(sessionId);
    this.endings.delete(sessionId);
  }

  private send(sessionId: string, kind: ChatNotification["kind"], body: string): void {
    // Telegram shows the answer and the approval of a turn that it started, so a push would ring twice.
    if (this.origins.get(sessionId) === "telegram") return;
    this.notify(sessionId, kind, body);
  }

  /** `branchId`: the branch that a tap opens. A device closes the notification when this branch has no unseen answer. */
  private notify(sessionId: string, kind: ChatNotification["kind"], body: string, branchId = sessionId): void {
    const chat = this.options.chatOf(sessionId);
    if (chat === null) return;
    this.options.onNotification({
      kind,
      sessionId: branchId,
      key: `chat:${branchId}`,
      title: chat.title.trim() === "" ? "Eva" : chat.title,
      body: shorten(body),
    });
  }
}

function shorten(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= maxBodyLength ? flat : `${flat.slice(0, maxBodyLength - 1).trimEnd()}…`;
}
