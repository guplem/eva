/**
 * The browser's `speechSynthesis` behind the speech seam of the read aloud player (#1252). Each browser has its own
 * faults, so this module keeps the work-arounds in one place, with a fake synthesis and clock in its tests.
 */
import type { Speech, SpokenPart } from "./read-aloud-player.ts";

/** The part of `SpeechSynthesisUtterance` that read aloud uses. */
export interface UtteranceLike {
  text: string;
  lang: string;
  rate: number;
  volume: number;
  voice: VoiceLike | null;
  onboundary: ((event: { readonly name: string; readonly charIndex: number }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { readonly error: string }) => void) | null;
}

export interface VoiceLike {
  readonly voiceURI: string;
  readonly lang: string;
}

/** The part of `speechSynthesis` that read aloud uses. */
export interface SynthesisLike {
  readonly speaking: boolean;
  readonly pending: boolean;
  readonly paused: boolean;
  speak(utterance: UtteranceLike): void;
  cancel(): void;
  getVoices(): readonly VoiceLike[];
}

export interface SpeechClock {
  now(): number;
  later(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface BrowserSpeech extends Speech {
  /** Lets a later speak work on Safari for iOS, which speaks only after a press. Call it in a press. */
  unlock(): void;
  /** True when the voice says nothing and waits for nothing, as after a hidden page on a phone. */
  stalled(): boolean;
}

/** Chrome can drop a speak that comes just after a cancel, so the next speak waits this long. */
export const afterCancelMs = 60;

export function createBrowserSpeech(
  synthesis: SynthesisLike,
  utterance: (text: string) => UtteranceLike,
  clock: SpeechClock,
): BrowserSpeech {
  // Chrome can free an utterance that nothing holds before it ends, and then it never sends `end`.
  let speaking: UtteranceLike | null = null;
  let waiting: unknown = null;
  let cancelledAt = Number.NEGATIVE_INFINITY;
  let unlocked = false;

  const speak = (part: SpokenPart): void => {
    const spoken = utterance(part.text);
    spoken.lang = part.language;
    spoken.rate = part.rate;
    const voice = synthesis.getVoices().find((candidate) => candidate.voiceURI === part.voiceId);
    if (voice !== undefined) {
      spoken.voice = voice;
      spoken.lang = voice.lang;
    }
    spoken.onboundary = (event) => {
      if (event.name === "word") part.onWord(event.charIndex);
    };
    spoken.onend = () => {
      if (speaking === spoken) speaking = null;
      part.onEnd();
    };
    spoken.onerror = (event) => {
      if (speaking === spoken) speaking = null;
      part.onError(event.error);
    };
    speaking = spoken;
    const wait = cancelledAt + afterCancelMs - clock.now();
    if (wait <= 0) {
      synthesis.speak(spoken);
      return;
    }
    waiting = clock.later(() => {
      waiting = null;
      synthesis.speak(spoken);
    }, wait);
  };

  return {
    speak,
    cancel() {
      if (waiting !== null) clock.clear(waiting);
      waiting = null;
      // Just after a speak, some browsers still say that nothing speaks, so a part that this module handed over counts.
      const busy = speaking !== null || synthesis.speaking || synthesis.pending;
      speaking = null;
      if (!busy) return;
      synthesis.cancel();
      cancelledAt = clock.now();
    },
    unlock() {
      if (unlocked || synthesis.speaking) return;
      unlocked = true;
      // Safari can ignore an empty text, so the unlock says a space with no sound.
      const silent = utterance(" ");
      silent.volume = 0;
      synthesis.speak(silent);
    },
    stalled() {
      if (waiting !== null) return false;
      return synthesis.paused || (!synthesis.speaking && !synthesis.pending);
    },
  };
}
