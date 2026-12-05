/**
 * The player of read aloud (#1252). It speaks one part at a time through a speech seam, so a test replaces the
 * browser's voice with a fake. A pause or a seek cancels the speech and starts again from a word:
 * `speechSynthesis.pause()` is not reliable on Android.
 */
import { wordAt, type Reading } from "./read-aloud-text.ts";

/** One utterance, with the callbacks of its events. */
export interface SpokenPart {
  readonly text: string;
  /** The whole part, of which `text` is the end. A voice that makes the audio of a whole part makes it once (#1253). */
  readonly whole: string;
  /** The place in `whole` where `text` starts. */
  readonly offset: number;
  readonly language: string;
  /** The id of the voice, or null for the browser's voice of the language. */
  readonly voiceId: string | null;
  readonly rate: number;
  /** The place in `text` of the word that the voice starts to say. */
  readonly onWord: (charIndex: number) => void;
  readonly onEnd: () => void;
  readonly onError: (error: string) => void;
}

export interface Speech {
  speak(part: SpokenPart): void;
  /** Stops the speech. The browser may still end the canceled part, with or without an error. */
  cancel(): void;
  /** Gets the next part ready while a part speaks, so no silence waits for it. */
  prepare?(part: { readonly whole: string; readonly language: string }): void;
}

export interface PlayerState {
  /** The answer that the player reads, or null. */
  readonly id: string | null;
  readonly reading: Reading | null;
  /** The index of the word that the voice says, or said last. */
  readonly word: number;
  readonly playing: boolean;
  readonly speed: number;
  /** Why the voice stopped, or null. */
  readonly problem: string | null;
  /** True after the last part ended: play starts again from the first word. */
  readonly finished: boolean;
}

const idle: PlayerState = {
  id: null,
  reading: null,
  word: 0,
  playing: false,
  speed: 1,
  problem: null,
  finished: false,
};

/** Errors that only stop the voice, such as a phone call or another tab that speaks: they pause the reading. */
const interruptions: ReadonlySet<string> = new Set(["interrupted", "canceled"]);

export class ReadAloudPlayer {
  private current: PlayerState = idle;
  /** The number of the newest run. A part of an older run is canceled, so its events change nothing. */
  private run = 0;
  /** While the person drags the bar: null, or whether the reading played before the drag. */
  private dragFromPlaying: boolean | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly speech: Speech;
  private readonly voiceOf: (language: string) => string | null;

  constructor(speech: Speech, voiceOf: (language: string) => string | null) {
    this.speech = speech;
    this.voiceOf = voiceOf;
  }

  get state(): PlayerState {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Reads an answer from its first word. Another answer stops. */
  start(id: string, reading: Reading, speed: number): void {
    this.cancel();
    this.dragFromPlaying = null;
    this.set({ id, reading, word: 0, playing: false, speed, problem: null, finished: false });
    this.speakFrom(0);
  }

  play(): void {
    if (this.current.reading === null) return;
    this.dragFromPlaying = null;
    this.speakFrom(this.current.finished ? 0 : this.current.word);
  }

  pause(): void {
    this.cancel();
    this.dragFromPlaying = null;
    this.set({ playing: false });
  }

  /** Moves the place during a drag of the bar, with no speech: each step of a drag would restart the voice. */
  drag(word: number): void {
    if (this.dragFromPlaying === null) {
      this.dragFromPlaying = this.current.playing;
      if (this.current.playing) this.cancel();
    }
    this.set({ word, playing: false, finished: false });
  }

  /** Ends a drag. A reading that played goes on from the new place. */
  drop(): void {
    const wasPlaying = this.dragFromPlaying;
    this.dragFromPlaying = null;
    if (wasPlaying === true) this.speakFrom(this.current.word);
  }

  setSpeed(speed: number): void {
    this.set({ speed });
    if (this.current.playing) this.speakFrom(this.current.word);
  }

  stop(): void {
    this.cancel();
    this.dragFromPlaying = null;
    this.set(idle);
  }

  /** `next`: the part before it ended, so nothing speaks, and a cancel would only risk silence. */
  private speakFrom(word: number, next = false): void {
    const reading = this.current.reading;
    if (reading === null) return;
    const partIndex = reading.parts.findLastIndex((part) => part.firstWord <= word);
    const part = reading.parts[Math.max(0, partIndex)];
    const first = reading.words[word] ?? reading.words[part?.firstWord ?? 0];
    if (part === undefined || first === undefined) {
      this.set({ playing: false });
      return;
    }
    if (next) this.run += 1;
    else this.cancel();
    const run = this.run;
    const start = Math.max(first.start, part.start);
    this.set({ word: wordAt(reading.words, start), playing: true, problem: null, finished: false });
    this.speech.speak({
      text: reading.text.slice(start, part.end),
      whole: reading.text.slice(part.start, part.end),
      offset: start - part.start,
      language: part.language,
      voiceId: this.voiceOf(part.language),
      rate: this.current.speed,
      onWord: (charIndex) => {
        if (run === this.run) this.set({ word: wordAt(reading.words, start + charIndex) });
      },
      onEnd: () => {
        if (run !== this.run) return;
        const next = reading.parts[Math.max(0, partIndex) + 1];
        if (next !== undefined) {
          this.speakFrom(next.firstWord, true);
          return;
        }
        this.run += 1;
        this.set({ playing: false, finished: true, word: Math.max(0, reading.words.length - 1) });
      },
      onError: (error) => {
        if (run !== this.run) return;
        this.run += 1;
        this.set({ playing: false, problem: interruptions.has(error) ? null : error });
      },
    });
    const following = reading.parts[Math.max(0, partIndex) + 1];
    if (following !== undefined)
      this.speech.prepare?.({
        whole: reading.text.slice(following.start, following.end),
        language: following.language,
      });
  }

  /** Ends the current run, so the events of its part change nothing. */
  private cancel(): void {
    this.run += 1;
    this.speech.cancel();
  }

  private set(change: Partial<PlayerState>): void {
    this.current = { ...this.current, ...change };
    for (const listener of this.listeners) listener();
  }
}
