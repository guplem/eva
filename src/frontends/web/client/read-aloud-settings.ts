/**
 * The read aloud settings of this page (#1252). The vault holds them, so the page loads them once and Settings
 * puts each saved change here.
 */
import { defaultReadAloud, readAloudFrom, type AutoRead, type ReadAloudSettings } from "../../../shared/read-aloud.ts";

let settings: ReadAloudSettings = defaultReadAloud;
/** Eva's answer language, such as "Spanish": the first language to read when the person chose none. */
let answerLanguage: string | null = null;
const listeners = new Set<() => void>();
/** The last message that this page sent: its chat, and whether it held text from a voice note. */
export interface SentMessage {
  /** Null for the first message of a new chat, which has no id yet. */
  readonly chatId: string | null;
  readonly byVoice: boolean;
}

let sent: SentMessage | null = null;

export function readAloudSettings(): ReadAloudSettings {
  return settings;
}

export function readAloudAnswerLanguage(): string | null {
  return answerLanguage;
}

export function subscribeReadAloudSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setReadAloudSettings(next: ReadAloudSettings): void {
  settings = next;
  for (const listener of listeners) listener();
}

/** Takes the settings of the core. A failed load keeps the ones that the page has. */
export async function loadReadAloudSettings(
  fetchSettings: () => Promise<{
    readonly config: { readonly readAloud?: unknown; readonly language?: string | null };
  }>,
): Promise<void> {
  try {
    const { config } = await fetchSettings();
    answerLanguage = config.language ?? null;
    setReadAloudSettings(readAloudFrom(config.readAloud));
  } catch {
    // The page reads with the settings that it has, and the next load tries again.
  }
}

export function noteSent(chatId: string | null, byVoice: boolean): void {
  sent = { chatId, byVoice };
}

export function lastSent(): SentMessage | null {
  return sent;
}

/**
 * True when a new answer starts to read by itself. Only the page that sent the message speaks, and only for the chat
 * of that message: a phone on the desk must not speak for a message from the computer. A hidden page never speaks.
 */
export function autoReads(
  autoRead: AutoRead,
  last: SentMessage | null,
  chatId: string,
  /** True for the first answer of the chat. */
  firstTurn: boolean,
  visible: boolean,
): boolean {
  if (!visible || last === null) return false;
  if (last.chatId !== chatId && !(last.chatId === null && firstTurn)) return false;
  return autoRead === "always" || (autoRead === "voiceNote" && last.byVoice);
}
