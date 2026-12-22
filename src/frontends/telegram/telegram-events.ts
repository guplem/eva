/**
 * Shows the events of the chats in Telegram: the blocks of an answer, the end of a turn, and the
 * messages of other front ends. Each event goes where its chat lives.
 */
import type { Eva } from "../../core/eva.ts";
import { chatKind } from "../../shared/chat-kind.ts";
import type { SessionEvent } from "../../shared/events.ts";
import { extractFileMarkers } from "../../shared/file-markers.ts";
import { reportText } from "../../shared/project-report.ts";
import type { TelegramApprovals } from "./telegram-approvals.ts";
import type { TelegramChats } from "./telegram-chats.ts";
import type { TelegramDrafts } from "./telegram-drafts.ts";
import type { TelegramEvaWork } from "./telegram-eva-work.ts";
import type { TelegramFiles } from "./telegram-files.ts";
import type { TelegramOutbox } from "./telegram-outbox.ts";
import { pageLine } from "./telegram-pages.ts";
import type { TelegramRename } from "./telegram-rename.ts";
import type { TelegramReplies } from "./telegram-replies.ts";
import type { TelegramSender } from "./telegram-sender.ts";
import { targetOf, type BotState } from "./telegram-state.ts";
import type { TelegramStop } from "./telegram-stop.ts";
import { closedChatText } from "./telegram-texts.ts";
import type { TelegramTyping } from "./telegram-typing.ts";
import type { TelegramUsageLines } from "./telegram-usage-lines.ts";

/** What the running turn of a chat already sent. */
interface AnswerState {
  readonly attached: Set<string>;
  /** Offered at the turn end, because a later block can still attach the same file. */
  readonly offered: Set<string>;
  /** A block showed a page (#1129): its one line goes at the turn end, so two pages give one line. */
  shown: boolean;
  /** The newest block made a sound. A tool call after it made it quiet, so the turn end must ring. */
  rang: boolean;
}

/** The end of a turn whose answer made no sound, so the phone still learns that Eva finished. */
const doneText = "Done.";

export interface TelegramEventsOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
  /** The bot's state, with the chat of each topic. */
  readonly state: BotState;
  readonly outbox: TelegramOutbox;
  readonly drafts: TelegramDrafts;
  readonly typing: TelegramTyping;
  readonly usage: TelegramUsageLines;
  readonly approvals: TelegramApprovals;
  readonly replies: TelegramReplies;
  readonly chats: TelegramChats;
  readonly evaWork: TelegramEvaWork;
  readonly files: TelegramFiles;
  readonly rename: TelegramRename;
  readonly stop: TelegramStop;
  /** The paired chat, or null before the pairing. */
  readonly pairedChat: () => number | null;
}

export class TelegramEvents {
  private readonly options: TelegramEventsOptions;
  /** The running turn of each chat. A file goes once per answer. */
  private readonly answers: Map<string, AnswerState>;
  /** The newest answer block of each chat, until the next event of its turn. */
  private readonly heldBlocks: Map<string, Extract<SessionEvent, { kind: "text" }>>;
  /** The chats whose topic opened during a turn, after its first blocks: they get the whole answer at the turn end. */
  private readonly lateTopics: Set<string>;
  /** The blocks of such a turn after its topic opened, for a turn end with no recorded answer. */
  private readonly pendingText: Map<string, string[]>;

  constructor(options: TelegramEventsOptions) {
    this.options = options;
    this.answers = new Map();
    this.heldBlocks = new Map();
    this.lateTopics = new Set();
    this.pendingText = new Map();
  }

  async onEvent(event: SessionEvent): Promise<void> {
    this.options.drafts.observe(event);
    // The messages hold finished blocks only: a growing message would hit the edit limits. The
    // live preview shows the pieces. A piece must never release a held block (issue 117).
    if (event.kind === "text_delta") return;
    if (event.kind === "turn_finished" || event.kind === "turn_failed") this.options.drafts.end(event.sessionId);
    // A draft call that still runs would show its preview over the answer or the card.
    if (event.kind === "turn_finished" || event.kind === "turn_failed" || event.kind === "approval_needed")
      void this.options.outbox.inOrder(event.sessionId, () => this.options.drafts.settled(event.sessionId));
    // Only the web app shows unread and archived chats, fork names, pinned pages and a model header. A mark can come during a turn, and
    // must not release a held block.
    if (
      event.kind === "session_seen" ||
      event.kind === "session_archived" ||
      event.kind === "fork_named" ||
      event.kind === "page_pinned" ||
      event.kind === "session_model_changed"
    )
      return;
    if (event.kind === "approval_resolved") {
      // A stopped turn ends at once, so "typing" must not come back for it.
      if (event.stopped !== true) this.options.typing.resume(event.sessionId);
      // After the card, which can still wait in the chat's order.
      await this.options.outbox.inOrder(event.sessionId, () => this.options.approvals.resolved(event));
      return;
    }
    // Eva waits for the person now, so the phone must not show that she works.
    if (event.kind === "approval_needed") this.options.typing.pause(event.sessionId);
    if (event.kind === "session_deleted") {
      await this.options.chats.forgetDeletedChat(event.sessionId, event.heirId);
      return;
    }
    if (event.kind === "project_work_started") {
      await this.options.chats.showProjectWork(event);
      return;
    }
    // A topic opens for this chat: its events wait, so the topic shows them in order.
    if (this.options.chats.wait(event)) return;
    await this.dispatch(event, null);
  }

  /** Shows one event of a chat where the chat lives. */
  async dispatch(event: SessionEvent, waitedAnswer: string | null): Promise<void> {
    // The engine sends the limit after the first answer text. The line waits for the turn end, so
    // it never releases a held block early, and the answer still rings the phone (issue #40).
    if (event.kind === "usage_limit") {
      this.options.usage.hold(event);
      return;
    }
    // The topic shows each message from `message_received`, so the whole message of the turn adds nothing.
    // A turn start must never release a held block. It waits with the other events while a topic
    // opens, so it ends the offer of the turn before it (#1128).
    if (event.kind === "turn_started") {
      // Only the newest answer offers replies, and none while a turn runs, as in the web app.
      void this.options.outbox.inOrder(event.sessionId, this.options.replies.withdraw(event.sessionId));
      return;
    }
    const target = targetOf(this.options.state, event.sessionId, this.options.pairedChat());
    if (target === null) {
      // A topic that opens later in this turn missed these blocks, so it shows the whole answer at the turn end.
      if (event.kind === "text") this.lateTopics.add(event.sessionId);
      if (event.kind === "turn_finished" || event.kind === "turn_failed") {
        this.lateTopics.delete(event.sessionId);
        // A run of Eva's work has no topic until its end, and a quiet run never gets one (#687).
        this.options.typing.stop(event.sessionId);
        // Never sent, so its warning key stays free for a chat in Telegram.
        this.options.usage.take(event.sessionId);
        this.options.stop.takeStopped(event.sessionId);
        this.answers.delete(event.sessionId);
        this.options.evaWork.forget(event.sessionId);
      }
      const chatId = this.options.pairedChat();
      // Every attached front end shows an approval, also for a chat that lives elsewhere.
      if (event.kind === "approval_needed" && chatId !== null) {
        const title = this.options.eva.sessions.list().find((session) => session.id === event.sessionId)?.title;
        // In the same order as its close, which then always finds the card.
        await this.options.outbox.inOrder(event.sessionId, () =>
          this.options.approvals.show(chatId, null, event, title ?? "another chat"),
        );
      }
      return;
    }
    // A block waits for the next event of its turn, which tells whether the answer goes on. Only
    // the block that ends the turn rings the phone, as the whole answer did before (issue #40).
    // A tool call follows its text at once, so the wait is short.
    const held = this.heldBlocks.get(event.sessionId);
    if (held !== undefined) {
      this.heldBlocks.delete(event.sessionId);
      const quiet = event.kind !== "turn_finished" && event.kind !== "turn_failed";
      void this.options.outbox.inOrder(event.sessionId, async () => {
        await this.sendBlock(target.chatId, target.topicId, held, quiet);
        this.options.drafts.sent(event.sessionId, held.messageId);
      });
    }
    switch (event.kind) {
      case "text":
        if (this.lateTopics.has(event.sessionId)) {
          this.pendingText.set(event.sessionId, [...(this.pendingText.get(event.sessionId) ?? []), event.text]);
        } else {
          this.heldBlocks.set(event.sessionId, event);
        }
        return;
      case "approval_needed":
        // In the chat's order, so the card never comes before the text that explains it.
        await this.options.outbox.inOrder(event.sessionId, () =>
          this.options.approvals.show(target.chatId, target.topicId, event, null),
        );
        return;
      case "message_received":
        // Its turn starts now, so Telegram shows that Eva works.
        this.options.typing.start(target.chatId, target.topicId, event.sessionId, event.origin === "schedule");
        // The web chat shows every message, so the topic shows the ones that Telegram did not send.
        // The prompt of a run of Eva's work stays out: the topic shows only its answer.
        if (event.origin === "telegram" || event.origin === "schedule") return;
        // In the chat's order: a long message goes in parts, and the answer must not come between them.
        await this.options.outbox.inOrder(event.sessionId, async () => {
          await this.options.sender.sendPlain(target.chatId, target.topicId, messageText(event));
        });
        return;
      case "history_lost":
        await this.options.outbox.inOrder(event.sessionId, async () => {
          await this.options.sender.send(target.chatId, target.topicId, "The earlier history of this chat is lost.");
        });
        return;
      case "session_closed":
        await this.options.outbox.inOrder(event.sessionId, async () => {
          await this.options.sender.send(target.chatId, target.topicId, closedChatText);
        });
        return;
      case "notice":
        // Plain text: a reason from the system, such as a path, is no Markdown. Quiet, because
        // only the block that ends the turn rings the phone (issue #40).
        await this.options.outbox.inOrder(event.sessionId, async () => {
          await this.options.sender.sendPlain(target.chatId, target.topicId, event.text, true);
        });
        return;
      case "session_renamed":
        await this.options.rename.renameTopic(target.chatId, target.topicId, event.title, {
          automatic: event.automatic === true,
          firstLine: event.firstLine === true,
        });
        return;
      case "turn_finished":
      case "turn_failed": {
        this.options.typing.stop(event.sessionId);
        const stopped = this.options.stop.takeStopped(event.sessionId);
        const usage = this.options.usage.take(event.sessionId);
        if (this.lateTopics.delete(event.sessionId)) {
          // The record holds a finished turn before its end event, so the whole answer comes from there.
          const recorded =
            event.kind === "turn_finished" ? (waitedAnswer ?? this.options.chats.lastAnswerOf(event.sessionId)) : null;
          const answer = recorded ?? (this.pendingText.get(event.sessionId) ?? []).join("\n\n");
          this.pendingText.delete(event.sessionId);
          const sendReplies = this.offerReplies(event, target, answer);
          await this.options.outbox.inOrder(event.sessionId, async () => {
            const markers = extractFileMarkers(answer);
            const sent =
              markers.text.length > 0 &&
              (await this.options.sender.sendAnswer(target.chatId, target.topicId, markers.text));
            if (markers.show.length > 0) await this.sendPageLine(target.chatId, target.topicId, event.sessionId);
            for (const path of markers.attach)
              await this.options.files.sendVaultFile(target.chatId, target.topicId, path);
            if (markers.offer.length > 0)
              await this.options.files.offerFiles(target.chatId, target.topicId, markers.offer);
            await this.options.usage.send(usage, target.chatId, target.topicId);
            await sendReplies();
            if (event.kind === "turn_failed")
              await this.options.sender.send(
                target.chatId,
                target.topicId,
                stopped ? "Stopped." : `The turn failed: ${event.reason}`,
              );
            else if (!sent && markers.show.length === 0 && markers.attach.length === 0)
              await this.options.sender.send(target.chatId, target.topicId, doneText);
          });
          return;
        }
        // The record holds the whole answer before the end event, as the web app reads it.
        const sendReplies = this.offerReplies(
          event,
          target,
          waitedAnswer ?? this.options.chats.lastAnswerOf(event.sessionId),
        );
        await this.options.outbox.inOrder(event.sessionId, async () => {
          const answer = this.answers.get(event.sessionId);
          this.answers.delete(event.sessionId);
          // A file named twice goes once, and attach wins over offer, also across blocks.
          const offers = [...(answer?.offered ?? [])].filter((path) => answer?.attached.has(path) !== true);
          // The person must hear the end of each turn once. The last block made a sound, unless a
          // tool call came after it or the turn wrote no text. The line belongs to the answer, so it comes first.
          const rang = answer?.rang === true;
          if (answer?.shown === true) await this.sendPageLine(target.chatId, target.topicId, event.sessionId, rang);
          if (offers.length > 0) await this.options.files.offerFiles(target.chatId, target.topicId, offers);
          await this.options.usage.send(usage, target.chatId, target.topicId);
          await sendReplies();
          // A failure always says why, with a sound.
          if (event.kind === "turn_failed")
            await this.options.sender.send(
              target.chatId,
              target.topicId,
              stopped ? "Stopped." : `The turn failed: ${event.reason}`,
            );
          else if (!rang && answer?.shown !== true)
            await this.options.sender.send(target.chatId, target.topicId, doneText);
        });
        return;
      }
      default:
        return;
    }
  }

  /** Drops what the running turn of a deleted chat left here. */
  forget(sessionId: string): void {
    this.pendingText.delete(sessionId);
    this.lateTopics.delete(sessionId);
    this.heldBlocks.delete(sessionId);
    this.answers.delete(sessionId);
  }

  /** Registers the suggested replies of a finished answer at once, and returns their send for the turn end (#1128). */
  private offerReplies(
    event: Extract<SessionEvent, { kind: "turn_finished" | "turn_failed" }>,
    target: { readonly chatId: number; readonly topicId: number | null },
    answer: string | null,
  ): () => Promise<void> {
    const offers = event.kind === "turn_finished" && answer !== null && this.isAssistantChat(event.sessionId);
    const replies = offers ? extractFileMarkers(answer).replies : [];
    return this.options.replies.offer(event.sessionId, target.chatId, target.topicId, replies);
  }

  /** A Project chat stays a plain harness (AGENTS.md), so it offers no suggested replies. */
  private isAssistantChat(sessionId: string): boolean {
    return (
      this.options.chats.sessionExists(sessionId) && chatKind(this.options.eva.sessions.get(sessionId)) === "assistant"
    );
  }

  /**
   * Sends one answer block and its attachments. A marker is one whole line, and a block holds
   * whole lines, so a marker is never shown half written (lesson 124). Offers wait for the turn
   * end, because a later block can still attach the same file.
   */
  private async sendBlock(
    chatId: number,
    topicId: number | null,
    event: Extract<SessionEvent, { kind: "text" }>,
    quiet: boolean,
  ): Promise<void> {
    const markers = extractFileMarkers(event.text);
    let answer = this.answers.get(event.sessionId);
    if (answer === undefined) {
      answer = { attached: new Set(), offered: new Set(), shown: false, rang: false };
      this.answers.set(event.sessionId, answer);
    }
    // A block that makes no part, such as an empty code fence, sends nothing: then "Done." must ring.
    const sent =
      markers.text.length > 0 && (await this.options.sender.sendAnswer(chatId, topicId, markers.text, quiet));
    if (markers.show.length > 0) answer.shown = true;
    answer.rang = !quiet && sent;
    for (const path of markers.attach) {
      if (answer.attached.has(path)) continue;
      answer.attached.add(path);
      // A file always makes a sound.
      answer.rang = true;
      await this.options.files.sendVaultFile(chatId, topicId, path);
    }
    for (const path of markers.offer) answer.offered.add(path);
  }

  /** Telegram has no safe frame for a page (#1129), so it gets a line, never the HTML file. */
  private async sendPageLine(chatId: number, topicId: number | null, sessionId: string, quiet = false): Promise<void> {
    const url = this.options.eva.status().remoteAccess?.url ?? null;
    await this.options.sender.sendPlain(chatId, topicId, pageLine(url, sessionId), quiet);
  }
}

/** A message that another front end or Eva sent. A project work result shows as a short summary. */
function messageText(event: Extract<SessionEvent, { kind: "message_received" }>): string {
  const report = event.projectReport;
  if (report === undefined) return `Message: ${event.text}`;
  return reportText(report);
}
