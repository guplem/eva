/**
 * Eva's work in Telegram (#1417): the /evawork list, and each Thing's topic, which gets its runs and
 * their answers (lessons 70, 126).
 */
import type { Eva } from "../../core/eva.ts";
import { button } from "./telegram-buttons.ts";
import type { EvaWorkEvent } from "../../core/things/eva-work-runner.ts";
import type { ThingCard } from "../../core/things/thing-requests.ts";
import type { Things } from "../../core/things/things.ts";
import { EvaError } from "../../shared/errors.ts";
import { TelegramError, type TelegramApi } from "./telegram-api.ts";
import { isMessageNotModified } from "./telegram-cards.ts";
import { buttonsPerMessage, type TelegramFiles } from "./telegram-files.ts";
import { keyOf } from "./telegram-messages.ts";
import type { TelegramSender } from "./telegram-sender.ts";
import type { BotState } from "./telegram-state.ts";
import { extractFileMarkers } from "../../shared/file-markers.ts";
import { pageLine } from "./telegram-pages.ts";

export interface TelegramEvaWorkOptions {
  readonly api: TelegramApi;
  readonly sender: TelegramSender;
  readonly files: TelegramFiles;
  readonly eva: Eva;
  /** The bot's state; Eva's work keeps its topics in it (stored as `scheduleTopics`). */
  readonly state: BotState;
  readonly saveState: () => void;
  /** The paired chat, or null before the pairing. */
  readonly pairedChat: () => number | null;
  /** Shows "typing" in the topic until the chat's turn ends. */
  readonly startTyping: (chatId: number, topicId: number | null, sessionId: string) => void;
  /** Stops "typing": a run of Eva's work ends with its answer, not with a turn end in the topic. */
  readonly stopTyping: (sessionId: string) => void;
}

export class TelegramEvaWork {
  private readonly options: TelegramEvaWorkOptions;
  /**
   * The chat of the run that works now, by place. The topic binds to a run only at its end (#687),
   * so /stop reads the run here.
   */
  private readonly running: Map<string, string>;

  constructor(options: TelegramEvaWorkOptions) {
    this.options = options;
    this.running = new Map();
  }

  /** The chat of the run that works in this place now, or null. */
  runningIn(chatId: number, topicId: number | null): string | null {
    return this.running.get(keyOf(chatId, topicId)) ?? null;
  }

  /** A run's chat ended or went. A quiet run sends no answer, so only its turn end or its delete ends the entry. */
  forget(sessionId: string): void {
    for (const [place, running] of this.running) if (running === sessionId) this.running.delete(place);
  }

  /** /evawork: every Thing of Eva's work with its state, a remove button each, and the broken files. */
  async list(chatId: number, topicId: number | null): Promise<void> {
    const listing = this.listing();
    await this.options.sender.send(chatId, topicId, listing.text, listing.markup);
  }

  /**
   * A Remove button. Its first tap only asks; "Keep" shows the list again. A remove only marks the
   * Thing as deleted, and Eva erases it after 30 days. Each step replaces the buttons' message, so an
   * old question never stays.
   */
  async press(
    chatId: number,
    topicId: number | null,
    messageId: number | undefined,
    thingId: string,
    step: string | undefined,
  ): Promise<void> {
    const read = this.read();
    if (read.kind === "failed") {
      await this.options.sender.send(chatId, topicId, readFailedText);
      return;
    }
    const thing = read.kind === "ok" ? read.answer.things.find((card) => card.id === thingId) : undefined;
    if (thing === undefined) {
      await this.options.sender.send(chatId, topicId, `No work ${thingId} exists.`);
      return;
    }
    const name = nameOf(thing);
    if (step === "no") {
      const listing = this.listing();
      await this.replace(chatId, topicId, messageId, listing.text, listing.markup);
      return;
    }
    if (step !== "yes") {
      await this.replace(chatId, topicId, messageId, `Remove ${name}?`, {
        inline_keyboard: [
          [button("Remove", `s:${thingId}:yes`, "danger"), { text: "Keep", callback_data: `s:${thingId}:no` }],
        ],
      });
      return;
    }
    try {
      await this.options.eva.things.change({ action: "delete", reference: thing.id, owner: "eva" });
    } catch {
      await this.replace(chatId, topicId, messageId, `No work ${thingId} exists.`);
      return;
    }
    await this.replace(chatId, topicId, messageId, `Removed ${name}. Eva erases it in 30 days.`);
  }

  /** Eva's Things that are not finished. Only a missing vault is an expected answer. */
  private read(): ReadResult {
    try {
      return { kind: "ok", answer: this.options.eva.things.list(".eva/Things", false, "eva") };
    } catch (error) {
      return error instanceof EvaError && error.code === "vault_not_found" ? { kind: "no_vault" } : { kind: "failed" };
    }
  }

  /** The text and the buttons of the /evawork answer. */
  private listing(): { readonly text: string; readonly markup?: unknown } {
    const read = this.read();
    if (read.kind === "no_vault") return { text: "No vault is configured, so there is no work of Eva." };
    if (read.kind === "failed") return { text: readFailedText };
    const { things, broken } = read.answer;
    const lines = things.map((card) => `• ${nameOf(card)}, ${stateOf(card)}`);
    if (broken.length > 0)
      lines.push("", "Files of Eva's work with problems:", ...broken.map((file) => `• ${file.path}: ${file.reason}`));
    if (lines.length === 0) return { text: "No work of Eva. Ask Eva to add some." };
    return {
      text: lines.join("\n"),
      ...(!things.some(canRemove)
        ? {}
        : {
            markup: {
              inline_keyboard: things
                .filter(canRemove)
                .slice(0, buttonsPerMessage)
                .map((card) => [{ text: `Remove ${nameOf(card)}`, callback_data: `s:${card.id}` }]),
            },
          }),
    };
  }

  /** Edits the message of a button. A message that Telegram no longer edits gets a new one instead. */
  private async replace(
    chatId: number,
    topicId: number | null,
    messageId: number | undefined,
    text: string,
    markup?: unknown,
  ): Promise<void> {
    if (messageId !== undefined) {
      try {
        await this.options.sender.callWithRetry("editMessageText", {
          chat_id: chatId,
          message_id: messageId,
          text,
          ...(markup === undefined ? {} : { reply_markup: markup }),
        });
        return;
      } catch (error) {
        // A second tap asks for the same edit: the message shows it already, so a new one would repeat it.
        if (isMessageNotModified(error)) return;
        this.options.sender.logFailedCall("editMessageText", error);
      }
    }
    await this.options.sender.send(chatId, topicId, text, markup);
  }

  /** Runs and answers of Eva's work. Nothing goes out before the pairing. */
  async onEvent(event: EvaWorkEvent): Promise<void> {
    const chatId = this.options.pairedChat();
    if (chatId === null) return;
    const { sender } = this.options;
    const topicId = await this.topic(chatId, event.thingId, event.name);
    if (event.kind === "eva_work_answered") {
      await this.sendAnswer(chatId, topicId, event);
      return;
    }
    // The topic gets the run's chat only when the run ends: a quiet run must leave nothing in it (#687).
    if (event.sessionId !== null) {
      this.running.set(keyOf(chatId, topicId), event.sessionId);
      this.options.startTyping(chatId, topicId, event.sessionId);
    }
    if (event.text !== null) await sender.send(chatId, topicId, event.text);
    if (event.file !== null) await this.options.files.sendVaultFile(chatId, topicId, event.file);
  }

  /** The end of a run with something to tell: its whole answer, its files, and a failure. */
  private async sendAnswer(
    chatId: number,
    topicId: number | null,
    event: Extract<EvaWorkEvent, { kind: "eva_work_answered" }>,
  ): Promise<void> {
    const { sender, state, files } = this.options;
    this.options.stopTyping(event.sessionId);
    if (this.running.get(keyOf(chatId, topicId)) === event.sessionId) this.running.delete(keyOf(chatId, topicId));
    const current = state.topics[keyOf(chatId, topicId)];
    const busy = current !== undefined && this.options.eva.sessions.isBusy(current.sessionId);
    // Never take a chat from a turn that runs (lesson 49): then a reply goes to that chat, not to this run.
    if (!busy) {
      // Each run is a fresh chat in the Thing's topic (lesson 126).
      state.topics[keyOf(chatId, topicId)] = { sessionId: event.sessionId, openedByEva: true, renamed: true };
      this.options.saveState();
    }
    const markers = extractFileMarkers(event.text);
    if (markers.text.length > 0) await sender.sendAnswer(chatId, topicId, markers.text);
    if (markers.show.length > 0)
      await sender.sendPlain(
        chatId,
        topicId,
        pageLine(this.options.eva.status().remoteAccess?.url ?? null, event.sessionId),
      );
    for (const path of markers.attach) await files.sendVaultFile(chatId, topicId, path);
    if (markers.offer.length > 0) await files.offerFiles(chatId, topicId, markers.offer);
    if (event.failure !== null) await sender.send(chatId, topicId, `The turn failed: ${event.failure}`);
  }

  /** The Thing's topic. A topic deleted in the app answers a typing action with 400, so a new one opens (lesson 70). */
  private async topic(chatId: number, thingId: string, name: string): Promise<number | null> {
    const { api, state } = this.options;
    const existing = state.scheduleTopics[thingId];
    if (existing !== undefined) {
      try {
        await api.call("sendChatAction", { chat_id: chatId, action: "typing", message_thread_id: existing });
        return existing;
      } catch (error) {
        if (!(error instanceof TelegramError && error.code === 400)) return existing;
      }
    }
    try {
      const topic = await this.options.sender.createTopic(chatId, name, "schedule");
      state.scheduleTopics[thingId] = topic.message_thread_id;
      this.options.saveState();
      return topic.message_thread_id;
    } catch {
      return null;
    }
  }
}

type ReadResult =
  | { readonly kind: "ok"; readonly answer: ReturnType<Things["list"]> }
  | { readonly kind: "no_vault" }
  | { readonly kind: "failed" };

const readFailedText = "Eva's work could not be read. Try again in a moment.";

/**
 * A file with no stored id has a `path:` id, and a long id breaks the 64 bytes that Telegram allows
 * in callback data. Such a Thing shows in the list with no Remove button.
 */
function canRemove(card: ThingCard): boolean {
  return !card.id.startsWith("path:") && new TextEncoder().encode(`s:${card.id}:yes`).length <= 64;
}

function nameOf(card: ThingCard): string {
  return card.name ?? card.id;
}

/** A plain word for the state. The list hides finished Things, so no word for "finished" is needed. */
function stateOf(card: ThingCard): string {
  if (card.evaWork?.enabled === false) return "off";
  return card.nextExecutionDate === null
    ? card.state === "ready"
      ? "ready"
      : "waiting"
    : `next: ${card.nextExecutionDate.replace("T", " ")}`;
}
