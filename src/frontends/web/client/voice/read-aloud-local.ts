/**
 * Read aloud with a voice on Eva's computer (#1253). Eva makes the WAV audio of each whole part with Piper, and an
 * `<audio>` element plays it. A start inside a part plays from the same share of the audio, and the speed is the
 * playback rate, so a pause, a drag or a new speed needs no new audio. Piper gives no word times, so the highlight
 * moves by an estimate: the share of the audio played gives the share of the characters.
 */
import type { Speech, SpokenPart } from "./read-aloud-player.ts";
import type { BrowserSpeech } from "./read-aloud-speech.ts";
import type { ReadAloudEngine } from "../../../../shared/read-aloud.ts";

/** The part of `HTMLAudioElement` that read aloud uses. */
export interface AudioLike {
  src: string;
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  /** 1 or more once the browser knows the length of the audio. */
  readonly readyState: number;
  playbackRate: number;
  play(): Promise<void>;
  pause(): void;
  onloadedmetadata: (() => void) | null;
  ontimeupdate: (() => void) | null;
  onended: (() => void) | null;
  onerror: (() => void) | null;
}

export interface LocalSpeechDeps {
  readonly audio: AudioLike;
  /** The audio of a whole part, or null when Eva's computer has no voice for its language. */
  readonly fetchPart: (text: string, language: string, signal: AbortSignal) => Promise<Blob | null>;
  readonly urlOf: (blob: Blob) => string;
  readonly revoke: (url: string) => void;
}

/** The error of a part that Eva's computer cannot read: the routing speech reads it with the browser's voice. */
export const noLocalVoice = "no-local-voice";

/** The part that speaks, the next one, and one more: enough for a reading, little memory. */
const keptParts = 3;

/** 10 ms of silence. A press that plays it lets Safari on iOS play a later part with no press. */
export const silentWave =
  "data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

interface KeptPart {
  readonly url: Promise<string | null>;
  readonly controller: AbortController;
  /** The address of the audio once it arrived, so a drop frees it. */
  loaded: string | null;
}

export interface LocalSpeech extends BrowserSpeech {
  /** The voices changed: the next reading of a kept part asks Eva for new audio. */
  readonly forget: () => void;
}

export function createLocalSpeech(deps: LocalSpeechDeps): LocalSpeech {
  const { audio } = deps;
  /** By `keyOf` a part, oldest first. */
  const kept = new Map<string, KeptPart>();
  /** The number of changes of the voices. An old number in a key makes its audio leave as newer parts come. */
  let voices = 0;
  const keyOf = (text: string, language: string): string => `${String(voices)}\n${language}\n${text}`;
  /** The number of the newest speak. An older part's events change nothing. */
  let run = 0;
  let speakingKey: string | null = null;
  let waiting = false;
  let unlocked = false;

  const drop = (key: string): void => {
    const part = kept.get(key);
    if (part === undefined) return;
    kept.delete(key);
    part.controller.abort();
    if (part.loaded !== null) deps.revoke(part.loaded);
  };

  const partFor = (text: string, language: string): KeptPart => {
    const key = keyOf(text, language);
    const found = kept.get(key);
    if (found !== undefined) {
      // The newest use goes last, so a drop takes the part that waited longest.
      kept.delete(key);
      kept.set(key, found);
      return found;
    }
    const controller = new AbortController();
    const part: KeptPart = {
      controller,
      loaded: null,
      url: deps.fetchPart(text, language, controller.signal).then((blob) => {
        if (blob === null) return null;
        const url = deps.urlOf(blob);
        if (controller.signal.aborted) deps.revoke(url);
        else part.loaded = url;
        return url;
      }),
    };
    // A failed part leaves, so the next try asks Eva again. Only this part: a new ask can hold its key by now.
    const leave = (): void => {
      if (kept.get(key) === part) kept.delete(key);
    };
    part.url.then((url) => {
      if (url === null) leave();
    }, leave);
    kept.set(key, part);
    for (const old of kept.keys()) {
      if (kept.size <= keptParts) break;
      if (old !== key && old !== speakingKey) drop(old);
    }
    return part;
  };

  /** Plays a silent sound once, in a press. Never over a part that plays, and again after a press that played nothing. */
  const unlockNow = (): void => {
    if (unlocked || !audio.paused) return;
    audio.src = silentWave;
    audio.play().then(
      () => {
        unlocked = true;
      },
      () => undefined,
    );
  };

  const play = (part: SpokenPart, mine: number): void => {
    const length = Math.max(1, part.whole.length);
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    audio.currentTime = (duration * part.offset) / length;
    audio.playbackRate = part.rate;
    audio.ontimeupdate = () => {
      if (mine !== run || !Number.isFinite(audio.duration) || audio.duration === 0) return;
      const said = Math.floor((length * audio.currentTime) / audio.duration);
      part.onWord(Math.max(0, said - part.offset));
    };
    audio.onended = () => {
      if (mine === run) part.onEnd();
    };
    audio.play().catch((error: unknown) => {
      if (mine !== run) return;
      // Safari plays only after a press, and says so with this name.
      part.onError(error instanceof Error && error.name === "NotAllowedError" ? "not-allowed" : String(error));
    });
  };

  return {
    speak(part) {
      run += 1;
      const mine = run;
      audio.pause();
      // In the press of Read: Safari on iOS plays the audio later, when it arrives, only after a sound in a press.
      unlockNow();
      const key = keyOf(part.whole, part.language);
      // A jump to another part: the parts that still wait for Eva would hold her queue before this one.
      if (!kept.has(key)) for (const [other, waitingPart] of kept) if (waitingPart.loaded === null) drop(other);
      speakingKey = key;
      waiting = true;
      partFor(part.whole, part.language).url.then(
        (url) => {
          if (mine !== run) return;
          waiting = false;
          if (url === null) {
            part.onError(noLocalVoice);
            return;
          }
          // Before the address: a file that the browser cannot read never sends `loadedmetadata`.
          audio.onerror = () => {
            if (mine === run) part.onError("The audio of this part could not play.");
          };
          // The same audio, loaded: a pause, a drag or a new speed plays it again from another place.
          if (audio.src === url && audio.readyState >= 1) {
            play(part, mine);
            return;
          }
          audio.onloadedmetadata = () => {
            if (mine === run) play(part, mine);
          };
          if (audio.src !== url) audio.src = url;
        },
        (error: unknown) => {
          if (mine !== run) return;
          waiting = false;
          part.onError(error instanceof Error ? error.message : String(error));
        },
      );
    },
    cancel() {
      run += 1;
      waiting = false;
      audio.pause();
    },
    prepare(part) {
      partFor(part.whole, part.language);
    },
    unlock() {
      unlockNow();
    },
    stalled() {
      return !waiting && audio.paused;
    },
    forget() {
      voices += 1;
    },
  };
}

/**
 * Picks the voice of each part: Eva's computer when the settings say so, else the browser's. A part that Eva's
 * computer cannot read, such as a language with no voice there, reads with the browser's voice.
 */
export function createRoutingSpeech(
  local: BrowserSpeech,
  browser: BrowserSpeech,
  engine: () => ReadAloudEngine,
): BrowserSpeech & Required<Pick<Speech, "prepare">> {
  let usesLocal = false;
  return {
    speak(part) {
      usesLocal = engine() === "local";
      if (!usesLocal) {
        browser.speak(part);
        return;
      }
      local.speak({
        ...part,
        onError: (error) => {
          if (error !== noLocalVoice) {
            part.onError(error);
            return;
          }
          usesLocal = false;
          browser.speak(part);
        },
      });
    },
    cancel() {
      local.cancel();
      browser.cancel();
    },
    prepare(part) {
      if (engine() === "local") local.prepare?.(part);
    },
    unlock() {
      browser.unlock();
      if (engine() === "local") local.unlock();
    },
    stalled() {
      return usesLocal ? local.stalled() : browser.stalled();
    },
  };
}
