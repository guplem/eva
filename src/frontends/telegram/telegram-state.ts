/** The bot's state file: the poll offset, and the chat of each topic. */
import { readJsonTolerant, writeFileAtomic } from "../../shared/files.ts";

interface TopicEntry {
  readonly sessionId: string;
  readonly openedByEva: boolean;
  renamed: boolean;
}

export interface BotState {
  offset: number;
  /** Key: `<chatId>:<topicId>` or `<chatId>:main`. */
  topics: Record<string, TopicEntry>;
  /** The topic of each schedule, by schedule id. */
  scheduleTopics: Record<string, number>;
  /** The setup steps that Eva did for each bot, by bot id, such as "topics" (telegram-setup.ts). */
  botSetup?: Record<string, string[]>;
}

export function loadBotState(path: string): BotState {
  const read = readJsonTolerant(path);
  if (read.ok && typeof read.value === "object" && read.value !== null) {
    const value = read.value as Record<string, unknown>;
    // A hand edit can leave null or a list in a part: that part starts empty, and the rest stays.
    if (typeof value["offset"] === "number")
      return {
        offset: value["offset"],
        topics: recordOr(value["topics"]) as BotState["topics"],
        scheduleTopics: recordOr(value["scheduleTopics"]) as BotState["scheduleTopics"],
        botSetup: setupOf(value["botSetup"]),
      };
  }
  return { offset: 0, topics: {}, scheduleTopics: {}, botSetup: {} };
}

/** Only lists of words stay: a bad entry only means that Eva does its steps again. */
function setupOf(value: unknown): Record<string, string[]> {
  const setup: Record<string, string[]> = {};
  for (const [botId, steps] of Object.entries(recordOr(value)))
    if (Array.isArray(steps)) setup[botId] = steps.filter((step): step is string => typeof step === "string");
  return setup;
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

/** Where a chat lives in Telegram, or null when no topic and no main chat shows it. */
export function targetOf(state: BotState, sessionId: string): { chatId: number; topicId: number | null } | null {
  for (const [key, entry] of Object.entries(state.topics)) {
    if (entry.sessionId === sessionId) return placeOf(key);
  }
  return null;
}

/** A schedule's topic holds all its firings, so a delete or a rename of one firing keeps it. */
export function isScheduleTopic(state: BotState, topicId: number): boolean {
  return Object.values(state.scheduleTopics).includes(topicId);
}
