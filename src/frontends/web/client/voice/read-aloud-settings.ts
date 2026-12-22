/**
 * The read aloud settings of this page (#1252). The vault holds them, so the page loads them once and Settings
 * puts each saved change here.
 */
import {
  defaultReadAloud,
  readAloudFrom,
  type AutoRead,
  type ReadAloudSettings,
} from "../../../../shared/read-aloud.ts";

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
/** The count of changes, so a load that started before a change does not undo it. */
let changes = 0;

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
  changes += 1;
  settings = next;
  for (const listener of listeners) listener();
}

/** Takes the settings of the core. A failed load keeps the ones that the page has. */
export async function loadReadAloudSettings(
  fetchSettings: () => Promise<{
    readonly config: { readonly readAloud?: unknown; readonly language?: string | null };
  }>,
): Promise<void> {
  const before = changes;
  try {
    const { config } = await fetchSettings();
    answerLanguage = config.language ?? null;
    if (changes === before) setReadAloudSettings(readAloudFrom(config.readAloud));
  } catch {
    // The page reads with the settings that it has, and the next load tries again.
  }
}

export function noteSent(chatId: string | null, byVoice: boolean): void {
  sent = { chatId, byVoice };
}

/** The send failed, so no answer will come for it. */
export function forgetSent(): void {
  sent = null;
}

/**
 * The message that this page sent, for a new answer of a chat, and only once: a later turn of the chat, such as one
 * from Telegram or another tab, is no answer to this page. A message of a new chat had no id, so it goes to the first
 * answer of a chat.
 */
export function takeSentFor(chatId: string, firstTurn: boolean): SentMessage | null {
  if (sent === null) return null;
  if (sent.chatId !== chatId && !(sent.chatId === null && firstTurn)) return null;
  const taken = sent;
  sent = null;
  return taken;
}

/** True when a new answer starts to read by itself. A hidden page never speaks: the person is not there. */
export function autoReads(autoRead: AutoRead, sentHere: SentMessage | null, visible: boolean): boolean {
  if (!visible || sentHere === null) return false;
  return autoRead === "always" || (autoRead === "voiceNote" && sentHere.byVoice);
}
