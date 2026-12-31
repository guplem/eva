/**
 * Read aloud (#1252): a button in the actions of an answer, and a bar at the bottom of its bubble. The browser's
 * voice, or a voice on Eva's computer (#1253), speaks the answer one part at a time. The bar shows the place, and a
 * drag moves the reading. The word that the voice says shows highlighted, with the CSS Custom Highlight API, so the
 * rendered answer stays as it is.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactElement } from "react";
import { readAloudSpeeds } from "../../../../shared/read-aloud.ts";
import { api } from "../api/api.ts";
import { Icon } from "../ui/icons.tsx";
import {
  createLocalSpeech,
  createRoutingSpeech,
  silentWave,
  type AudioLike,
  type LocalSpeech,
} from "./read-aloud-local.ts";
import { VoicePreview, type PreviewAudio, type PreviewRequest, type PreviewState } from "./read-aloud-preview.ts";
import { ReadAloudPlayer, type PlayerState } from "./read-aloud-player.ts";
import {
  createBrowserSpeech,
  type BrowserSpeech,
  type SynthesisLike,
  type UtteranceLike,
} from "./read-aloud-speech.ts";
import {
  autoReads,
  readAloudAnswerLanguage,
  readAloudSettings,
  subscribeReadAloudSettings,
  takeSentFor,
} from "./read-aloud-settings.ts";
import { languagesToRead, paragraphJoint, readingOf, readingTimeMs, type Reading } from "./read-aloud-text.ts";
import { readChosenVoices, voiceFor, type VoiceInfo } from "./read-aloud-voices.ts";
import { recordingTime } from "./voice-notes.ts";
import { toWebHtml } from "../text/web-format.ts";
import { shownAnswerText } from "../../../../shared/file-markers.ts";

/** True when this browser can speak. */
export function canReadAloud(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
}

/** The voices of this browser. Chrome lists them only after `voiceschanged`. */
export function browserVoices(): VoiceInfo[] {
  if (!canReadAloud()) return [];
  return speechSynthesis.getVoices().map((voice) => ({
    id: voice.voiceURI,
    name: voice.name,
    lang: voice.lang,
    local: voice.localService,
    isDefault: voice.default,
  }));
}

export function useBrowserVoices(): readonly VoiceInfo[] {
  const [voices, setVoices] = useState<readonly VoiceInfo[]>(browserVoices);
  useEffect(() => {
    if (!canReadAloud()) return;
    const update = (): void => setVoices(browserVoices());
    speechSynthesis.addEventListener("voiceschanged", update);
    update();
    return () => speechSynthesis.removeEventListener("voiceschanged", update);
  }, []);
  return voices;
}

/** True when an answer can be read: with the browser's voice, or with a voice on Eva's computer. */
function canReadNow(): boolean {
  return canReadAloud() || (readAloudSettings().engine === "local" && typeof Audio !== "undefined");
}

/** A browser with no voice gets a speech that says nothing, so the player needs no other path. */
const silentSpeech: BrowserSpeech = {
  // A part that Eva's computer cannot read lands here: the player must stop, not wait forever.
  speak: (part) => queueMicrotask(() => part.onError("This browser cannot read aloud.")),
  cancel: () => undefined,
  unlock: () => undefined,
  stalled: () => false,
};

const browserSpeech: BrowserSpeech = canReadAloud()
  ? createBrowserSpeech(
      // The DOM types name the event types in full. These are the same objects, seen through the seam.
      speechSynthesis as unknown as SynthesisLike,
      (text) => new SpeechSynthesisUtterance(text) as unknown as UtteranceLike,
      {
        now: () => Date.now(),
        later: (run, ms) => setTimeout(run, ms),
        clear: (handle) => clearTimeout(handle as number),
      },
    )
  : silentSpeech;

// Chrome lists its voices only after a first ask, so the first reading of a page can find the chosen voice.
if (canReadAloud()) speechSynthesis.getVoices();

/** A voice on Eva's computer (#1253): Eva makes the audio, and one audio element of the page plays it. */
const localSpeech: LocalSpeech =
  typeof Audio === "undefined"
    ? { ...silentSpeech, forget: () => undefined }
    : createLocalSpeech({
        // The DOM types name the event types in full. This is the same object, seen through the seam.
        audio: new Audio() as unknown as AudioLike,
        fetchPart: (text, language, signal) => api.speechPart(text, { language }, signal),
        urlOf: (blob) => URL.createObjectURL(blob),
        revoke: (url) => URL.revokeObjectURL(url),
      });

/** The voices on Eva's computer changed, so the audio that the page keeps can have an old voice. */
export function forgetReadAudio(): void {
  localSpeech.forget();
}

/** The voice of each part, by the engine of the settings. */
const speech = createRoutingSpeech(localSpeech, browserSpeech, () => readAloudSettings().engine);

/** One player for the whole page: a new reading stops the old one. */
const player = new ReadAloudPlayer(speech, (language) => {
  return voiceFor(browserVoices(), language, readChosenVoices())?.id ?? null;
});

/**
 * Safari on iOS and Chrome on Android stop the voice of a hidden page, often with no event. When the page shows
 * again, a reading that still says it plays goes on from its place.
 */
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && player.state.playing && speech.stalled()) player.play();
  });
}

/** A browser with no audio element: a sample of Eva's computer then names the problem. */
const silentAudio: PreviewAudio = {
  src: "",
  onended: null,
  onerror: null,
  play: () => Promise.reject(new Error("This browser cannot play audio.")),
  pause: () => undefined,
};

/** The sample of one voice in Settings (#1269). Its own audio element, so it never cuts a part of an answer. */
const preview = new VoicePreview({
  // A cancel or another tab that speaks stops the sample with no problem to name.
  // Through the same browser speech as the answers, so a sample gets its fixes for Chrome: a wait after a cancel, and
  // a held utterance.
  speakBrowser: (text, voiceId, rate, done) =>
    browserSpeech.speak({
      text,
      whole: text,
      offset: 0,
      language: "",
      voiceId,
      rate,
      onWord: () => undefined,
      onEnd: () => done(null),
      onError: (error) => done(error === "interrupted" || error === "canceled" ? null : `The voice stopped: ${error}`),
    }),
  cancelBrowser: () => browserSpeech.cancel(),
  fetchLocal: (text, voiceId, signal) => api.speechPart(text, { voice: voiceId }, signal),
  // The DOM types name the event types in full. This is the same object, seen through the seam.
  audio: typeof Audio === "undefined" ? silentAudio : (new Audio() as unknown as PreviewAudio),
  urlOf: (blob) => URL.createObjectURL(blob),
  revoke: (url) => URL.revokeObjectURL(url),
  silence: silentWave,
});

/** Plays the sample of one voice. A reading of an answer stops first. */
export function previewVoice(request: PreviewRequest): void {
  player.stop();
  preview.play(request);
}

export function stopPreview(): void {
  preview.stop();
}

/** Names why a voice cannot play its sample, such as a voice that is not downloaded. */
export function refusePreview(engine: PreviewRequest["engine"], voiceId: string, problem: string): void {
  preview.refuse(engine, voiceId, problem);
}

export function useVoicePreview(): PreviewState {
  return useSyncExternalStore(
    (listener) => preview.subscribe(listener),
    () => preview.state,
  );
}

/** Safari on iOS speaks only after a press. A call in the press of Send lets a new answer read by itself later. */
export function unlockSpeech(): void {
  speech.unlock();
}

/** What the button of one answer shows. A word of the voice changes nothing here, so the buttons of a chat do not draw again. */
type ButtonState = "idle" | "playing" | "paused" | "finished";

function useButtonState(readId: string): ButtonState {
  return useSyncExternalStore(
    (listener) => player.subscribe(listener),
    () => {
      const state = player.state;
      if (state.id !== readId) return "idle";
      if (state.playing) return "playing";
      return state.finished ? "finished" : "paused";
    },
  );
}

function usePlayer(): PlayerState {
  return useSyncExternalStore(
    (listener) => player.subscribe(listener),
    () => player.state,
  );
}

function useSettings(): ReturnType<typeof readAloudSettings> {
  return useSyncExternalStore(subscribeReadAloudSettings, readAloudSettings);
}

/** A text node, by its place in the text of the reading. */
interface TextPlace {
  readonly node: Text;
  readonly start: number;
}

/** The text nodes of the reading on the page, so a word becomes a range to highlight. */
let places: readonly TextPlace[] = [];

/** Elements whose text is not read: code, and the buttons that the page adds. */
const unreadSelector = "pre, .code-box, button, [aria-hidden='true']";
const blockSelector = "p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, div";

/** The paragraphs of some rendered answers, with the place of each text node in the joined text. */
function paragraphsOf(roots: readonly Element[]): { paragraphs: string[]; found: TextPlace[] } {
  const paragraphs: string[] = [];
  const found: TextPlace[] = [];
  let offset = 0;
  let current = "";
  let block: Element | null = null;
  const close = (): void => {
    if (current.trim() === "") return;
    paragraphs.push(current);
    offset += current.length + paragraphJoint.length;
    current = "";
  };
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      // A single line break of the Markdown is a `<br>`: without a space, the words on each side would join.
      if (node instanceof HTMLBRElement) {
        if (current !== "") current += "\n";
        continue;
      }
      const parent = node.parentElement;
      if (parent?.closest(unreadSelector) !== null || !(node instanceof Text)) continue;
      const nodeBlock = parent.closest(blockSelector) ?? root;
      if (nodeBlock !== block) {
        close();
        block = nodeBlock;
      }
      // A text node of only space between two blocks adds nothing.
      if (current === "" && node.data.trim() === "") continue;
      found.push({ node, start: offset + current.length });
      current += node.data;
    }
    close();
    block = null;
  }
  return { paragraphs, found };
}

/** The reading of an answer: the earlier messages first when the scope is the whole turn. */
function readingOfAnswer(body: Element, earlier: readonly string[]): Reading {
  const settings = readAloudSettings();
  const roots: Element[] = [];
  if (settings.scope === "turn") {
    for (const text of earlier) {
      // Off the page: the step list folds these messages, so their words have no highlight.
      const element = document.createElement("div");
      element.innerHTML = toWebHtml(shownAnswerText(text, false));
      roots.push(element);
    }
  }
  roots.push(body);
  const { paragraphs, found } = paragraphsOf(roots);
  places = found;
  return readingOf(paragraphs, languagesToRead(settings.languages, readAloudAnswerLanguage(), navigator.languages));
}

/** A DOM range for the text between two places of the reading, or null. */
function rangeOf(start: number, end: number): Range | null {
  const at = (place: number): { node: Text; offset: number } | null => {
    const found = places.findLast((candidate) => candidate.start <= place);
    if (found === undefined) return null;
    return { node: found.node, offset: Math.min(place - found.start, found.node.length) };
  };
  const from = at(start);
  const to = at(end);
  if (from === null || to === null || !from.node.isConnected || !to.node.isConnected) return null;
  const range = document.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  return range;
}

const highlightName = "eva-read-aloud";

/** Marks the word that the voice says, where the browser has the Custom Highlight API. */
function highlightWord(state: PlayerState): void {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return;
  const word = state.reading?.words[state.word];
  const range = word === undefined || state.id === null ? null : rangeOf(word.start, word.end);
  if (range === null) CSS.highlights.delete(highlightName);
  else CSS.highlights.set(highlightName, new Highlight(range));
}

player.subscribe(() => {
  // A stopped reading lets go of the text nodes, so a chat that left the page can be freed.
  if (player.state.id === null) places = [];
  highlightWord(player.state);
});

/** A key or a screen reader moves the place in steps: the voice waits this long after the last one. */
const dropAfterMs = 400;

/** The name of the button that plays: after the end, play starts again from the first word. */
function playName(state: PlayerState): string {
  return state.finished ? "Read again" : "Resume";
}

/** The answer body of the bubble that holds an element. */
function answerBodyNear(element: Element | null): Element | null {
  return element?.closest(".message")?.querySelector(":scope > .answer-body") ?? null;
}

/**
 * The Read aloud button of an answer. A new answer in this page can start to read by itself, by the settings.
 */
export function ReadAloudButton({
  readId,
  earlier,
  isNew,
  chatId,
  firstTurn,
}: {
  /** The answer, such as its turn key. */
  readonly readId: string;
  /** The earlier messages of the turn, as Markdown. */
  readonly earlier: readonly string[];
  /** True when the answer just came in this page, so it can start to read by itself. */
  readonly isNew: boolean;
  /** The chat of the answer, so only the page that sent its message reads it by itself. */
  readonly chatId: string;
  readonly firstTurn: boolean;
}): ReactElement | null {
  const button = useRef<HTMLButtonElement>(null);
  const shown = useButtonState(readId);
  const start = (): void => {
    const body = answerBodyNear(button.current);
    if (body === null) return;
    // A sample of Settings plays on its own audio element: it must not speak over the answer.
    preview.stop();
    player.start(readId, readingOfAnswer(body, earlier), readAloudSettings().speed);
  };
  const startRef = useRef(start);
  startRef.current = start;
  // A reading of an answer that left the page would go on with no bar to stop it.
  useEffect(
    () => () => {
      if (player.state.id === readId) player.stop();
    },
    [readId],
  );
  useEffect(() => {
    if (!isNew || !canReadNow()) return;
    const { autoRead } = readAloudSettings();
    if (autoReads(autoRead, takeSentFor(chatId, firstTurn), document.visibilityState === "visible")) startRef.current();
    // The settings and the chat are read when the answer arrives: a later change must not start it.
  }, [isNew]);
  if (!canReadNow()) return null;
  // Only an icon, so the actions of an answer keep one row. The name and the tooltip say what a press does.
  const name = { idle: "Read aloud", playing: "Pause", paused: "Resume", finished: "Read again" }[shown];
  return (
    <button
      ref={button}
      className="ghost"
      aria-label={name}
      data-tooltip={name}
      data-read-aloud=""
      onClick={() => {
        if (shown === "idle") start();
        else if (shown === "playing") player.pause();
        else player.play();
      }}
    >
      <Icon name={shown === "playing" ? "pause" : "speaker"} />
    </button>
  );
}

/** The bar at the bottom of a bubble that the player reads: play or pause, the place, the speed, and close. */
export function ReadAloudBar({ readId }: { readonly readId: string }): ReactElement | null {
  const state = usePlayer();
  const settings = useSettings();
  const bar = useRef<HTMLDivElement>(null);
  const pointerDown = useRef(false);
  const dropLater = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (dropLater.current !== null) clearTimeout(dropLater.current);
    },
    [],
  );
  const reading = state.reading;
  if (state.id !== readId || reading === null) return null;
  const lastWord = Math.max(0, reading.words.length - 1);
  const placeOf = (word: number): number => reading.words[word]?.start ?? 0;
  const elapsed = readingTimeMs(placeOf(state.word), state.speed);
  const total = readingTimeMs(reading.text.length, state.speed);
  const speeds = [...new Set<number>([...readAloudSpeeds, settings.speed, state.speed])].sort((a, b) => a - b);
  return (
    <div className="read-aloud-bar" role="group" aria-label="Read aloud" ref={bar}>
      <button
        className="ghost"
        aria-label={state.playing ? "Pause" : playName(state)}
        onClick={() => (state.playing ? player.pause() : player.play())}
      >
        <Icon name={state.playing ? "pause" : "play"} />
      </button>
      <span className="read-aloud-time">{recordingTime(elapsed)}</span>
      <input
        className="range-slider"
        type="range"
        min={0}
        max={lastWord}
        step={1}
        value={Math.min(state.word, lastWord)}
        aria-label="Place in the answer"
        aria-valuetext={`${recordingTime(elapsed)} of ${recordingTime(total)}`}
        style={{ "--share": lastWord === 0 ? 0 : Math.min(state.word, lastWord) / lastWord } as CSSProperties}
        // Each step of a drag only moves the place. The voice starts again when the pointer lifts, or a moment after
        // the last change by a key or a screen reader, which sends no pointer event.
        onChange={(event) => {
          player.drag(Number(event.target.value));
          if (dropLater.current !== null) clearTimeout(dropLater.current);
          dropLater.current = pointerDown.current ? null : setTimeout(() => player.drop(), dropAfterMs);
        }}
        onPointerDown={() => (pointerDown.current = true)}
        onPointerUp={() => {
          pointerDown.current = false;
          player.drop();
        }}
        onPointerCancel={() => {
          pointerDown.current = false;
          player.drop();
        }}
        onBlur={() => player.drop()}
      />
      <span className="read-aloud-time">{recordingTime(total)}</span>
      <select
        className="read-aloud-speed"
        aria-label="Speed"
        value={String(state.speed)}
        onChange={(event) => player.setSpeed(Number(event.target.value))}
      >
        {speeds.map((speed) => (
          <option key={speed} value={String(speed)}>
            {`${String(speed)}×`}
          </option>
        ))}
      </select>
      <button
        className="ghost"
        aria-label="Stop reading"
        onClick={() => {
          // The bar goes away, so the focus goes to the button that reads the answer, not to the page.
          const readButton = bar.current?.closest(".message")?.querySelector<HTMLElement>("[data-read-aloud]");
          player.stop();
          readButton?.focus();
        }}
      >
        <Icon name="x" />
      </button>
      {/* Always on the page, so a screen reader hears the problem when it comes. */}
      <span className="read-aloud-problem" role="status">
        {state.problem !== null && (
          <>
            <Icon name="alert" /> The voice stopped: {state.problem}
          </>
        )}
      </span>
    </div>
  );
}
