/**
 * The read aloud settings of this page (#1252). The vault holds them, so the page loads them once and Settings
 * puts each saved change here.
 */
import { defaultReadAloud, readAloudFrom, type AutoRead, type ReadAloudSettings } from "../../../shared/read-aloud.ts";

let settings: ReadAloudSettings = defaultReadAloud;
const listeners = new Set<() => void>();
/** True when the last message that this page sent held text from a voice note. */
let lastSentByVoice = false;

export function readAloudSettings(): ReadAloudSettings {
  return settings;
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
  fetchSettings: () => Promise<{ readonly config: { readonly readAloud?: unknown } }>,
): Promise<void> {
  try {
    setReadAloudSettings(readAloudFrom((await fetchSettings()).config.readAloud));
  } catch {
    // The page reads with the settings that it has, and the next load tries again.
  }
}

export function noteSentByVoice(byVoice: boolean): void {
  lastSentByVoice = byVoice;
}

export function sentByVoice(): boolean {
  return lastSentByVoice;
}

/** True when a new answer starts to read by itself. A hidden page never speaks: the person is not there. */
export function autoReads(autoRead: AutoRead, byVoice: boolean, visible: boolean): boolean {
  if (!visible) return false;
  return autoRead === "always" || (autoRead === "voiceNote" && byVoice);
}
