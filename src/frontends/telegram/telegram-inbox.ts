/**
 * What the person sends to Eva: a text, a voice note or files. Each topic gets them in order, apart
 * from the poll loop. A text that meets an open question answers it, and an open request blocks it.
 */
import type { Eva } from "../../core/eva.ts";
import { chatKind } from "../../shared/chat-kind.ts";
import { isEvaError } from "../../shared/errors.ts";
import type { TelegramApprovals } from "./telegram-approvals.ts";
import type { TelegramFiles } from "./telegram-files.ts";
import type { TelegramForwarder } from "./telegram-forward.ts";
import { AlbumGatherer, replyContextOf, TopicQueue, withContext } from "./telegram-incoming.ts";
import { keyOf, receivedFileOf, type TelegramFile, type TelegramMessage } from "./telegram-messages.ts";
import type { TelegramQuestions } from "./telegram-questions.ts";
import type { TelegramReactions } from "./telegram-reactions.ts";
import type { TelegramSender } from "./telegram-sender.ts";
import type { BotState } from "./telegram-state.ts";
import { closedChatText } from "./telegram-texts.ts";

const waitsForButtonText = "Eva waits for your answer above. Press Allow or Deny. Your message was not sent.";
const unseenRequestText =
  "Eva waits for your answer to a request. Send /status and press Show them again. Your message was not sent.";
const questionWaitsText =
  "Eva waits for your answer to a question. To answer it, reply to its message. Your message was not sent.";

/** What a typed text meets: the one question that it answers, or a request that blocks it, with the line for the chat. */
type WaitingRequest =
  { readonly kind: "question"; readonly requestId: string } | { readonly kind: "blocked"; readonly text: string };

/** Tells the person that a message failed. The queue calls it, because the poll loop does not wait for the message. */
type Failed = (error: unknown) => Promise<void>;

export interface TelegramInboxOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
  /** The bot's state, with the chat of each topic. */
  readonly state: BotState;
  readonly files: TelegramFiles;
  readonly questions: TelegramQuestions;
  readonly approvals: TelegramApprovals;
  readonly reactions: TelegramReactions;
  readonly forwarder: TelegramForwarder;
  /** Turns a voice note into text. Without it, a voice note gets a sentence that says so. */
  readonly transcribe?: (audio: Uint8Array) => Promise<string>;
  /** Waits for the parts of an album, and returns early when the bot stops. */
  readonly sleep: (ms: number) => Promise<void>;
  /** An error for the chat, with the secrets removed. */
  readonly describeError: (error: unknown) => string;
  /** False for a chat that was deleted. */
  readonly sessionExists: (sessionId: string) => boolean;
}

export class TelegramInbox {
  private readonly options: TelegramInboxOptions;
  /** The received messages of each topic, in order, apart from the poll loop. */
  private readonly inbox: TopicQueue;
  private readonly albums: AlbumGatherer<TelegramMessage>;

  constructor(options: TelegramInboxOptions) {
    this.options = options;
    this.inbox = new TopicQueue();
    this.albums = new AlbumGatherer(options.sleep);
  }

  receiveVoice(
    chatId: number,
    topicId: number | null,
    message: TelegramMessage,
    voice: TelegramFile,
    failed: Failed,
  ): void {
    const context = replyContextOf(message);
    this.markReceived(chatId, topicId, message);
    void this.inbox.add(keyOf(chatId, topicId), () => this.forwardVoice(chatId, topicId, voice, context), failed);
  }

  receiveFiles(chatId: number, topicId: number | null, message: TelegramMessage, failed: Failed): void {
    // The photos of an album come as one update each: they go to Eva as one message, or they start a turn each.
    const album =
      message.media_group_id === undefined
        ? Promise.resolve([message])
        : this.albums.add(`${String(chatId)}:${message.media_group_id}`, message);
    this.markReceived(chatId, topicId, message);
    if (album !== null)
      void this.inbox.add(keyOf(chatId, topicId), async () => this.forwardFiles(chatId, topicId, await album), failed);
  }

  async receiveText(
    chatId: number,
    topicId: number | null,
    message: TelegramMessage,
    text: string,
    failed: Failed,
  ): Promise<void> {
    const context = replyContextOf(message);
    this.markReceived(chatId, topicId, message);
    await this.runInLine(
      chatId,
      topicId,
      async () => {
        await this.deliverText(chatId, topicId, text, context);
      },
      failed,
    );
  }

  /** Runs the work of a text after the earlier messages of its topic. */
  async runInLine(chatId: number, topicId: number | null, work: () => Promise<void>, failed: Failed): Promise<void> {
    const key = keyOf(chatId, topicId);
    // A text waits only behind a slow message of its topic; otherwise the loop handles it at once, as before.
    const idle = this.inbox.isIdle(key);
    const done = this.inbox.add(key, work, failed);
    if (idle) await done;
  }

  /** A message that waits behind a running turn gets a sign, so the person knows that Eva has it (#1383). */
  private markReceived(chatId: number, topicId: number | null, message: TelegramMessage): void {
    const sessionId = this.options.state.topics[keyOf(chatId, topicId)]?.sessionId;
    if (sessionId === undefined || message.message_id === undefined) return;
    // A message that answers a question or meets a card does not wait in line.
    if (!this.options.eva.sessions.isBusy(sessionId) || this.waitingRequest(chatId, topicId) !== null) return;
    this.options.reactions.received(chatId, message.message_id);
  }

  /**
   * What a typed text meets in its chat: the one open question, which it answers, or a request that
   * blocks it, with the line that says why. Null when the text goes to Eva. The core's open
   * requests decide, not the cards in memory, so this also works after a restart of the bot.
   */
  private waitingRequest(chatId: number, topicId: number | null): WaitingRequest | null {
    const sessionId = this.options.state.topics[keyOf(chatId, topicId)]?.sessionId;
    if (sessionId === undefined) return null;
    const open = this.options.eva.sessions.pendingApprovals().filter((request) => request.sessionId === sessionId);
    const questions = open.filter((request) => request.questions !== undefined);
    const known = questions.filter((request) => this.options.questions.has(request.requestId));
    const [question] = known;
    if (question !== undefined && questions.length === 1) return { kind: "question", requestId: question.requestId };
    // With two forms, a text cannot tell which one it answers: a reply to the form can.
    if (known.length > 0) return { kind: "blocked", text: questionWaitsText };
    // A card that this bot does not know, such as one from before a restart: /status shows it again.
    if (questions.length > 0) return { kind: "blocked", text: unseenRequestText };
    const permissions = open.filter((request) => request.questions === undefined);
    if (permissions.length === 0) return null;
    const shown = permissions.some((request) => this.options.approvals.showsCard(request.requestId));
    return { kind: "blocked", text: shown ? waitsForButtonText : unseenRequestText };
  }

  /**
   * Sends a typed text. While a request waits, the text would run after the answer and surprise
   * the person, so it is not sent. A plain text answers the one open question. A reply or a
   * forward could be meant for Eva or for the question, so it goes nowhere and says how to answer.
   */
  async deliverText(chatId: number, topicId: number | null, text: string, context: string): Promise<boolean> {
    const waiting = this.waitingRequest(chatId, topicId);
    if (waiting?.kind === "blocked") {
      await this.options.sender.send(chatId, topicId, waiting.text);
      return false;
    }
    if (waiting?.kind === "question") {
      if (context.length > 0) {
        await this.options.sender.send(chatId, topicId, questionWaitsText);
        return false;
      }
      if (await this.options.questions.answer(waiting.requestId, text)) return true;
    }
    return this.options.forwarder.forward(chatId, topicId, withContext(context, text));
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
      await this.options.sender.send(chatId, topicId, waiting.text);
      return;
    }
    const entry = this.options.state.topics[keyOf(chatId, topicId)];
    const existing = entry !== undefined && this.options.sessionExists(entry.sessionId) ? entry.sessionId : null;
    const chat = existing === null ? null : this.options.eva.sessions.get(existing);
    // Before the save: Eva may have given the clone of a closed chat to another chat (issue 521).
    if (chat?.closed === true) {
      await this.options.sender.send(chatId, topicId, closedChatText);
      return;
    }
    // Before the download: a file that cannot be kept must not leave Telegram, nor start a chat.
    // Every chat takes files: a chat in a project folder gets them in the vault too (#768).
    if (!(chat !== null && chatKind(chat) === "project") && this.options.eva.status().vaultPath === null) {
      await this.options.sender.send(chatId, topicId, "No vault is configured, so Eva cannot keep the file.");
      return;
    }
    try {
      this.options.eva.files.checkReceive(existing);
    } catch (error) {
      await this.options.sender.send(chatId, topicId, `Eva cannot keep the file: ${this.options.describeError(error)}`);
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
    await this.options.forwarder.forward(
      chatId,
      topicId,
      withContext(context, [caption, ...notes].join("\n\n").trim()),
    );
  }

  /** Downloads and saves one file. Null, after a sentence in the chat, when it fails. */
  private async keepFile(
    chatId: number,
    topicId: number | null,
    file: TelegramFile,
    existing: string | null,
  ): Promise<string | null> {
    const bytes = await this.options.files.download(chatId, topicId, file);
    if (bytes === null) return null;
    try {
      // A topic with no chat yet gets an Assistant chat when the message goes, so the file goes to .eva/scratch/.
      return this.options.eva.files.receive(file.file_name ?? "file", bytes, existing).note;
    } catch (error) {
      await this.options.sender.send(chatId, topicId, `Eva cannot keep the file: ${this.options.describeError(error)}`);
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
      await this.options.sender.send(chatId, topicId, waiting.text);
      return;
    }
    const transcribe = this.options.transcribe;
    if (transcribe === undefined) {
      await this.options.sender.send(
        chatId,
        topicId,
        "Voice notes are not set up on this machine. On Eva's page, open Settings, then Updates, and press Install voice notes.",
      );
      return;
    }
    const audio = await this.options.files.download(chatId, topicId, voice);
    if (audio === null) return;
    let heard: string;
    try {
      heard = (await transcribe(audio)).trim();
    } catch (error) {
      // The model can go away while Eva runs, and Eva's sentence then says how to set it up.
      if (isEvaError(error, "voice_unavailable")) {
        await this.options.sender.send(chatId, topicId, this.options.describeError(error));
        return;
      }
      await this.options.sender.send(
        chatId,
        topicId,
        `The voice note could not be transcribed: ${this.options.describeError(error)}`,
      );
      return;
    }
    if (heard.length === 0) {
      await this.options.sender.send(chatId, topicId, "The voice note holds no speech.");
      return;
    }
    await this.options.sender.send(chatId, topicId, `Heard: ${heard}`);
    await this.deliverText(chatId, topicId, heard, context);
  }
}
