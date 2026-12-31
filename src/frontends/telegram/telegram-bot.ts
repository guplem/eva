/**
 * Eva in a Telegram chat, ported from Wall-I v1 with lessons 56 to 63
 * and 123 to 127. Each topic is one chat of the instance's single conversation list;
 * a message outside every topic belongs to the main chat.
 * This class starts and stops the bot, reads the updates, checks who sent each one, and picks its handler.
 */
import type { Eva } from "../../core/eva.ts";
import { type Clock, systemClock } from "../../shared/clock.ts";
import type { Logger } from "../../shared/logger.ts";
import type { TelegramApi } from "./telegram-api.ts";
import { migrationOf, type ChatWatch } from "./telegram-chat-watch.ts";
import { helpKeyboard } from "./telegram-help.ts";
import { parseText, unknownCommandText } from "./telegram-incoming.ts";
import {
  locationThanks,
  receivedFileOf,
  threadOf,
  topicOf,
  unreadableContentOf,
  type TelegramMessage,
  type TelegramUpdate,
} from "./telegram-messages.ts";
import { buildTelegramWiring, type TelegramWiring } from "./telegram-wiring.ts";
import { TelegramPairedChat } from "./telegram-paired-chat.ts";
import { pairedText, TelegramPairing } from "./telegram-pairing.ts";
import { isWebhookConflict, PollHealth, sleepUntilAborted, within, type TelegramPollState } from "./telegram-poll.ts";
import { noRetryPolicy, sendPolicy, telegramMessageLimit } from "./telegram-sender.ts";
import { registerMenus, setUpBot, type BotInfo } from "./telegram-setup.ts";
import { adoptBot, forgetOtherChats, loadBotState, saveBotState, type BotState } from "./telegram-state.ts";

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

/** The longest wait of a stop for the poll loop, and then for the confirm of the offset. */
const stopWaitMs = 2_000;
const editText = "Eva does not read edits. Send the message again.";
/** The edited messages that already got the edit sentence. Old ones go first, so the set stays small. */
const answeredEditsLimit = 200;
const pollProblemKey = "telegram_poll";
const blockedProblemKey = "telegram_blocked";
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
  private readonly paired: TelegramPairedChat;
  private readonly pairing: TelegramPairing;
  private readonly poll: PollHealth;
  private readonly wiring: TelegramWiring;
  private readonly unsubscribe: () => void;
  private readonly unsubscribeEvaWork: () => void;
  private readonly unsubscribeAlerts: () => void;
  private readonly detachDeviceApprover: () => void;
  private running = false;
  /** The poll loop that run() started, so a stop can wait for it. */
  private loop: Promise<void> | null;
  /** Aborts at stop(), so a wait in the loop ends at once. */
  private stopping: AbortController;
  private readonly answeredEdits: Set<string>;
  /** The bot's own name from getMe, so a command for another bot in a group is not Eva's. Null until known. */
  private username: string | null;

  constructor(options: TelegramBotOptions) {
    this.options = options;
    this.stopping = new AbortController();
    this.loop = null;
    this.answeredEdits = new Set();
    this.username = null;
    const { eva } = options;
    const clock = options.clock ?? systemClock;
    const logger = options.logger === undefined ? {} : { logger: options.logger };
    this.poll = new PollHealth({
      clock,
      report: (problem) => {
        eva.problems.report(pollProblemKey, problem);
      },
      describeError: (error) => this.describeError(error),
      ...logger,
    });
    const state = loadBotState(options.statePath);
    this.state = state;
    const newBot = options.botId !== undefined && options.botId !== null && adoptBot(state, options.botId);
    // A topic of a chat paired before must not get answers or Allow cards: others may read it.
    const oldChats = options.allowedChatId !== null && forgetOtherChats(state, options.allowedChatId);
    if (newBot || oldChats) this.saveState();
    this.paired = new TelegramPairedChat({
      allowedChatId: options.allowedChatId,
      allowedUserId: options.allowedUserId,
      state,
      saveState: () => {
        this.saveState();
      },
      onPaired: options.onPaired,
    });
    this.pairing = new TelegramPairing(clock);
    this.wiring = buildTelegramWiring({
      api: options.api,
      eva,
      statePath: options.statePath,
      state,
      saveState: () => {
        this.saveState();
      },
      paired: this.paired,
      chatWatch: this.chatWatch(),
      commands,
      clock,
      ...logger,
      ...(options.typingIntervalMs === undefined ? {} : { typingIntervalMs: options.typingIntervalMs }),
      ...(options.transcribe === undefined ? {} : { transcribe: options.transcribe }),
      ...(options.classicMessages === undefined ? {} : { classicMessages: options.classicMessages }),
      sleep: (ms) => this.sleep(ms),
      stopSignal: () => this.stopping.signal,
      describeError: (error) => this.describeError(error),
      username: () => this.username,
      failedPress: (query, error) => this.failedUpdate({ update_id: 0, callback_query: query }, error),
    });
    const { approvals, evaWork } = this.wiring;
    this.unsubscribe = eva.sessions.subscribe((event) => {
      void this.wiring.events.onEvent(event);
      if (event.kind === "session_archived" && event.remindedBranchId !== undefined)
        void this.wiring.alerts.sendReminder(
          event.sessionId,
          event.onlyBranch === true ? event.remindedBranchId : null,
        );
    });
    this.unsubscribeEvaWork = eva.evaWork.onRun((event) => evaWork.onEvent(event));
    this.unsubscribeAlerts = eva.problems.onAlert((alert) => this.wiring.alerts.send(alert));
    // The paired chat confirms each new browser of the web UI.
    this.detachDeviceApprover = eva.deviceLogins.attachApprover({
      name: "Telegram",
      canApprove: () => this.paired.chat() !== null,
      ask: (request) => {
        const chatId = this.paired.chat();
        if (chatId !== null) void approvals.askDeviceLogin(chatId, request);
      },
      // Another approver, such as the web page, may answer first. Then the buttons must go.
      settled: (id, answer) => {
        void approvals.close(id, answer === "allow" ? "Allowed" : "Denied");
      },
    });
  }

  async registerCommands(): Promise<void> {
    // It runs once at the start: a menu that gives up stays missing until the next start.
    await registerMenus(this.wiring.sender, commands, this.paired.chat());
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
        sender: this.wiring.sender,
        state: this.state,
        saveState: () => {
          // After a stop, the state file belongs to the next bot, which does the open steps again.
          if (!this.isStopped()) this.saveState();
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
    await this.wiring.sender.quietCall("deleteWebhook", {}, sendPolicy);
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
      this.wiring.sender.logFailedCall("getMe", error);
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
      if (isWebhookConflict(error)) await this.wiring.sender.quietCall("deleteWebhook", {}, noRetryPolicy);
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
    if (message?.chat.id !== this.paired.chat() || !this.paired.isAllowedSender(senderId)) return;
    await this.wiring.sender.quietCall(
      "sendMessage",
      {
        chat_id: message.chat.id,
        text: `The message failed: ${this.describeError(error)}`.slice(0, telegramMessageLimit),
        ...threadOf(topicOf(message)),
      },
      noRetryPolicy,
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
    this.options.eva.problems.report(pollProblemKey, null);
    this.options.eva.problems.report(blockedProblemKey, null);
    this.detachDeviceApprover();
    this.wiring.typing.stopAll();
    this.wiring.drafts.stop();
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
    if (message.chat.id !== this.paired.chat() || !this.paired.isAllowedSender(message.from?.id)) return false;
    // The time of the move, not of its arrival: a backlog after a restart must not look new.
    const sentAt = message.edit_date ?? message.date;
    this.options.eva.location.save(
      { latitude: location.latitude, longitude: location.longitude, accuracy: location.horizontal_accuracy ?? null },
      "telegram",
      sentAt === undefined ? new Date() : new Date(sentAt * 1000),
      shared,
    );
    return true;
  }

  private async handle(update: TelegramUpdate): Promise<void> {
    if (update.stopped_message_generation !== undefined) {
      await this.wiring.stop.stopTapped(update.stopped_message_generation);
      return;
    }
    if (update.callback_query !== undefined) {
      await this.wiring.presses.handle(update.callback_query);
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
      await this.wiring.sender.send(chatId, topicOf(message), locationThanks(message));
      return;
    }
    const topicId = topicOf(message);
    const text = (message.text ?? message.caption ?? "").trim();
    const file = receivedFileOf(message);
    const unreadable = unreadableContentOf(message);
    if (text.length === 0 && file === null && message.voice === undefined && unreadable === null) return;

    if (this.paired.chat() === null) {
      const answer = this.pairing.answer(chatId, text, this.options.pairingCode);
      if (answer.kind === "paired") await this.pair(chatId, message.from?.id ?? null);
      else if (answer.kind === "reply") await this.wiring.sender.send(chatId, null, answer.text);
      return;
    }
    if (chatId !== this.paired.chat() || !this.paired.isAllowedSender(message.from?.id)) {
      const inPairedChat = chatId === this.paired.chat();
      const reply = this.pairing.strangerReply(chatId, message.from?.id ?? null, inPairedChat);
      if (reply !== null) await this.wiring.sender.send(chatId, inPairedChat ? topicId : null, reply);
      return;
    }
    const failed = (error: unknown): Promise<void> => this.failedUpdate(update, error);
    if (message.voice !== undefined) {
      this.wiring.inbox.receiveVoice(chatId, topicId, message, message.voice, failed);
      return;
    }
    // Before the text: a sticker or a video can carry a caption, and the person must learn that Eva missed the rest.
    if (unreadable !== null) {
      const lost = text.length === 0 ? "" : " Your message was not sent.";
      await this.wiring.sender.send(chatId, topicId, `Eva cannot read ${unreadable} yet.${lost}`);
      return;
    }
    if (file !== null) {
      this.wiring.inbox.receiveFiles(chatId, topicId, message, failed);
      return;
    }
    const parsed = parseText(
      text,
      [...commands.map((command) => command.command), "start", "schedules"],
      this.username,
    );
    if (parsed.kind === "other_bot") return;
    if (parsed.kind === "unknown") {
      await this.wiring.sender.send(chatId, topicId, unknownCommandText(parsed.word));
      return;
    }
    if (parsed.kind === "command") {
      await this.wiring.commands.handle(chatId, topicId, parsed.name, parsed.rest, parsed.after);
      return;
    }
    const repliedTo = message.reply_to_message?.message_id;
    if (repliedTo !== undefined && (await this.wiring.questions.reply(chatId, repliedTo, text))) return;
    await this.wiring.inbox.receiveText(chatId, topicId, message, text, failed);
  }

  /** A failure apart from the poll loop still reaches the phone as a sentence. */
  private async failedUpdate(update: TelegramUpdate, error: unknown): Promise<void> {
    this.options.logger?.log("error", "A Telegram update failed.", { reason: String(error) });
    await this.replyToFailedUpdate(update, error);
  }

  /** Eva reads only new messages, so the person must learn that a changed text did not reach her. One sentence for each message. */
  private async answerEdit(message: TelegramMessage): Promise<void> {
    if ((message.text ?? message.caption ?? "").trim().length === 0) return;
    if (message.chat.id !== this.paired.chat() || !this.paired.isAllowedSender(message.from?.id)) return;
    const id = `${String(message.chat.id)}:${String(message.message_id)}`;
    if (this.answeredEdits.has(id)) return;
    this.answeredEdits.add(id);
    if (this.answeredEdits.size > answeredEditsLimit) {
      const oldest = this.answeredEdits.values().next().value;
      if (oldest !== undefined) this.answeredEdits.delete(oldest);
    }
    await this.wiring.sender.send(message.chat.id, topicOf(message), editText);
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
    this.paired.pair(chatId, userId);
    await this.wiring.sender.send(chatId, null, pairedText, helpKeyboard());
    // Apart from the poll loop: a 429 on the menu must not hold the first messages.
    void this.registerCommands();
    for (const problem of this.options.eva.status().problemDetails) {
      if (problem.hidden) continue;
      await this.wiring.alerts.send({
        key: problem.key,
        level: problem.level,
        message: problem.message,
        at: problem.since,
      });
    }
  }

  /** What Telegram says about the paired chat when a call to it fails or works. */
  private chatWatch(): ChatWatch {
    return {
      moved: (from, to) => {
        this.moveChat(from, to);
      },
      reachable: (chatId, problem) => {
        if (chatId === this.paired.chat()) this.options.eva.problems.report(blockedProblemKey, problem);
      },
    };
  }

  /**
   * A basic group becomes a supergroup with a new id when the person turns on topics. The pairing
   * and the topics follow it, or the bot would stop answering in the group.
   */
  private moveChat(from: number, to: number): void {
    if (!this.paired.move(from, to)) return;
    void this.registerCommands();
    this.options.logger?.log("info", "The paired Telegram group became a supergroup; Eva follows it.");
  }
}
