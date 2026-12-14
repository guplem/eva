/** The bot's state file: the poll offset, and the chat of each topic. */
import { readJsonTolerant, writeFileAtomic } from "../../shared/files.ts";

interface TopicEntry {
  readonly sessionId: string;
  readonly openedByEva: boolean;
  renamed: boolean;
}

export interface BotState {
  offset: number;
  /**
   * The bot of the offset and the topics: update ids and topics belong to one bot. Missing in a
   * file from before Eva kept it.
   */
  botId?: number;
  /** When the last update came (ISO time), for the poll from offset 0 after a quiet day. */
  lastUpdateAt?: string;
  /** Key: `<chatId>:<topicId>` or `<chatId>:main`. */
  topics: Record<string, TopicEntry>;
  /** The topic of each schedule, by schedule id. */
  scheduleTopics: Record<string, number>;
}

export function loadBotState(path: string): BotState {
  const read = readJsonTolerant(path);
  if (read.ok && typeof read.value === "object" && read.value !== null) {
    const value = read.value as Record<string, unknown>;
    // A hand edit can leave null or a list in a part: that part starts empty, and the rest stays.
    if (typeof value["offset"] === "number") {
      const botId = value["botId"];
      const lastUpdateAt = value["lastUpdateAt"];
      return {
        offset: value["offset"],
        ...(typeof botId === "number" ? { botId } : {}),
        ...(typeof lastUpdateAt === "string" ? { lastUpdateAt } : {}),
        topics: recordOr(value["topics"]) as BotState["topics"],
        scheduleTopics: recordOr(value["scheduleTopics"]) as BotState["scheduleTopics"],
      };
    }
  }
  return { offset: 0, topics: {}, scheduleTopics: {} };
}

/** The bot's id: the number before ":" in its token. Only the id is kept: the token is a secret. */
export function botIdOf(token: string): number | null {
  const id = /^(\d+):/.exec(token)?.[1];
  return id === undefined ? null : Number(id);
}

/**
 * Fits the state to the bot of the token. The offset and the topics of another bot mean nothing
 * to this one: an old offset can skip every update, even the pairing code. True when it changed.
 */
export function adoptBot(state: BotState, botId: number): boolean {
  if (state.botId === botId) return false;
  if (state.botId !== undefined) {
    state.offset = 0;
    for (const key of Object.keys(state.topics)) Reflect.deleteProperty(state.topics, key);
    for (const key of Object.keys(state.scheduleTopics)) Reflect.deleteProperty(state.scheduleTopics, key);
  }
  state.botId = botId;
  return true;
}
function recordOr(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function saveBotState(path: string, state: BotState): void {
  writeFileAtomic(path, JSON.stringify(state, null, 2) + "\n");
}

/** The chat and the topic that a key of the topic map names. */
export function placeOf(key: string): { chatId: number; topicId: number | null } {
  const [chat, topic] = key.split(":");
  return { chatId: Number(chat), topicId: topic === "main" ? null : Number(topic) };
}

/** Gives the topics of a chat that Telegram moved their new chat id. True when one moved. */
export function moveChat(state: BotState, from: number, to: number): boolean {
  let moved = false;
  for (const [key, entry] of Object.entries(state.topics)) {
    const place = placeOf(key);
    if (place.chatId !== from) continue;
    Reflect.deleteProperty(state.topics, key);
    state.topics[`${String(to)}:${place.topicId === null ? "main" : String(place.topicId)}`] = entry;
    moved = true;
  }
  return moved;
}

/**
 * Where a chat lives in the paired chat, or null when no topic and no main chat there shows it.
 * A place in another chat never counts: after a new pairing, others may read the old chat.
 */
export function targetOf(
  state: BotState,
  sessionId: string,
  pairedChat: number | null,
): { chatId: number; topicId: number | null } | null {
  for (const [key, entry] of Object.entries(state.topics)) {
    const place = placeOf(key);
    if (entry.sessionId === sessionId && place.chatId === pairedChat) return place;
  }
  return null;
}

/**
 * Forgets the topics of every chat but the paired one. A schedule topic names no chat, so a
 * dropped chat takes every schedule topic with it: the next firing opens a new one. True when
 * anything went.
 */
export function forgetOtherChats(state: BotState, pairedChat: number): boolean {
  let dropped = false;
  for (const key of Object.keys(state.topics)) {
    if (placeOf(key).chatId === pairedChat) continue;
    Reflect.deleteProperty(state.topics, key);
    dropped = true;
  }
  if (!dropped) return false;
  for (const key of Object.keys(state.scheduleTopics)) Reflect.deleteProperty(state.scheduleTopics, key);
  return true;
}

/** A schedule's topic holds all its firings, so a delete or a rename of one firing keeps it. */
export function isScheduleTopic(state: BotState, topicId: number): boolean {
  return Object.values(state.scheduleTopics).includes(topicId);
}
