/**
 * Eva in a Telegram chat, ported from Wall-I v1 with lessons 56 to 63
 * and 123 to 127. Each topic is one chat of the instance's single conversation list;
 * a message outside every topic belongs to the main chat.
 */
import { vaultUpgradeRequest } from "../../core/vault/upgrade-request.ts";
import { button } from "./telegram-buttons.ts";
import { describeVaultPlaces } from "../../shared/vault-places.ts";
import { dirname, join } from "node:path";
import type { Alert } from "../../core/alerts/alert-center.ts";
import {
  calendarQuestionPrefix as thingCalendarPrefix,
  type CalendarAnswer,
} from "../../core/things/thing-calendar.ts";
import { maxLogEntries, type Eva } from "../../core/eva.ts";
import {
  describeLogEntries,
  describeStatusLines,
  describeSync,
  describeToolVersions,
  describeUpdate,
} from "../cli/client.ts";
import { extractFileMarkers } from "../../shared/file-markers.ts";

import { modelAliases, modelTierName, type ModelAlias } from "../../shared/engine-port.ts";
import { isEvaError } from "../../shared/errors.ts";
import { chatKind } from "../../shared/chat-kind.ts";
import type { SessionEvent } from "../../shared/events.ts";
import { reportText } from "../../shared/project-report.ts";
import { describeUsageLimit } from "../../shared/usage-limit.ts";
import { usageLimitHtml } from "./telegram-times.ts";
import { type Clock, systemClock } from "../../shared/clock.ts";
import type { Logger } from "../../shared/logger.ts";
import type { TelegramApi } from "./telegram-api.ts";
import { TelegramFiles } from "./telegram-files.ts";
import { GoneTopics } from "./telegram-gone-topics.ts";
import { splitForTelegram } from "./telegram-format.ts";
import {
  keyOf,
  locationThanks,
  receivedFileOf,
  threadOf,
  topicOf,
  unreadableContentOf,
  type TelegramFile,
  type TelegramMessage,
  type TelegramUpdate,
} from "./telegram-messages.ts";
import {
  AlbumGatherer,
  parseText,
  replyContextOf,
  TopicQueue,
  unknownCommandText,
  withContext,
} from "./telegram-incoming.ts";
import { isWebhookConflict, PollHealth, sleepUntilAborted, within, type TelegramPollState } from "./telegram-poll.ts";
import {
  isTopicNotModified,
  messageLimit,
  noRepeatPolicy,
  noRetryPolicy,
  sendPolicy,
  TelegramSender,
  telegramMessageLimit,
} from "./telegram-sender.ts";
import {
  adoptBot,
  forgetOtherChats,
  isScheduleTopic,
  loadBotState,
  moveChat,
  saveBotState,
  targetOf,
  type BotState,
} from "./telegram-state.ts";
import { migrationOf, watchedApi, type ChatWatch } from "./telegram-chat-watch.ts";
import { helpKeyboard, helpText, isHelpAction } from "./telegram-help.ts";
import { registerMenus, setUpBot, type BotInfo } from "./telegram-setup.ts";
import { pairedText, TelegramPairing } from "./telegram-pairing.ts";
import { TelegramChats, topicName } from "./telegram-chats.ts";
import { TelegramConflicts } from "./telegram-conflicts.ts";
import { TelegramQuestions } from "./telegram-questions.ts";
import { TelegramProjects } from "./telegram-projects.ts";
import { TelegramRemoteAccess } from "./telegram-remote-access.ts";
import { goneReplyText, TelegramReplies } from "./telegram-replies.ts";
import { TelegramEvaWork } from "./telegram-eva-work.ts";
import { TelegramUpdates } from "./telegram-updates.ts";
import { pageLine } from "./telegram-pages.ts";
import { TelegramApprovals } from "./telegram-approvals.ts";
import { removeButtons } from "./telegram-cards.ts";
import { noTopicRightsText, topicNotOpenedText, topicRefusalOf } from "./telegram-texts.ts";
import { TelegramDrafts } from "./telegram-drafts.ts";
import { TelegramReactions } from "./telegram-reactions.ts";

export interface TelegramBotOptions {
  readonly api: TelegramApi;
  readonly eva: Eva;
  readonly statePath: string;
  readonly allowedChatId: number | null;
  /**
   * The person who paired the chat. In a group, only this person may act.
   * Null for a chat paired before Eva kept it: then the chat id alone decides.
   */
  readonly allowedUserId: number | null;
  /** With no chat allowed yet, the chat that sends this code becomes the allowed one. */
  readonly pairingCode: string;
  readonly onPaired: (chatId: number, userId: number | null) => void;
  /** The bot of the token (the number before ":"), so a new token starts over. Null when unknown. */
  readonly botId?: number | null;
  readonly logger?: Logger;
  readonly pollTimeoutSeconds?: number;
  readonly typingIntervalMs?: number;
  /** Turns a voice note into text. Without it, a voice note gets a sentence that says so. */
  readonly transcribe?: (audio: Uint8Array) => Promise<string>;
  /** Gives the time of each 409 conflict, for the conflict window. */
  readonly clock?: Clock;
  /** Waits before a retry. It must return early when the signal aborts, so a stop never waits. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** True: answers go as classic messages, with no live preview (the setting `telegram.classicMessages`). Default: false. */
  readonly classicMessages?: () => boolean;
}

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
/** A usage limit line. The key is null for a line that always shows. */
interface UsageLine {
  readonly key: string | null;
  readonly text: string;
  /** The same line as HTML, with the reset time in the phone's time zone. */
  readonly html: string;
}

/** The longest wait of a stop for the poll loop, and then for the confirm of the offset. */
const stopWaitMs = 2_000;

const deviceExpiredText = "This request expired.";
const oldButtonText = "This button is too old. Send the command again.";
const editText = "Eva does not read edits. Send the message again.";
const waitsForButtonText = "Eva waits for your answer above. Press Allow or Deny. Your message was not sent.";
/** What Eva writes while she runs each answer to the question about a deleted calendar event (#1438). */
const calendarAnswerWork: Readonly<Record<CalendarAnswer, string>> = {
  restore: "Creating the event again…",
  complete: "Completing the Thing…",
  clear: "Clearing the times of the Thing…",
  apply: "Applying the change…",
};
const unseenRequestText =
  "Eva waits for your answer to a request. Send /status and press Show them again. Your message was not sent.";
const questionWaitsText =
  "Eva waits for your answer to a question. To answer it, reply to its message. Your message was not sent.";

/** What a typed text meets: the one question that it answers, or a request that blocks it, with the line for the chat. */
type WaitingRequest =
  { readonly kind: "question"; readonly requestId: string } | { readonly kind: "blocked"; readonly text: string };
/** The edited messages that already got the edit sentence. Old ones go first, so the set stays small. */
const answeredEditsLimit = 200;
/** The end of a turn whose answer made no sound, so the phone still learns that Eva finished. */
const doneText = "Done.";
const closedChatText = "Eva closed this chat to reuse its clone. Start a new chat to go on.";
const pollProblemKey = "telegram_poll";
const blockedProblemKey = "telegram_blocked";
const defaultLogCount = 20;
/** A day with no update: the next poll asks from offset 0 once. */
const quietPollResetMs = 24 * 60 * 60_000;

export const commands: readonly { command: string; description: string }[] = [
  { command: "new", description: "Start a new chat in its own topic: /new [first message]" },
  { command: "delete", description: "Delete this chat everywhere, with its topic" },
  { command: "rename", description: "Rename this chat and its topic: /rename <title>" },
  { command: "chats", description: "Continue a chat from the web app or the terminal here: /chats [words]" },
  { command: "stop", description: "Stop Eva's work in this chat" },
  { command: "status", description: "Show Eva's state" },
  {
    command: "projects",
    description: "Search the projects, and open a chat in one: /projects [words] [status:current] [#tag]",
  },
  { command: "evawork", description: "List Eva's work" },
  { command: "link", description: "The address that opens Eva on any device" },
  { command: "sync", description: "Sync the vault now" },
  { command: "conflicts", description: "Pick a version of each vault note that conflicts" },
  { command: "update", description: "Check for updates, or pick a version of Eva" },
  { command: "logs", description: "Show the last warnings and errors: /logs [count], 100 at most" },
  { command: "restart", description: "Restart Eva" },
  { command: "help", description: "Show the commands" },
];

export class TelegramBot {
  private readonly options: TelegramBotOptions;
  private readonly state: BotState;
  private allowedChatId: number | null;
  private allowedUserId: number | null;
  /** The sends of each chat, in event order: `onEvent` runs unawaited, so a later block could overtake an earlier one. */
  private readonly outbox: Map<string, Promise<void>>;
  /** The running turn of each chat. A file goes once per answer. */
  private readonly answers: Map<string, AnswerState>;
  /** The newest answer block of each chat, until the next event of its turn. */
  private readonly heldBlocks: Map<string, Extract<SessionEvent, { kind: "text" }>>;
  /** The chats whose topic opened during a turn, after its first blocks: they get the whole answer at the turn end. */
  private readonly lateTopics: Set<string>;
  /** The blocks of such a turn after its topic opened, for a turn end with no recorded answer. */
  private readonly pendingText: Map<string, string[]>;
  private readonly typingTimers = new Map<string, ReturnType<typeof setInterval>>();
  /** The live preview of each running turn in a private chat; "typing" where it cannot show. */
  private readonly drafts: TelegramDrafts;
  private readonly reactions: TelegramReactions;
  /** Where each running turn shows "typing", so it comes back after a pause for a request. */
  private readonly typingPlaces: Map<
    string,
    { readonly chatId: number; readonly topicId: number | null; readonly typingOnly: boolean }
  >;
  private readonly unsubscribe: () => void;
  private readonly unsubscribeEvaWork: () => void;
  private readonly unsubscribeAlerts: () => void;
  private readonly files: TelegramFiles;
  private readonly evaWork: TelegramEvaWork;
  private readonly conflicts: TelegramConflicts;
  private readonly questions: TelegramQuestions;
  private readonly replies: TelegramReplies;
  private readonly chats: TelegramChats;
  private readonly projects: TelegramProjects;
  private readonly remoteAccess: TelegramRemoteAccess;
  private readonly updates: TelegramUpdates;
  private readonly pairing: TelegramPairing;
  private running = false;
  /** The poll loop that run() started, so a stop can wait for it. */
  private loop: Promise<void> | null;
  private readonly sender: TelegramSender;
  private readonly goneTopics: GoneTopics;
  private readonly poll: PollHealth;
  /** Aborts at stop(), so a wait in the loop ends at once. */
  private stopping: AbortController;
  /** The permission requests and device login questions in the chat. */
  private readonly approvals: TelegramApprovals;
  /** The chats that /stop stopped, so their failed turn says "Stopped." instead of a failure. */
  private readonly stoppedSessions: Set<string>;
  private readonly detachDeviceApprover: () => void;
  /** The usage warnings already sent. The engine repeats a warning at each turn. */
  private readonly shownUsageWarnings: Set<string>;
  /** The usage limit lines of each running turn, sent at its end. */
  private readonly usageLines: Map<string, UsageLine[]>;
  /** The received messages of each topic, in order, apart from the poll loop. */
  private readonly inbox: TopicQueue;
  private readonly albums: AlbumGatherer<TelegramMessage>;
  private readonly answeredEdits: Set<string>;
  /** The bot's own name from getMe, so a command for another bot in a group is not Eva's. Null until known. */
  private username: string | null;
  /** The words of a `/new <words>` by chat, until the model is picked. Lost at a restart, as the picker press would be. */
  private readonly firstMessages: Map<string, string>;
  /** The chat of the last vault upgrade, and whether one opens now: one upgrade runs at a time. */
  private upgradeSessionId: string | null;
  private upgradeStarting: boolean;
  /** True once a restart was asked for, so a second tap restarts nothing more. */
  private restarting: boolean;

  constructor(options: TelegramBotOptions) {
    this.options = options;
    this.allowedChatId = options.allowedChatId;
    this.allowedUserId = options.allowedUserId;
    this.stopping = new AbortController();
    this.loop = null;
    this.sender = new TelegramSender({
      api: watchedApi(options.api, this.chatWatch()),
      sleep: (ms) => this.sleep(ms),
      topicGone: (chatId, topicId) => this.goneTopics.forget(chatId, topicId),
      ...(options.classicMessages === undefined ? {} : { classicMessages: options.classicMessages }),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
    this.poll = new PollHealth({
      clock: options.clock ?? systemClock,
      report: (problem) => {
        options.eva.reportProblem(pollProblemKey, problem);
      },
      describeError: (error) => this.describeError(error),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
    this.typingPlaces = new Map();
    this.drafts = new TelegramDrafts({
      api: options.api,
      clock: options.clock ?? systemClock,
      // A real wait, not the retry wait: a test that skips the retry waits would spin the draft loop.
      sleep: (ms) => sleepUntilAborted(ms, this.stopping.signal),
      enabled: () => options.classicMessages?.() !== true,
      fallBack: (sessionId) => {
        // A new draft in this turn would be refused again, each second. stopTyping() clears the
        // mark at the turn end, so the next turn tries a draft again.
        const place = this.typingPlaces.get(sessionId);
        if (place !== undefined) this.typingPlaces.set(sessionId, { ...place, typingOnly: true });
        this.resumeTyping(sessionId);
      },
      refreshMs: options.typingIntervalMs ?? 4_000,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
    this.reactions = new TelegramReactions(options.api, options.logger);
    this.stoppedSessions = new Set();
    this.outbox = new Map();
    this.answers = new Map();
    this.heldBlocks = new Map();
    this.lateTopics = new Set();
    this.pendingText = new Map();
    this.shownUsageWarnings = new Set();
    this.usageLines = new Map();
    this.inbox = new TopicQueue();
    this.albums = new AlbumGatherer((ms) => this.sleep(ms));
    this.answeredEdits = new Set();
    this.username = null;
    this.firstMessages = new Map();
    this.upgradeSessionId = null;
    this.upgradeStarting = false;
    this.restarting = false;
    this.state = loadBotState(options.statePath);
    const newBot = options.botId !== undefined && options.botId !== null && adoptBot(this.state, options.botId);
    // A topic of a chat paired before must not get answers or Allow cards: others may read it.
    const oldChats = options.allowedChatId !== null && forgetOtherChats(this.state, options.allowedChatId);
    if (newBot || oldChats) this.saveState();
    this.goneTopics = new GoneTopics({
      state: this.state,
      saveState: () => {
        this.saveState();
      },
      isBusy: (sessionId) => this.sessionExists(sessionId) && options.eva.sessions.isBusy(sessionId),
      titleOf: (sessionId) => options.eva.sessions.list().find((session) => session.id === sessionId)?.title ?? null,
    });
    this.files = new TelegramFiles({
      api: options.api,
      sender: this.sender,
      vaultPath: () => options.eva.status().vaultPath,
      describeError: (error) => this.describeError(error),
      offersPath: join(dirname(options.statePath), "telegram-offers.json"),
    });
    this.conflicts = new TelegramConflicts({
      eva: options.eva,
      sender: this.sender,
      offersPath: join(dirname(options.statePath), "telegram-conflicts.json"),
    });
    this.questions = new TelegramQuestions({ eva: options.eva, sender: this.sender });
    this.approvals = new TelegramApprovals({
      eva: options.eva,
      sender: this.sender,
      questions: this.questions,
      placeOf: (sessionId) => targetOf(this.state, sessionId, this.allowedChatId),
      pairedChat: () => this.allowedChatId,
      inOrder: (sessionId, send) => this.inOrder(sessionId, send),
    });
    this.replies = new TelegramReplies(this.sender);
    this.remoteAccess = new TelegramRemoteAccess({
      eva: options.eva,
      sender: this.sender,
      sleep: (ms) => this.sleep(ms),
      stopped: () => this.stopping.signal.aborted,
      restarting: () => this.restarting,
      restart: () => {
        this.restartEva();
      },
    });
    this.updates = new TelegramUpdates({ eva: options.eva, sender: this.sender });
    this.pairing = new TelegramPairing(options.clock ?? systemClock);
    this.evaWork = new TelegramEvaWork({
      api: options.api,
      sender: this.sender,
      files: this.files,
      eva: options.eva,
      state: this.state,
      saveState: () => {
        this.saveState();
      },
      pairedChat: () => this.allowedChatId,
      stopTyping: (sessionId) => {
        this.stopTyping(sessionId);
      },
      // A run of Eva's work can end quiet (#687), so it shows "typing", never a draft.
      startTyping: (chatId, topicId, sessionId) => {
        this.startTyping(chatId, topicId, sessionId, true);
      },
    });
    this.chats = new TelegramChats({
      api: options.api,
      sender: this.sender,
      eva: options.eva,
      state: this.state,
      saveState: () => {
        this.saveState();
      },
      pairedChat: () => this.allowedChatId,
      describeError: (error) => this.describeError(error),
      username: () => this.username,
      startTyping: (chatId, topicId, sessionId) => {
        this.startTyping(chatId, topicId, sessionId);
      },
      forgetLive: (sessionId) => {
        this.stopTyping(sessionId);
        this.pendingText.delete(sessionId);
        this.lateTopics.delete(sessionId);
        this.heldBlocks.delete(sessionId);
        this.answers.delete(sessionId);
        this.stoppedSessions.delete(sessionId);
        this.firstMessages.delete(sessionId);
        this.evaWork.forget(sessionId);
      },
      dispatch: (event, waitedAnswer) => this.dispatch(event, waitedAnswer),
    });
    this.projects = new TelegramProjects({ eva: options.eva, sender: this.sender, chats: this.chats });
    this.unsubscribe = options.eva.sessions.subscribe((event) => {
      void this.onEvent(event);
    });
    this.unsubscribeEvaWork = options.eva.onEvaWork((event) => this.evaWork.onEvent(event));
    this.unsubscribeAlerts = options.eva.onAlert((alert) => this.sendAlert(alert));
    // The paired chat confirms each new browser of the web UI.
    this.detachDeviceApprover = options.eva.deviceLogins.attachApprover({
      name: "Telegram",
      canApprove: () => this.allowedChatId !== null,
      ask: (request) => {
        if (this.allowedChatId !== null) void this.approvals.askDeviceLogin(this.allowedChatId, request);
      },
      // Another approver, such as the web page, may answer first. Then the buttons must go.
      settled: (id, answer) => {
        void this.approvals.close(id, answer === "allow" ? "Allowed" : "Denied");
      },
    });
  }

  async registerCommands(): Promise<void> {
    // It runs once at the start: a menu that gives up stays missing until the next start.
    await registerMenus(this.sender, commands, this.allowedChatId);
  }

  /**
   * Reads the bot from Telegram, sets it up (telegram-setup.ts) and sends its menu. It runs apart
   * from the poll loop, as pair() does: these calls can wait minutes for a 429, and the first
   * messages must not wait for them.
   */
  private async setUpApart(): Promise<void> {
    try {
      await this.setUp();
      await this.registerCommands();
    } catch (error) {
      this.options.logger?.log("warn", "The Telegram bot setup failed; the bot works without it.", {
        reason: String(error),
      });
    }
  }

  private async setUp(): Promise<void> {
    const me = await this.readMe();
    if (me === null) return;
    try {
      await setUpBot(me, {
        sender: this.sender,
        state: this.state,
        saveState: () => {
          this.saveState();
        },
        ...(this.options.logger === undefined ? {} : { logger: this.options.logger }),
      });
    } catch (error) {
      // For example a full disk in saveState(): the bot works without its setup.
      this.options.logger?.log("warn", "The Telegram bot setup failed; the bot works without it.", {
        reason: String(error),
      });
    }
  }

  /** Polls until stop() is called. Telegram is the owner's only way in, so no error ends the loop. */
  run(): Promise<void> {
    const loop = this.runLoop();
    this.loop = loop;
    return loop;
  }

  private async runLoop(): Promise<void> {
    this.running = true;
    this.stopping = new AbortController();
    void this.setUpApart();
    // A webhook that another tool left on the bot blocks every poll. The updates that wait stay.
    await this.sender.quietCall("deleteWebhook", {}, sendPolicy);
    while (this.isRunning()) {
      let waitMs: number;
      try {
        waitMs = await this.pollOnce();
      } catch (error) {
        // For example a full disk in saveState(): log it and poll again after a wait.
        this.options.logger?.log("error", "The Telegram poll loop failed; it continues.", { reason: String(error) });
        waitMs = this.poll.takeRetryMs();
      }
      if (waitMs > 0 && this.isRunning()) await this.sleep(waitMs);
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  /** True once stop() ran. A test drives pollOnce() with no run(), so `running` cannot tell. */
  private isStopped(): boolean {
    return this.stopping.signal.aborted;
  }

  pollState(): TelegramPollState {
    return this.poll.state();
  }

  /** The bot's own name without "@", or null while Telegram has not given it. */
  botUsername(): string | null {
    return this.username;
  }

  /** One try, with no retry: until it works, a command for any bot name counts as Eva's, as before. */
  private async readMe(): Promise<BotInfo | null> {
    try {
      const me = await this.options.api.call<BotInfo>("getMe", {});
      this.username = me.username ?? null;
      return me;
    } catch (error) {
      this.sender.logFailedCall("getMe", error);
      return null;
    }
  }

  /** One long poll and the handling of its updates. Returns how long to wait before the next poll. */
  async pollOnce(): Promise<number> {
    let updates: TelegramUpdate[];
    try {
      updates = await this.options.api.call<TelegramUpdate[]>("getUpdates", {
        offset: this.pollOffset(),
        timeout: this.options.pollTimeoutSeconds ?? 30,
        allowed_updates: ["message", "edited_message", "callback_query", "stopped_message_generation"],
      });
    } catch (error) {
      // A long poll can answer after a stop: a stopped bot reports no problem.
      if (this.isStopped()) return 0;
      if (isWebhookConflict(error)) await this.sender.quietCall("deleteWebhook", {}, noRetryPolicy);
      return this.poll.failed(error);
    }
    if (this.isStopped()) return 0;
    this.poll.succeeded();
    if (updates.length > 0 && this.username === null) await this.readMe();
    for (const update of updates) {
      // After a stop, such as when another machine became the hub, the new bot handles the rest.
      if (this.isStopped()) break;
      this.state.offset = update.update_id + 1;
      this.state.lastUpdateAt = this.now().toISOString();
      this.saveState();
      try {
        await this.handle(update);
      } catch (error) {
        this.options.logger?.log("error", "A Telegram update failed.", { reason: String(error) });
        await this.replyToFailedUpdate(update, error);
      }
    }
    return 0;
  }

  /**
   * The offset of the next poll. After a week with no update, Telegram picks the next update id at
   * random, and a lower id than the offset would never come: a poll with the old offset confirms
   * it away. So after a quiet day, the offset goes back to 0 and stays there until an update
   * comes. This is safe: each poll passed the offset after every handled update, which confirmed
   * them, so offset 0 returns only updates that are not confirmed.
   */
  private pollOffset(): number {
    const last = Date.parse(this.state.lastUpdateAt ?? "");
    // A state file from before Eva kept the time only starts the count.
    if (Number.isNaN(last)) {
      this.state.lastUpdateAt = this.now().toISOString();
      return this.state.offset;
    }
    if (this.state.offset !== 0 && this.now().getTime() - last >= quietPollResetMs) {
      this.state.offset = 0;
      this.saveState();
    }
    return this.state.offset;
  }

  private now(): Date {
    return (this.options.clock ?? systemClock).now();
  }

  /**
   * Every problem must reach the phone, so a failed message or button gets the reason. Only the
   * paired chat hears it: the bot is private (lessons 63, 127). The reply gets one try and never
   * throws: the failure can be a flood, and a wait would hold the poll loop again.
   */
  private async replyToFailedUpdate(update: TelegramUpdate, error: unknown): Promise<void> {
    const message = update.message ?? update.callback_query?.message;
    const senderId = update.message === undefined ? update.callback_query?.from?.id : update.message.from?.id;
    if (message?.chat.id !== this.allowedChatId || !this.isAllowedSender(senderId)) return;
    await this.sender.quietCall(
      "sendMessage",
      {
        chat_id: message.chat.id,
        text: `The message failed: ${this.describeError(error)}`.slice(0, telegramMessageLimit),
        ...threadOf(topicOf(message)),
      },
      noRetryPolicy,
    );
  }

  /** Sends an alert to the main chat; before pairing, there is no chat to send it to. */
  private async sendAlert(alert: Alert): Promise<void> {
    if (this.allowedChatId === null) return;
    if (alert.key === "vault_structure") {
      // The news carries the action (#773). Only the button starts it: a reply such as "not now"
      // goes to the main chat as a message.
      await this.send(this.allowedChatId, null, alert.message, {
        inline_keyboard: [[{ text: "Update the vault", callback_data: "v:upgrade" }]],
      });
      return;
    }
    if (alert.key === "vault_places" && alert.level !== "resolved") {
      // The phone fixes the vault with one tap: no terminal (#1183).
      await this.send(this.allowedChatId, null, `Problem: ${alert.message}`, {
        inline_keyboard: [[{ text: "Create them", callback_data: "v:places" }]],
      });
      return;
    }
    const thingId = alert.key.startsWith(thingCalendarPrefix) ? alert.key.slice(thingCalendarPrefix.length) : null;
    // Telegram keeps at most 64 bytes of a button's data. A longer id gets its answers on the web page.
    if (thingId !== null && alert.level !== "resolved" && Buffer.byteLength(`k:${thingId}:complete`) <= 64) {
      await this.send(this.allowedChatId, null, alert.message, {
        inline_keyboard: [
          [
            { text: "Create it again", callback_data: `k:${thingId}:restore` },
            { text: "Complete the Thing", callback_data: `k:${thingId}:complete` },
          ],
          [{ text: "Clear its start and finish", callback_data: `k:${thingId}:clear` }],
        ],
      });
      return;
    }
    await this.send(
      this.allowedChatId,
      null,
      alert.level === "news"
        ? alert.message
        : `${alert.level === "resolved" ? "Resolved" : "Problem"}: ${alert.message}`,
    );
  }

  private sleep(ms: number): Promise<void> {
    return (this.options.sleep ?? sleepUntilAborted)(ms, this.stopping.signal);
  }

  /** Stops polling and confirms the offset, so no update replays at the next start (lesson 57). */
  async stop(): Promise<void> {
    this.running = false;
    this.stopping.abort();
    this.unsubscribe();
    this.unsubscribeEvaWork();
    this.unsubscribeAlerts();
    // A bot that stops (another machine became the hub) has no poll problem any more.
    this.options.eva.reportProblem(pollProblemKey, null);
    this.options.eva.reportProblem(blockedProblemKey, null);
    this.detachDeviceApprover();
    for (const timer of this.typingTimers.values()) clearInterval(timer);
    this.typingTimers.clear();
    this.drafts.stop();
    // The loop can wait for a long poll or a slow send. A restart must not wait for it.
    await within(this.loop ?? Promise.resolve(), stopWaitMs);
    try {
      // One short try: a replayed update is the cost of a failure, and a stop must stay short.
      await within(this.options.api.call("getUpdates", { offset: this.state.offset, timeout: 0 }), stopWaitMs);
    } catch {
      this.options.logger?.log("warn", "Eva could not confirm the last Telegram updates.");
    }
  }

  /**
   * Keeps a shared location of the paired person, for scripts such as a weather forecast. False
   * for a message from anyone else: the location of a stranger must never count as the person's.
   */
  private keepLocation(message: TelegramMessage, shared: boolean): boolean {
    const location = message.location;
    if (location === undefined) return false;
    if (message.chat.id !== this.allowedChatId || !this.isAllowedSender(message.from?.id)) return false;
    // The time of the move, not of its arrival: a backlog after a restart must not look new.
    const sentAt = message.edit_date ?? message.date;
    this.options.eva.saveLocation(
      { latitude: location.latitude, longitude: location.longitude, accuracy: location.horizontal_accuracy ?? null },
      "telegram",
      sentAt === undefined ? new Date() : new Date(sentAt * 1000),
      shared,
    );
    return true;
  }

  private async handle(update: TelegramUpdate): Promise<void> {
    if (update.stopped_message_generation !== undefined) {
      await this.stopTapped(update.stopped_message_generation);
      return;
    }
    if (update.callback_query !== undefined) {
      await this.handleButton(update.callback_query);
      return;
    }
    if (update.edited_message !== undefined) {
      if (update.edited_message.location !== undefined) this.keepLocation(update.edited_message, false);
      else await this.answerEdit(update.edited_message);
      return;
    }
    const message = update.message;
    if (message === undefined) return;
    const moved = migrationOf(message);
    if (moved !== null) {
      this.moveChat(moved.from, moved.to);
      return;
    }
    const chatId = message.chat.id;
    // A location from anyone else gets no reply, as any other message with no text.
    if (message.location !== undefined && !("venue" in message) && this.keepLocation(message, true)) {
      await this.send(chatId, topicOf(message), locationThanks(message));
      return;
    }
    const topicId = topicOf(message);
    const text = (message.text ?? message.caption ?? "").trim();
    const file = receivedFileOf(message);
    const unreadable = unreadableContentOf(message);
    if (text.length === 0 && file === null && message.voice === undefined && unreadable === null) return;

    if (this.allowedChatId === null) {
      const answer = this.pairing.answer(chatId, text, this.options.pairingCode);
      if (answer.kind === "paired") await this.pair(chatId, message.from?.id ?? null);
      else if (answer.kind === "reply") await this.send(chatId, null, answer.text);
      return;
    }
    if (chatId !== this.allowedChatId || !this.isAllowedSender(message.from?.id)) {
      const inPairedChat = chatId === this.allowedChatId;
      const reply = this.pairing.strangerReply(chatId, message.from?.id ?? null, inPairedChat);
      if (reply !== null) await this.send(chatId, inPairedChat ? topicId : null, reply);
      return;
    }
    const key = keyOf(chatId, topicId);
    const context = replyContextOf(message);
    const failed = (error: unknown): Promise<void> => this.failedUpdate(update, error);
    if (message.voice !== undefined) {
      const voice = message.voice;
      this.markReceived(chatId, topicId, message);
      void this.inbox.add(key, () => this.forwardVoice(chatId, topicId, voice, context), failed);
      return;
    }
    // Before the text: a sticker or a video can carry a caption, and the person must learn that Eva missed the rest.
    if (unreadable !== null) {
      const lost = text.length === 0 ? "" : " Your message was not sent.";
      await this.send(chatId, topicId, `Eva cannot read ${unreadable} yet.${lost}`);
      return;
    }
    if (file !== null) {
      // The photos of an album come as one update each: they go to Eva as one message, or they start a turn each.
      const album =
        message.media_group_id === undefined
          ? Promise.resolve([message])
          : this.albums.add(`${String(chatId)}:${message.media_group_id}`, message);
      this.markReceived(chatId, topicId, message);
      if (album !== null) void this.inbox.add(key, async () => this.forwardFiles(chatId, topicId, await album), failed);
      return;
    }
    const parsed = parseText(
      text,
      [...commands.map((command) => command.command), "start", "schedules"],
      this.username,
    );
    if (parsed.kind === "other_bot") return;
    if (parsed.kind === "unknown") {
      await this.send(chatId, topicId, unknownCommandText(parsed.word));
      return;
    }
    if (parsed.kind === "command") {
      await this.handleCommand(chatId, topicId, parsed.name, parsed.rest, parsed.after);
      return;
    }
    const repliedTo = message.reply_to_message?.message_id;
    if (repliedTo !== undefined && (await this.questions.reply(chatId, repliedTo, text))) return;
    this.markReceived(chatId, topicId, message);
    // A text waits only behind a slow message of its topic; otherwise the loop handles it at once, as before.
    const idle = this.inbox.isIdle(key);
    const done = this.inbox.add(
      key,
      async () => {
        await this.deliverText(chatId, topicId, text, context);
      },
      failed,
    );
    if (idle) await done;
  }

  /** A message that waits behind a running turn gets a sign, so the person knows that Eva has it (#1383). */
  private markReceived(chatId: number, topicId: number | null, message: TelegramMessage): void {
    const sessionId = this.state.topics[keyOf(chatId, topicId)]?.sessionId;
    if (sessionId === undefined || message.message_id === undefined) return;
    // A message that answers a question or meets a card does not wait in line.
    if (!this.options.eva.sessions.isBusy(sessionId) || this.waitingRequest(chatId, topicId) !== null) return;
    this.reactions.received(chatId, message.message_id);
  }

  /**
   * The Stop button of a live preview stops the turn of its draft, as /stop does. Eva issued the
   * draft id, so it names the turn, even in a topic where another chat runs. A draft of an ended
   * turn stops nothing.
   */
  private async stopTapped(stopped: NonNullable<TelegramUpdate["stopped_message_generation"]>): Promise<void> {
    const chatId = stopped.chat.id;
    if (chatId !== this.allowedChatId) return;
    const tapped = this.drafts.sessionOfStop(chatId, stopped.draft_id);
    if (tapped === null) return;
    // Telegram shows no more drafts after the tap.
    this.drafts.end(tapped.sessionId);
    await this.stopSession(chatId, tapped.topicId, tapped.sessionId);
  }

  /** A failure apart from the poll loop still reaches the phone as a sentence. */
  private async failedUpdate(update: TelegramUpdate, error: unknown): Promise<void> {
    this.options.logger?.log("error", "A Telegram update failed.", { reason: String(error) });
    await this.replyToFailedUpdate(update, error);
  }

  /** Eva reads only new messages, so the person must learn that a changed text did not reach her. One sentence for each message. */
  private async answerEdit(message: TelegramMessage): Promise<void> {
    if ((message.text ?? message.caption ?? "").trim().length === 0) return;
    if (message.chat.id !== this.allowedChatId || !this.isAllowedSender(message.from?.id)) return;
    const id = `${String(message.chat.id)}:${String(message.message_id)}`;
    if (this.answeredEdits.has(id)) return;
    this.answeredEdits.add(id);
    if (this.answeredEdits.size > answeredEditsLimit) {
      const oldest = this.answeredEdits.values().next().value;
      if (oldest !== undefined) this.answeredEdits.delete(oldest);
    }
    await this.send(message.chat.id, topicOf(message), editText);
  }

  /**
   * What a typed text meets in its chat: the one open question, which it answers, or a request that
   * blocks it, with the line that says why. Null when the text goes to Eva. The core's open
   * requests decide, not the cards in memory, so this also works after a restart of the bot.
   */
  private waitingRequest(chatId: number, topicId: number | null): WaitingRequest | null {
    const sessionId = this.state.topics[keyOf(chatId, topicId)]?.sessionId;
    if (sessionId === undefined) return null;
    const open = this.options.eva.sessions.pendingApprovals().filter((request) => request.sessionId === sessionId);
    const questions = open.filter((request) => request.questions !== undefined);
    const known = questions.filter((request) => this.questions.has(request.requestId));
    const [question] = known;
    if (question !== undefined && questions.length === 1) return { kind: "question", requestId: question.requestId };
    // With two forms, a text cannot tell which one it answers: a reply to the form can.
    if (known.length > 0) return { kind: "blocked", text: questionWaitsText };
    // A card that this bot does not know, such as one from before a restart: /status shows it again.
    if (questions.length > 0) return { kind: "blocked", text: unseenRequestText };
    const permissions = open.filter((request) => request.questions === undefined);
    if (permissions.length === 0) return null;
    const shown = permissions.some((request) => this.approvals.showsCard(request.requestId));
    return { kind: "blocked", text: shown ? waitsForButtonText : unseenRequestText };
  }

  /**
   * Sends a typed text. While a request waits, the text would run after the answer and surprise
   * the person, so it is not sent. A plain text answers the one open question. A reply or a
   * forward could be meant for Eva or for the question, so it goes nowhere and says how to answer.
   */
  private async deliverText(chatId: number, topicId: number | null, text: string, context: string): Promise<boolean> {
    const waiting = this.waitingRequest(chatId, topicId);
    if (waiting?.kind === "blocked") {
      await this.send(chatId, topicId, waiting.text);
      return false;
    }
    if (waiting?.kind === "question") {
      if (context.length > 0) {
        await this.send(chatId, topicId, questionWaitsText);
        return false;
      }
      if (await this.questions.answer(waiting.requestId, text)) return true;
    }
    return this.forward(chatId, topicId, withContext(context, text));
  }

  /**
   * Saves a received file where the chat can read it, and tells the chat where it is: in .eva/scratch/,
   * or in the clone of a chat in a clone (#706). The core decides, as for the web app.
   */
  private async forwardFiles(
    chatId: number,
    topicId: number | null,
    messages: readonly TelegramMessage[],
  ): Promise<void> {
    // In an album, only one photo holds the caption.
    const first = messages.find((message) => (message.caption ?? "").trim().length > 0) ?? messages[0];
    const caption = (first?.caption ?? "").trim();
    const context = first === undefined ? "" : replyContextOf(first);
    const waiting = this.waitingRequest(chatId, topicId);
    if (waiting?.kind === "blocked") {
      await this.send(chatId, topicId, waiting.text);
      return;
    }
    const entry = this.state.topics[keyOf(chatId, topicId)];
    const existing = entry !== undefined && this.sessionExists(entry.sessionId) ? entry.sessionId : null;
    const chat = existing === null ? null : this.options.eva.sessions.get(existing);
    // Before the save: Eva may have given the clone of a closed chat to another chat (issue 521).
    if (chat?.closed === true) {
      await this.send(chatId, topicId, closedChatText);
      return;
    }
    // Before the download: a file that cannot be kept must not leave Telegram, nor start a chat.
    // Every chat takes files: a chat in a project folder gets them in the vault too (#768).
    if (!(chat !== null && chatKind(chat) === "project") && this.options.eva.status().vaultPath === null) {
      await this.send(chatId, topicId, "No vault is configured, so Eva cannot keep the file.");
      return;
    }
    try {
      this.options.eva.checkFileProject(existing);
    } catch (error) {
      await this.send(chatId, topicId, `Eva cannot keep the file: ${this.describeError(error)}`);
      return;
    }
    const notes: string[] = [];
    for (const message of messages) {
      const file = receivedFileOf(message);
      const note = file === null ? null : await this.keepFile(chatId, topicId, file, existing);
      if (note !== null) notes.push(note);
    }
    // Each file that failed got its sentence. With no file kept, the caption alone would make no sense.
    if (notes.length === 0) return;
    await this.forward(chatId, topicId, withContext(context, [caption, ...notes].join("\n\n").trim()));
  }

  /** Downloads and saves one file. Null, after a sentence in the chat, when it fails. */
  private async keepFile(
    chatId: number,
    topicId: number | null,
    file: TelegramFile,
    existing: string | null,
  ): Promise<string | null> {
    const bytes = await this.files.download(chatId, topicId, file);
    if (bytes === null) return null;
    try {
      // A topic with no chat yet gets an Assistant chat when the message goes, so the file goes to .eva/scratch/.
      return this.options.eva.receiveFile(file.file_name ?? "file", bytes, existing).note;
    } catch (error) {
      await this.send(chatId, topicId, `Eva cannot keep the file: ${this.describeError(error)}`);
      return null;
    }
  }

  /** Transcribes a voice note on this machine, echoes it, then sends it as the message (lesson 123). */
  private async forwardVoice(
    chatId: number,
    topicId: number | null,
    voice: TelegramFile,
    context: string,
  ): Promise<void> {
    const waiting = this.waitingRequest(chatId, topicId);
    if (waiting?.kind === "blocked") {
      await this.send(chatId, topicId, waiting.text);
      return;
    }
    const transcribe = this.options.transcribe;
    if (transcribe === undefined) {
      await this.send(
        chatId,
        topicId,
        "Voice notes are not set up on this machine. On Eva's page, open Settings, then Updates, and press Install voice notes.",
      );
      return;
    }
    const audio = await this.files.download(chatId, topicId, voice);
    if (audio === null) return;
    let heard: string;
    try {
      heard = (await transcribe(audio)).trim();
    } catch (error) {
      // The model can go away while Eva runs, and Eva's sentence then says how to set it up.
      if (isEvaError(error, "voice_unavailable")) {
        await this.send(chatId, topicId, this.describeError(error));
        return;
      }
      await this.send(chatId, topicId, `The voice note could not be transcribed: ${this.describeError(error)}`);
      return;
    }
    if (heard.length === 0) {
      await this.send(chatId, topicId, "The voice note holds no speech.");
      return;
    }
    await this.send(chatId, topicId, `Heard: ${heard}`);
    await this.deliverText(chatId, topicId, heard, context);
  }
  private async handleCommand(
    chatId: number,
    topicId: number | null,
    name: string,
    rest: readonly string[],
    after: string,
  ): Promise<void> {
    switch (name) {
      case "new":
        // The words after the command keep their lines: they are the new chat's first message.
        await this.openChat(chatId, topicId, after);
        return;
      case "delete":
        await this.chats.askDelete(chatId, topicId);
        return;
      case "chats":
        await this.chats.list(chatId, topicId, rest.join(" "));
        return;
      case "stop":
        await this.stopWork(chatId, topicId);
        return;
      case "rename": {
        const entry = this.state.topics[keyOf(chatId, topicId)];
        if (rest.join("").length === 0) {
          await this.send(chatId, topicId, "Use: /rename <title>");
          return;
        }
        if (entry === undefined || !this.sessionExists(entry.sessionId)) {
          await this.send(chatId, topicId, "There is no chat here to rename yet. Send a message first.");
          return;
        }
        // The topic follows through the session_renamed event, as it does for a rename on the web.
        const { title } = this.options.eva.sessions.rename(entry.sessionId, rest.join(" "));
        await this.send(chatId, topicId, `The chat is now called ${title}.`);
        return;
      }
      case "status":
        // A tool can take seconds to give its version, so the other messages do not wait for it.
        this.inBackground(chatId, topicId, async () => {
          const tools = (await this.options.eva.versions()).tools;
          // A card can be far up in a topic, or missing: the button sends each one again.
          const waiting = this.approvals.statusLine();
          const lines = [
            ...describeStatusLines(this.options.eva.status(), null, {
              link: "Send /link for every step.",
              sync: "Send /sync to send the notes.",
            }),
            describeToolVersions(tools),
            ...(waiting === null ? [] : [waiting.text]),
          ];
          await this.send(chatId, topicId, lines.join("\n"), waiting?.replyMarkup);
        });
        return;
      case "evawork":
      case "schedules":
        await this.evaWork.list(chatId, topicId);
        return;
      case "sync":
        this.runApart(chatId, topicId, "Syncing…", async () => describeSync(await this.options.eva.syncVault()));
        return;
      case "conflicts":
        this.inBackground(chatId, topicId, () => this.conflicts.list(chatId, topicId));
        return;
      case "link":
        await this.remoteAccess.show(chatId, topicId, this.options.eva.status().remoteAccess);
        return;
      case "update":
        this.inBackground(chatId, topicId, () => this.updates.offer(chatId, topicId));
        return;
      case "logs": {
        const asked = Number.parseInt(rest[0] ?? "", 10);
        // The core gives at most this many, so a larger count must not look as if it worked.
        const count = Number.isNaN(asked) || asked < 1 ? defaultLogCount : Math.min(asked, maxLogEntries);
        const entries = this.options.eva.recentLogs({ minimumLevel: "warn", limit: count });
        for (const part of splitForTelegram(describeLogEntries(entries), messageLimit))
          await this.send(chatId, topicId, part);
        if (asked > maxLogEntries)
          await this.send(chatId, topicId, `/logs shows at most ${String(maxLogEntries)} entries.`);
        return;
      }
      case "restart": {
        const running = this.options.eva.status().busySessionIds.length;
        const warning =
          running === 0
            ? ""
            : `${String(running)} ${running === 1 ? "chat is" : "chats are"} running. A restart stops ${running === 1 ? "it" : "them"}. `;
        await this.send(chatId, topicId, `${warning}Restart Eva now?`, {
          inline_keyboard: [[button("Restart", "r:now", "danger")]],
        });
        return;
      }
      case "projects":
        await this.projects.list(chatId, topicId, rest.join(" "));
        return;
      default:
        await this.send(chatId, topicId, helpText(commands), helpKeyboard());
    }
  }

  /**
   * /stop: the place's own chat first, then a run of Eva's work, which binds to its topic only at its
   * end (#687). As on the web, a message that waits behind the turn still runs, so the phone hears it.
   */
  private async stopWork(chatId: number, topicId: number | null): Promise<void> {
    const own = this.state.topics[keyOf(chatId, topicId)]?.sessionId ?? null;
    for (const sessionId of [own, this.evaWork.runningIn(chatId, topicId)]) {
      if (sessionId !== null && (await this.stopSession(chatId, topicId, sessionId))) return;
    }
    await this.send(chatId, topicId, "Eva is not working in this chat.");
  }

  /** Stops one running chat and says so in its topic. False when it was not running. */
  private async stopSession(chatId: number, topicId: number | null, sessionId: string): Promise<boolean> {
    const waiting = this.options.eva.sessions.waitingMessages(sessionId);
    if (!this.options.eva.sessions.stop(sessionId)) return false;
    if (this.state.topics[keyOf(chatId, topicId)]?.sessionId === sessionId) this.stoppedSessions.add(sessionId);
    await this.send(chatId, topicId, `Stopping.${waitingText(waiting)}`);
    return true;
  }

  /**
   * Runs a slow command (a git sync, an update) outside the poll loop, so /stop and the buttons
   * still answer while it runs. It sends a first line at once, then the result.
   */
  private runApart(chatId: number, topicId: number | null, firstLine: string, work: () => Promise<string>): void {
    this.inBackground(chatId, topicId, async () => {
      await this.send(chatId, topicId, firstLine);
      await this.send(chatId, topicId, await work());
    });
  }

  private inBackground(chatId: number, topicId: number | null, work: () => Promise<void>): void {
    void (async (): Promise<void> => {
      try {
        await work();
      } catch (error) {
        await this.send(chatId, topicId, `The command failed: ${this.describeError(error)}`);
      }
    })();
  }

  /**
   * /new: a topic with its own chat, and the model picker first (lessons 41, 61). The words after
   * the command wait for the pick, so the first turn already runs on the chosen model.
   */
  private async openChat(chatId: number, fromTopicId: number | null, firstMessage: string): Promise<void> {
    const opened = await this.openTopicChat(chatId, fromTopicId, "Send /new again");
    if (opened === null) return;
    // The person typed /new in another place, and must learn where the new chat went: a new topic
    // is easy to miss.
    if (opened.topicId !== null)
      await this.send(
        chatId,
        fromTopicId,
        `The new chat is in ${topicName(chatId, opened.topicId, "New chat", this.username)}.`,
      );
    if (firstMessage.length > 0) this.firstMessages.set(opened.sessionId, firstMessage);
    const question =
      firstMessage.length > 0
        ? "Which model for this chat? Your message goes once you pick one."
        : "Which model for this chat?";
    await this.send(chatId, opened.topicId, question, {
      inline_keyboard: [
        modelAliases.map((model) => ({
          text: modelTierName(model),
          callback_data: `m:${opened.sessionId}:${model}`,
        })),
      ],
    });
  }

  /**
   * The vault structure news: a new chat that runs the vault-upgrade skill (#773). A plain request,
   * as the web app sends: Eva routes no slash command into a chat.
   */
  private async startVaultUpgrade(chatId: number): Promise<void> {
    // Two upgrade chats on one vault would change the same notes at once.
    const running = this.upgradeSessionId;
    if (this.upgradeStarting || (running !== null && this.options.eva.sessions.isActive(running))) {
      await this.send(chatId, null, "The upgrade already runs.");
      return;
    }
    this.upgradeStarting = true;
    try {
      const opened = await this.openTopicChat(chatId, null, "Press Update the vault again");
      if (opened === null) return;
      this.upgradeSessionId = opened.sessionId;
      await this.forward(chatId, opened.topicId, vaultUpgradeRequest);
    } finally {
      this.upgradeStarting = false;
    }
  }

  /** A new topic with a new Assistant chat, or the main chat when the group has no topics. Null when it could not open. */
  private async openTopicChat(
    chatId: number,
    fromTopicId: number | null,
    retry: string,
  ): Promise<{ readonly topicId: number | null; readonly sessionId: string } | null> {
    let topicId: number | null = null;
    try {
      const topic = await this.sender.createTopic(chatId, "New chat", "assistant", noRepeatPolicy);
      topicId = topic.message_thread_id;
    } catch (error) {
      // Only a chat with no topics resets the main chat (lesson 61); any other refusal keeps it.
      const refusal = topicRefusalOf(error, chatId);
      if (refusal !== "no_topics") {
        await this.send(
          chatId,
          fromTopicId,
          refusal === "no_rights" ? noTopicRightsText : topicNotOpenedText(this.describeError(error), retry),
        );
        return null;
      }
      const current = this.state.topics[keyOf(chatId, null)];
      if (current !== undefined && this.options.eva.sessions.isActive(current.sessionId)) {
        // Never reset a chat while its turn runs (lesson 49).
        await this.send(chatId, null, `Eva is still working in this chat. ${retry} when she finishes.`);
        return null;
      }
      await this.send(
        chatId,
        null,
        "Topics are not available in this chat, so the new chat continues here. The earlier history of this chat is set aside.",
      );
    }
    const session = this.options.eva.createAssistantSession({
      source: "telegram",
      ...(topicId === null ? {} : { telegramTopicId: topicId }),
    });
    // A new picker in the main chat replaces the old one, whose words can no longer go.
    const replaced = this.state.topics[keyOf(chatId, topicId)];
    if (replaced !== undefined) this.firstMessages.delete(replaced.sessionId);
    this.state.topics[keyOf(chatId, topicId)] = {
      sessionId: session.id,
      openedByEva: topicId !== null,
      renamed: false,
    };
    this.saveState();
    return { topicId, sessionId: session.id };
  }

  /**
   * A button of the /new picker. The picker stays in the topic, so a later press changes the model
   * of a started chat (issue 545). That loses the cache (lesson 41), so the phone hears the cost.
   */
  private async chooseModel(
    chatId: number,
    topicId: number | null,
    sessionId: string,
    model: ModelAlias,
  ): Promise<void> {
    // A /new without topics sets the main chat's earlier chat aside, but its picker stays on screen.
    const current = this.state.topics[keyOf(chatId, topicId)];
    if (current !== undefined && current.sessionId !== sessionId) {
      await this.send(chatId, topicId, "This button belongs to an earlier chat, so the model stays.");
      return;
    }
    try {
      const before = this.options.eva.sessions.get(sessionId);
      // A closed chat takes no next turn, so a new model would never answer.
      if (before.closed) {
        await this.send(chatId, topicId, closedChatText);
        return;
      }
      if (before.modelAlias === model) {
        // A new chat hears nothing, as for any first choice.
        if (before.turns.length === 0) {
          await this.sendFirstMessage(chatId, topicId, sessionId);
          return;
        }
        await this.send(chatId, topicId, `This chat already uses ${modelTierName(model)}.`);
        return;
      }
      const session = this.options.eva.sessions.setModel(sessionId, model);
      if (session.turns.length === 0) {
        await this.sendFirstMessage(chatId, topicId, sessionId);
        return;
      }
      await this.send(
        chatId,
        topicId,
        `The next answer uses ${modelTierName(model)}. It reads the whole chat again, so it is slower and costs more.`,
      );
    } catch (error) {
      if (isEvaError(error, "session_not_found")) {
        await this.send(chatId, topicId, "This chat no longer exists, so the model stays.");
        return;
      }
      if (!isEvaError(error, "session_busy")) throw error;
      await this.send(chatId, topicId, "Eva is still working in this chat. Change the model when she finishes.");
    }
  }

  /** The words of a `/new <words>`, once the model is picked. */
  private async sendFirstMessage(chatId: number, topicId: number | null, sessionId: string): Promise<void> {
    const text = this.firstMessages.get(sessionId);
    if (text === undefined) return;
    this.firstMessages.delete(sessionId);
    await this.forward(chatId, topicId, text);
  }

  private async forward(chatId: number, topicId: number | null, text: string): Promise<boolean> {
    const key = keyOf(chatId, topicId);
    let entry = this.state.topics[key];
    if (entry === undefined || !this.sessionExists(entry.sessionId)) {
      const session = this.options.eva.createAssistantSession({
        source: "telegram",
        ...(topicId === null ? {} : { telegramTopicId: topicId }),
      });
      entry = { sessionId: session.id, openedByEva: false, renamed: true };
      this.state.topics[key] = entry;
      this.saveState();
    }
    // Eva reused the clone of a closed chat (issue 521): the core refuses the message, so the phone hears why.
    if (this.options.eva.sessions.get(entry.sessionId).closed) {
      await this.send(chatId, topicId, closedChatText);
      return false;
    }
    // A gone or refused file stops the message, and the phone hears why (#706).
    try {
      this.options.eva.checkMessage(entry.sessionId, text);
    } catch (error) {
      await this.send(chatId, topicId, `The message was not sent: ${this.describeError(error)}`);
      return false;
    }
    // Work that waited in the inbox at a stop still goes to the core: its update is confirmed, so
    // nothing would bring it back. The core runs the turn, and the next bot shows its answer.
    // startTyping() starts nothing after a stop.
    this.startTyping(chatId, topicId, entry.sessionId);
    // A message before the model pick: the words of `/new <words>` still come first.
    const first = this.firstMessages.get(entry.sessionId);
    this.firstMessages.delete(entry.sessionId);
    if (first !== undefined) void this.options.eva.sessions.send(entry.sessionId, first, "telegram");
    void this.options.eva.sessions.send(entry.sessionId, text, "telegram");
    return true;
  }

  private async handleButton(query: NonNullable<TelegramUpdate["callback_query"]>): Promise<void> {
    const chatId = query.message?.chat.id;
    const isAllowed = chatId !== undefined && chatId === this.allowedChatId && this.isAllowedSender(query.from?.id);
    // Telegram no longer gives the message (date 0), so the topic is unknown: an answer could reach the wrong chat.
    if (query.message?.date === 0) {
      await this.sender.quietCall("answerCallbackQuery", {
        callback_query_id: query.id,
        ...(isAllowed ? { text: oldButtonText } : {}),
      });
      return;
    }
    const [kind, first, second, third] = (query.data ?? "").split(":");
    // The answer to a calendar question: the id is all between the first and the last colon, and can hold a colon.
    const calendarAnswer = /^k:(.+):(apply|restore|complete|clear)$/u.exec(query.data ?? "");
    if (kind === "p" && first !== undefined) {
      await this.pressReply(query, isAllowed, first);
      return;
    }
    if (kind === "q" && first !== undefined) {
      if (isAllowed) await this.approvals.pressQuestion(query, first, second, third);
      else await this.sender.quietCall("answerCallbackQuery", { callback_query_id: query.id });
      return;
    }
    // A request card answers its press itself: the request can be closed, or the card older than the bot.
    if (kind === "a" && first !== undefined && isAllowed) {
      await this.approvals.press(query, first, second);
      return;
    }
    if (kind === "w" && first === "again" && isAllowed) {
      await this.approvals.showWaiting(query);
      return;
    }
    const isDeviceAnswer = kind === "l" && first !== undefined && (second === "allow" || second === "deny");
    // The device answer comes first, so the reply to the press can say that the request expired.
    const deviceAnswered = isAllowed && isDeviceAnswer ? this.options.eva.deviceLogins.answer(first, second) : null;
    const answerText = deviceAnswered === false ? deviceExpiredText : second === "allow" ? "Allowed" : "Denied";
    // A tap on New chat opens a topic that is easy to miss, so the tap gets a short sign.
    const newChat = isAllowed && kind === "h" && first === "new";
    await this.sender.quietCall("answerCallbackQuery", {
      callback_query_id: query.id,
      ...(isAllowed && isDeviceAnswer ? { text: answerText } : newChat ? { text: "Opening a new chat." } : {}),
    });
    if (!isAllowed) return;
    if (isDeviceAnswer) {
      await this.approvals.close(first, answerText);
    } else if (kind === "m" && first !== undefined && modelAliases.includes(second as ModelAlias)) {
      await this.chooseModel(chatId, topicOf(query.message), first, second as ModelAlias);
    } else if (kind === "d" && first !== undefined) {
      await this.chats.pressDelete(chatId, topicOf(query.message), first);
    } else if (kind === "j" && first !== undefined && second !== undefined) {
      const topicId = topicOf(query.message);
      this.inBackground(chatId, topicId, () => this.projects.press(chatId, topicId, first, second));
    } else if (kind === "o" && first !== undefined) {
      await this.chats.continueChat(chatId, topicOf(query.message), first);
    } else if (kind === "f" && first !== undefined) {
      await this.files.sendOffered(chatId, topicOf(query.message), first);
    } else if (kind === "s" && first !== undefined) {
      await this.evaWork.press(chatId, topicOf(query.message), query.message?.message_id, first, second);
    } else if (kind === "c" && first !== undefined && second !== undefined) {
      const topicId = topicOf(query.message);
      this.inBackground(chatId, topicId, () => this.conflicts.pick(chatId, topicId, first, second));
    } else if (kind === "t" && (first === "install" || first === "sign_in" || first === "serve")) {
      const topicId = topicOf(query.message);
      this.inBackground(chatId, topicId, () => this.remoteAccess.run(chatId, topicId, first));
    } else if (kind === "u" && (first === "next" || /^\d+\.\d+\.\d+$/.test(first ?? ""))) {
      const topicId = topicOf(query.message);
      // "next" is what the policy allows: a version, or the newest commit of a source checkout.
      const version = first === "next" ? undefined : first;
      if (second !== "go" && version !== undefined) await this.updates.show(chatId, topicId, version);
      else if (second === "go") {
        await this.removeButtonsOf(query);
        this.runApart(chatId, topicId, version === undefined ? "Updating…" : `Updating to ${version}…`, async () => {
          const update = await this.options.eva.updateNow(version);
          return update === null ? "This Eva cannot update herself." : describeUpdate(update);
        });
      }
    } else if (kind === "h" && first !== undefined && isHelpAction(first)) {
      // The same handler as the typed command, in the topic of the button.
      await this.handleCommand(chatId, topicOf(query.message), first, [], "");
    } else if (kind === "v" && first === "upgrade") {
      await this.startVaultUpgrade(chatId);
    } else if (kind === "v" && first === "places") {
      this.runApart(chatId, topicOf(query.message), "Creating the places…", async () =>
        describeVaultPlaces(await this.options.eva.createVaultPlaces()),
      );
    } else if (kind === "k" && calendarAnswer !== null) {
      const [, thingId = "", text = "restore"] = calendarAnswer;
      const answer = text as CalendarAnswer;
      const topicId = topicOf(query.message);
      this.runApart(chatId, topicId, calendarAnswerWork[answer], async () => {
        await this.options.eva.answerThingCalendar(thingId, answer);
        // Only after the answer: an answer that must wait for a turn keeps its buttons for a second tap.
        await this.removeButtonsOf(query);
        return "Done.";
      });
    } else if (kind === "r" && first === "now") {
      const topicId = topicOf(query.message);
      await this.removeButtonsOf(query);
      if (this.restarting) {
        await this.send(chatId, topicId, "Eva restarts already.");
        return;
      }
      await this.send(chatId, topicId, "Restarting… Eva answers again in a moment.");
      this.restartEva();
    }
  }

  /**
   * Takes the buttons off the pressed message, for a button that must act once. Its guard lives in
   * memory, so a tap after Eva is back, such as on Restart, would act again.
   */
  private async removeButtonsOf(query: NonNullable<TelegramUpdate["callback_query"]>): Promise<void> {
    const message = query.message;
    if (message?.message_id !== undefined) await removeButtons(this.sender, message.chat.id, message.message_id);
  }

  /** A suggested reply goes as a typed message of that topic, so it waits in line as one (#1128). */
  private async pressReply(
    query: NonNullable<TelegramUpdate["callback_query"]>,
    isAllowed: boolean,
    buttonId: string,
  ): Promise<void> {
    const message = query.message;
    const topicId = topicOf(message);
    const reply =
      isAllowed && message !== undefined
        ? this.replies.press(buttonId, {
            chatId: message.chat.id,
            topicId,
            sessionId: this.state.topics[keyOf(message.chat.id, topicId)]?.sessionId,
          })
        : null;
    await this.sender.quietCall("answerCallbackQuery", {
      callback_query_id: query.id,
      ...(isAllowed && reply === null ? { text: goneReplyText } : {}),
    });
    if (reply === null || message === undefined) return;
    const chatId = message.chat.id;
    const key = keyOf(chatId, topicId);
    // As a typed text: in line behind a slow message of the topic, such as a voice note, and with its checks.
    const idle = this.inbox.isIdle(key);
    const done = this.inbox.add(
      key,
      async () => {
        // The edit follows the send, so the topic never claims a reply that Eva refused.
        const sent = await this.deliverText(chatId, topicId, reply.text, "");
        const messageId = reply.messageId ?? message.message_id;
        if (messageId !== undefined) await this.replies.showChosen(chatId, messageId, reply.text, sent);
      },
      (error) => this.failedUpdate({ update_id: 0, callback_query: query }, error),
    );
    if (idle) await done;
  }

  /** Registers the suggested replies of a finished answer at once, and returns their send for the turn end (#1128). */
  private offerReplies(
    event: Extract<SessionEvent, { kind: "turn_finished" | "turn_failed" }>,
    target: { readonly chatId: number; readonly topicId: number | null },
    answer: string | null,
  ): () => Promise<void> {
    const offers = event.kind === "turn_finished" && answer !== null && this.isAssistantChat(event.sessionId);
    const replies = offers ? extractFileMarkers(answer).replies : [];
    return this.replies.offer(event.sessionId, target.chatId, target.topicId, replies);
  }

  /** A Project chat stays a plain harness (AGENTS.md), so it offers no suggested replies. */
  private isAssistantChat(sessionId: string): boolean {
    return this.sessionExists(sessionId) && chatKind(this.options.eva.sessions.get(sessionId)) === "assistant";
  }

  private async onEvent(event: SessionEvent): Promise<void> {
    this.drafts.observe(event);
    // The messages hold finished blocks only: a growing message would hit the edit limits. The
    // live preview shows the pieces. A piece must never release a held block (issue 117).
    if (event.kind === "text_delta") return;
    if (event.kind === "turn_finished" || event.kind === "turn_failed") this.drafts.end(event.sessionId);
    // A draft call that still runs would show its preview over the answer or the card.
    if (event.kind === "turn_finished" || event.kind === "turn_failed" || event.kind === "approval_needed")
      void this.inOrder(event.sessionId, () => this.drafts.settled(event.sessionId));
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
      if (event.stopped !== true) this.resumeTyping(event.sessionId);
      // After the card, which can still wait in the chat's order.
      await this.inOrder(event.sessionId, () => this.approvals.resolved(event));
      return;
    }
    // Eva waits for the person now, so the phone must not show that she works.
    if (event.kind === "approval_needed") this.pauseTyping(event.sessionId);
    if (event.kind === "session_deleted") {
      await this.chats.forgetDeletedChat(event.sessionId, event.heirId);
      return;
    }
    if (event.kind === "project_work_started") {
      await this.chats.showProjectWork(event);
      return;
    }
    // A topic opens for this chat: its events wait, so the topic shows them in order.
    if (this.chats.wait(event)) return;
    await this.dispatch(event, null);
  }

  /** Shows one event of a chat where the chat lives. */
  private async dispatch(event: SessionEvent, waitedAnswer: string | null): Promise<void> {
    // The engine sends the limit after the first answer text. The line waits for the turn end, so
    // it never releases a held block early, and the answer still rings the phone (issue #40).
    if (event.kind === "usage_limit") {
      this.holdUsageLine(event);
      return;
    }
    // The topic shows each message from `message_received`, so the whole message of the turn adds nothing.
    // A turn start must never release a held block. It waits with the other events while a topic
    // opens, so it ends the offer of the turn before it (#1128).
    if (event.kind === "turn_started") {
      // Only the newest answer offers replies, and none while a turn runs, as in the web app.
      void this.inOrder(event.sessionId, this.replies.withdraw(event.sessionId));
      return;
    }
    const target = targetOf(this.state, event.sessionId, this.allowedChatId);
    if (target === null) {
      // A topic that opens later in this turn missed these blocks, so it shows the whole answer at the turn end.
      if (event.kind === "text") this.lateTopics.add(event.sessionId);
      if (event.kind === "turn_finished" || event.kind === "turn_failed") {
        this.lateTopics.delete(event.sessionId);
        // A run of Eva's work has no topic until its end, and a quiet run never gets one (#687).
        this.stopTyping(event.sessionId);
        // Never sent, so its warning key stays free for a chat in Telegram.
        this.takeUsageLines(event.sessionId);
        this.stoppedSessions.delete(event.sessionId);
        this.answers.delete(event.sessionId);
        this.evaWork.forget(event.sessionId);
      }
      // Every attached front end shows an approval, also for a chat that lives elsewhere.
      if (event.kind === "approval_needed" && this.allowedChatId !== null) {
        const chatId = this.allowedChatId;
        const title = this.options.eva.sessions.list().find((session) => session.id === event.sessionId)?.title;
        // In the same order as its close, which then always finds the card.
        await this.inOrder(event.sessionId, () => this.approvals.show(chatId, null, event, title ?? "another chat"));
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
      void this.inOrder(event.sessionId, async () => {
        await this.sendBlock(target.chatId, target.topicId, held, quiet);
        this.drafts.sent(event.sessionId, held.messageId);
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
        await this.inOrder(event.sessionId, () => this.approvals.show(target.chatId, target.topicId, event, null));
        return;
      case "message_received":
        // Its turn starts now, so Telegram shows that Eva works.
        this.startTyping(target.chatId, target.topicId, event.sessionId, event.origin === "schedule");
        // The web chat shows every message, so the topic shows the ones that Telegram did not send.
        // The prompt of a run of Eva's work stays out: the topic shows only its answer.
        if (event.origin === "telegram" || event.origin === "schedule") return;
        // In the chat's order: a long message goes in parts, and the answer must not come between them.
        await this.inOrder(event.sessionId, async () => {
          await this.sender.sendPlain(target.chatId, target.topicId, messageText(event));
        });
        return;
      case "history_lost":
        await this.inOrder(event.sessionId, async () => {
          await this.send(target.chatId, target.topicId, "The earlier history of this chat is lost.");
        });
        return;
      case "session_closed":
        await this.inOrder(event.sessionId, async () => {
          await this.send(target.chatId, target.topicId, closedChatText);
        });
        return;
      case "notice":
        // Plain text: a reason from the system, such as a path, is no Markdown. Quiet, because
        // only the block that ends the turn rings the phone (issue #40).
        await this.inOrder(event.sessionId, async () => {
          await this.sender.sendPlain(target.chatId, target.topicId, event.text, true);
        });
        return;
      case "session_renamed":
        await this.renameTopic(target.chatId, target.topicId, event.title, {
          automatic: event.automatic === true,
          firstLine: event.firstLine === true,
        });
        return;
      case "turn_finished":
      case "turn_failed": {
        this.stopTyping(event.sessionId);
        const stopped = this.stoppedSessions.delete(event.sessionId);
        const usage = this.takeUsageLines(event.sessionId);
        if (this.lateTopics.delete(event.sessionId)) {
          // The record holds a finished turn before its end event, so the whole answer comes from there.
          const recorded =
            event.kind === "turn_finished" ? (waitedAnswer ?? this.chats.lastAnswerOf(event.sessionId)) : null;
          const answer = recorded ?? (this.pendingText.get(event.sessionId) ?? []).join("\n\n");
          this.pendingText.delete(event.sessionId);
          const sendReplies = this.offerReplies(event, target, answer);
          await this.inOrder(event.sessionId, async () => {
            const markers = extractFileMarkers(answer);
            const sent =
              markers.text.length > 0 && (await this.sender.sendAnswer(target.chatId, target.topicId, markers.text));
            if (markers.show.length > 0) await this.sendPageLine(target.chatId, target.topicId, event.sessionId);
            for (const path of markers.attach) await this.files.sendVaultFile(target.chatId, target.topicId, path);
            if (markers.offer.length > 0) await this.files.offerFiles(target.chatId, target.topicId, markers.offer);
            await this.sendUsageLines(usage, target.chatId, target.topicId);
            await sendReplies();
            if (event.kind === "turn_failed")
              await this.send(target.chatId, target.topicId, stopped ? "Stopped." : `The turn failed: ${event.reason}`);
            else if (!sent && markers.show.length === 0 && markers.attach.length === 0)
              await this.send(target.chatId, target.topicId, doneText);
          });
          return;
        }
        // The record holds the whole answer before the end event, as the web app reads it.
        const sendReplies = this.offerReplies(event, target, waitedAnswer ?? this.chats.lastAnswerOf(event.sessionId));
        await this.inOrder(event.sessionId, async () => {
          const answer = this.answers.get(event.sessionId);
          this.answers.delete(event.sessionId);
          // A file named twice goes once, and attach wins over offer, also across blocks.
          const offers = [...(answer?.offered ?? [])].filter((path) => answer?.attached.has(path) !== true);
          // The person must hear the end of each turn once. The last block made a sound, unless a
          // tool call came after it or the turn wrote no text. The line belongs to the answer, so it comes first.
          const rang = answer?.rang === true;
          if (answer?.shown === true) await this.sendPageLine(target.chatId, target.topicId, event.sessionId, rang);
          if (offers.length > 0) await this.files.offerFiles(target.chatId, target.topicId, offers);
          await this.sendUsageLines(usage, target.chatId, target.topicId);
          await sendReplies();
          // A failure always says why, with a sound.
          if (event.kind === "turn_failed")
            await this.send(target.chatId, target.topicId, stopped ? "Stopped." : `The turn failed: ${event.reason}`);
          else if (!rang && answer?.shown !== true) await this.send(target.chatId, target.topicId, doneText);
        });
        return;
      }
      default:
        return;
    }
  }

  /** Keeps the line of a usage limit for the turn end, with the warning key that it marks once it is sent. */
  private holdUsageLine(event: Extract<SessionEvent, { kind: "usage_limit" }>): void {
    // A refusal always shows, because it explains the failed turn. With no reset time, the key could never change.
    const key =
      event.status === "warning" && event.resetsAt !== null
        ? `${event.window} ${event.resetsAt} ${String(Math.floor((event.usedPercent ?? 0) / 10))}`
        : null;
    const held = this.usageLines.get(event.sessionId) ?? [];
    if (key !== null && (this.shownUsageWarnings.has(key) || held.some((line) => line.key === key))) return;
    // A server clock is often UTC, so the reset time uses the person's time zone setting.
    const timeZone = this.options.eva.publicSettings().config.timeZone ?? undefined;
    const now = (this.options.clock ?? systemClock).now();
    const clock = this.options.eva.displayFormat().clock;
    const text = describeUsageLimit(event, now, timeZone, clock);
    const html = usageLimitHtml(event, now, timeZone, clock);
    this.usageLines.set(event.sessionId, [...held, { key, text, html }]);
  }

  /** Taken at the turn-end event, so a slow send never picks up a line of the next turn. */
  private takeUsageLines(sessionId: string): readonly UsageLine[] {
    const lines = this.usageLines.get(sessionId) ?? [];
    this.usageLines.delete(sessionId);
    return lines;
  }

  /**
   * Quiet, because the answer or the failure next to it rings the phone. A warning goes once for
   * each window, reset time and 10% step, so a person still learns that the limit gets closer.
   */
  private async sendUsageLines(lines: readonly UsageLine[], chatId: number, topicId: number | null): Promise<void> {
    for (const line of lines) {
      if (line.key !== null && this.shownUsageWarnings.has(line.key)) continue;
      const sent = await this.sender.sendHtml(chatId, topicId, line.html, line.text, true);
      if (sent !== null && line.key !== null) this.shownUsageWarnings.add(line.key);
    }
  }

  /** Runs a send after every earlier send of the same chat. A failed send never blocks the next one. */
  private inOrder(sessionId: string, send: () => Promise<void>): Promise<void> {
    const next = (this.outbox.get(sessionId) ?? Promise.resolve()).then(send).catch((error: unknown) => {
      this.sender.logFailedCall("send", error);
    });
    this.outbox.set(sessionId, next);
    return next.then(() => {
      if (this.outbox.get(sessionId) === next) this.outbox.delete(sessionId);
    });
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
    const sent = markers.text.length > 0 && (await this.sender.sendAnswer(chatId, topicId, markers.text, quiet));
    if (markers.show.length > 0) answer.shown = true;
    answer.rang = !quiet && sent;
    for (const path of markers.attach) {
      if (answer.attached.has(path)) continue;
      answer.attached.add(path);
      // A file always makes a sound.
      answer.rang = true;
      await this.files.sendVaultFile(chatId, topicId, path);
    }
    for (const path of markers.offer) answer.offered.add(path);
  }

  /** Telegram has no safe frame for a page (#1129), so it gets a line, never the HTML file. */
  private async sendPageLine(chatId: number, topicId: number | null, sessionId: string, quiet = false): Promise<void> {
    const url = this.options.eva.status().remoteAccess?.url ?? null;
    await this.sender.sendPlain(chatId, topicId, pageLine(url, sessionId), quiet);
  }

  /**
   * Gives the chat's topic its new title. A rename by the person reaches every chat topic, because
   * the name is the person's choice. A model's name is automatic, so lesson 125 limits it to the
   * topics that Eva opened. A schedule's topic holds every run of the schedule, so a rename of one
   * run keeps the schedule's name.
   */
  private async renameTopic(
    chatId: number,
    topicId: number | null,
    title: string,
    { automatic, firstLine }: { readonly automatic: boolean; readonly firstLine: boolean },
  ): Promise<void> {
    if (topicId === null || isScheduleTopic(this.state, topicId)) return;
    const entry = this.state.topics[keyOf(chatId, topicId)];
    if (automatic && entry?.openedByEva !== true) return;
    // The first message must not replace a name that the topic already has, from Eva or from the person.
    if (firstLine && entry?.renamed === true) return;
    if (entry !== undefined && !entry.renamed) {
      entry.renamed = true;
      this.saveState();
    }
    try {
      await this.sender.callWithRetry("editForumTopic", { chat_id: chatId, message_thread_id: topicId, name: title });
    } catch (error) {
      // The same title again is how the person retries a refused rename, so a topic with that name is fine.
      if (isTopicNotModified(error)) return;
      // The chat already says that the rename worked, so a topic that keeps its old name must say why.
      this.sender.logFailedCall("editForumTopic", error);
      await this.send(chatId, topicId, `Telegram did not rename this topic: ${this.describeError(error)}`);
    }
  }

  private restartEva(): void {
    this.restarting = true;
    this.options.eva.restart();
  }

  private send(chatId: number, topicId: number | null, text: string, replyMarkup?: unknown): Promise<number | null> {
    return this.sender.send(chatId, topicId, text, replyMarkup);
  }

  /**
   * Shows that Eva works: the live preview in a private chat, else "typing". A run of Eva's work shows
   * "typing" only: it can end quiet, with no message that would remove a draft.
   */
  private startTyping(chatId: number, topicId: number | null, sessionId: string, typingOnly = false): void {
    // stop() cleared every timer, and a new one would never end.
    if (this.isStopped()) return;
    const only = typingOnly || this.typingPlaces.get(sessionId)?.typingOnly === true;
    this.typingPlaces.set(sessionId, { chatId, topicId, typingOnly: only });
    // While a request or a question waits, Eva waits for the person: "typing" would say she works.
    if (this.typingTimers.has(sessionId) || this.waitsForPerson(sessionId)) return;
    // A draft shows that Eva works by itself, so the chat gets no "typing" next to it.
    if (!only && this.drafts.start(sessionId, chatId, topicId)) return;
    const typing = (): void => {
      void this.options.api
        .call("sendChatAction", { chat_id: chatId, action: "typing", ...threadOf(topicId) })
        .catch(() => undefined);
    };
    typing();
    this.typingTimers.set(sessionId, setInterval(typing, this.options.typingIntervalMs ?? 4_000));
  }

  private stopTyping(sessionId: string): void {
    this.pauseTyping(sessionId);
    this.drafts.end(sessionId);
    this.typingPlaces.delete(sessionId);
  }

  private pauseTyping(sessionId: string): void {
    this.drafts.pause(sessionId);
    const timer = this.typingTimers.get(sessionId);
    if (timer !== undefined) clearInterval(timer);
    this.typingTimers.delete(sessionId);
  }

  /** After the last answer to a request, "typing" comes back while the turn goes on. */
  private resumeTyping(sessionId: string): void {
    const place = this.typingPlaces.get(sessionId);
    if (place !== undefined) this.startTyping(place.chatId, place.topicId, sessionId, place.typingOnly);
  }

  private waitsForPerson(sessionId: string): boolean {
    return this.options.eva.sessions.pendingApprovals().some((pending) => pending.sessionId === sessionId);
  }

  private isAllowedSender(userId: number | undefined): boolean {
    return this.allowedUserId === null || userId === this.allowedUserId;
  }

  private sessionExists(sessionId: string): boolean {
    return this.options.eva.sessions.list().some((session) => session.id === sessionId);
  }

  /** An error for the chat: a Telegram URL holds the bot token, and a tool's message can hold any secret (lesson 95). */
  private describeError(error: unknown): string {
    return this.options.eva.redact(error instanceof Error ? error.message : String(error));
  }

  private saveState(): void {
    saveBotState(this.options.statePath, this.state);
  }

  /**
   * Pairs the chat, says what to do next, and sends the open problems: an alert that came
   * before the pairing had no chat to go to.
   */
  private async pair(chatId: number, userId: number | null): Promise<void> {
    this.allowedChatId = chatId;
    this.allowedUserId = userId;
    if (forgetOtherChats(this.state, chatId)) this.saveState();
    this.options.onPaired(chatId, userId);
    await this.send(chatId, null, pairedText, helpKeyboard());
    // Apart from the poll loop: a 429 on the menu must not hold the first messages.
    void this.registerCommands();
    for (const problem of this.options.eva.status().problemDetails) {
      if (problem.hidden) continue;
      await this.sendAlert({ key: problem.key, level: problem.level, message: problem.message, at: problem.since });
    }
  }

  /** What Telegram says about the paired chat when a call to it fails or works. */
  private chatWatch(): ChatWatch {
    return {
      moved: (from, to) => {
        this.moveChat(from, to);
      },
      reachable: (chatId, problem) => {
        if (chatId === this.allowedChatId) this.options.eva.reportProblem(blockedProblemKey, problem);
      },
    };
  }

  /**
   * A basic group becomes a supergroup with a new id when the person turns on topics. The pairing
   * and the topics follow it, or the bot would stop answering in the group.
   */
  private moveChat(from: number, to: number): void {
    if (from !== this.allowedChatId) return;
    this.allowedChatId = to;
    this.options.onPaired(to, this.allowedUserId);
    if (moveChat(this.state, from, to)) this.saveState();
    void this.registerCommands();
    this.options.logger?.log("info", "The paired Telegram group became a supergroup; Eva follows it.");
  }
}

/** The line after "Stopping." when messages wait behind the stopped turn: they run next, together. */
function waitingText(waiting: number): string {
  if (waiting === 0) return "";
  const what = waiting === 1 ? "1 message waits" : `${String(waiting)} messages wait`;
  return ` ${what}, and Eva works on ${waiting === 1 ? "it" : "them"} next. Send /stop again to stop that too.`;
}

/** A message that another front end or Eva sent. A project work result shows as a short summary. */
function messageText(event: Extract<SessionEvent, { kind: "message_received" }>): string {
  const report = event.projectReport;
  if (report === undefined) return `Message: ${event.text}`;
  return reportText(report);
}
