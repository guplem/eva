/**
 * The sample of one voice in the Read aloud card (#1269): a browser voice, or a Piper voice of Eva's computer. It
 * plays one short text with the named voice, apart from the player of the answers, so a press tries any voice in the
 * list, not only the voice in use.
 */
import type { ReadAloudEngine } from "../../../../shared/read-aloud.ts";

/** What the preview needs of an `HTMLAudioElement`. */
export interface PreviewAudio {
  src: string;
  playbackRate?: number;
  play(): Promise<void>;
  pause(): void;
  onended: (() => void) | null;
  onerror: (() => void) | null;
}

export interface VoicePreviewDeps {
  /** Speaks a text with the browser voice of this id. `done` runs at the end with null, or with the problem. */
  readonly speakBrowser: (text: string, voiceId: string, rate: number, done: (problem: string | null) => void) => void;
  readonly cancelBrowser: () => void;
  /** The audio of a text with a voice of Eva's computer, or null when her computer does not have the voice. */
  readonly fetchLocal: (text: string, voiceId: string, signal: AbortSignal) => Promise<Blob | null>;
  readonly audio: PreviewAudio;
  readonly urlOf: (blob: Blob) => string;
  readonly revoke: (url: string) => void;
  /** A short silent sound. Safari on iOS plays a later sound only after a sound in the press. */
  readonly silence: string;
}

export interface PreviewRequest {
  readonly engine: ReadAloudEngine;
  readonly voiceId: string;
  readonly text: string;
  readonly rate: number;
}

export interface PreviewState {
  /** The voice that plays now, as `engine:id`, or null. */
  readonly playing: string | null;
  /** Why the last sample did not play, or null. */
  readonly problem: string | null;
  /** The voice of that problem, as `engine:id`, so the card shows the problem in its section. */
  readonly failed: string | null;
}

/** The key of a voice in the state, so each row knows whether it plays. */
export function previewKey(engine: ReadAloudEngine, voiceId: string): string {
  return `${engine}:${voiceId}`;
}

export class VoicePreview {
  private current: PreviewState = { playing: null, problem: null, failed: null };
  /** The number of the newest sample. The events of an older one change nothing. */
  private run = 0;
  private controller: AbortController | null = null;
  private url: string | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly deps: VoicePreviewDeps;

  constructor(deps: VoicePreviewDeps) {
    this.deps = deps;
  }

  get state(): PreviewState {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  play(request: PreviewRequest): void {
    this.halt();
    const run = this.run;
    this.set({ playing: previewKey(request.engine, request.voiceId), problem: null, failed: null });
    if (request.engine === "browser") {
      this.deps.speakBrowser(request.text, request.voiceId, request.rate, (problem) => this.finish(run, problem));
      return;
    }
    const { audio } = this.deps;
    audio.onended = null;
    audio.onerror = null;
    audio.src = this.deps.silence;
    // The silent sound only unlocks the audio. A refusal here shows when the sample itself plays.
    audio.play().catch(() => undefined);
    const controller = new AbortController();
    this.controller = controller;
    this.deps.fetchLocal(request.text, request.voiceId, controller.signal).then(
      (blob) => {
        if (run !== this.run) return;
        if (blob === null) {
          this.finish(run, "Download this voice first.");
          return;
        }
        this.url = this.deps.urlOf(blob);
        audio.onended = () => this.finish(run, null);
        audio.onerror = () => this.finish(run, "The audio could not play.");
        audio.src = this.url;
        audio.playbackRate = request.rate;
        audio.play().catch((error: unknown) => {
          // A refusal of the press, such as on Safari, can pass with a new press. Another error names itself.
          const refused = !(error instanceof Error) || error.name === "NotAllowedError";
          this.finish(run, refused ? "The browser could not play the audio. Press Play again." : error.message);
        });
      },
      (error: unknown) => {
        if (run !== this.run) return;
        this.finish(run, error instanceof Error ? error.message : "Eva could not read the sample.");
      },
    );
  }

  stop(): void {
    this.halt();
    this.set({ playing: null, problem: null, failed: null });
  }

  /** Names why a voice cannot play, such as a voice that is not downloaded, after a press on its Play button. */
  refuse(engine: ReadAloudEngine, voiceId: string, problem: string): void {
    this.halt();
    this.set({ playing: null, problem, failed: previewKey(engine, voiceId) });
  }

  private halt(): void {
    this.run += 1;
    this.controller?.abort();
    this.controller = null;
    // The speech of the browser is one queue for the whole page: only a sample of the browser may cancel it, or a
    // stop would cut the reading of an answer.
    if (this.current.playing?.startsWith("browser:") === true) this.deps.cancelBrowser();
    this.deps.audio.onended = null;
    this.deps.audio.onerror = null;
    this.deps.audio.pause();
    this.freeUrl();
  }

  private finish(run: number, problem: string | null): void {
    if (run !== this.run) return;
    this.controller = null;
    this.freeUrl();
    this.set({ playing: null, problem, failed: problem === null ? null : this.current.playing });
  }

  private freeUrl(): void {
    if (this.url === null) return;
    this.deps.revoke(this.url);
    this.url = null;
  }

  private set(next: PreviewState): void {
    const same =
      next.playing === this.current.playing &&
      next.problem === this.current.problem &&
      next.failed === this.current.failed;
    if (same) return;
    this.current = next;
    for (const listener of this.listeners) listener();
  }
}
