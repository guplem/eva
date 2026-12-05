import { describe, expect, test } from "bun:test";
import {
  createLocalSpeech,
  createRoutingSpeech,
  type AudioLike,
  type LocalSpeechDeps,
} from "../../../../../src/frontends/web/client/read-aloud-local.ts";
import type { SpokenPart } from "../../../../../src/frontends/web/client/read-aloud-player.ts";
import type { BrowserSpeech } from "../../../../../src/frontends/web/client/read-aloud-speech.ts";

/** An audio element that loads at once and plays when a test says so. */
class FakeAudio implements AudioLike {
  src = "";
  currentTime = 0;
  duration = Number.NaN;
  playbackRate = 1;
  paused = true;
  playRefusal: Error | null = null;
  onloadedmetadata: (() => void) | null = null;
  ontimeupdate: (() => void) | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  /** The seconds of each audio, by its address. */
  readonly lengths = new Map<string, number>();

  load(): void {
    this.duration = this.lengths.get(this.src) ?? 10;
    this.onloadedmetadata?.();
  }
  play(): Promise<void> {
    if (this.playRefusal !== null) return Promise.reject(this.playRefusal);
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
  reach(seconds: number): void {
    this.currentTime = seconds;
    this.ontimeupdate?.();
  }
  end(): void {
    this.paused = true;
    this.onended?.();
  }
}

interface Setup {
  readonly audio: FakeAudio;
  readonly asked: { text: string; language: string; signal: AbortSignal }[];
  readonly answer: (index: number, audio: Blob | null | Error) => void;
  readonly revoked: string[];
  readonly speech: BrowserSpeech;
}

function setup(): Setup {
  const audio = new FakeAudio();
  const asked: Setup["asked"] = [];
  const answers: ((value: Blob | null | Error) => void)[] = [];
  const revoked: string[] = [];
  let urls = 0;
  const deps: LocalSpeechDeps = {
    audio,
    fetchPart: (text, language, signal) => {
      asked.push({ text, language, signal });
      return new Promise((resolve, reject) => {
        answers.push((value) => (value instanceof Error ? reject(value) : resolve(value)));
      });
    },
    urlOf: () => {
      urls += 1;
      return `blob:${String(urls)}`;
    },
    revoke: (url) => revoked.push(url),
  };
  return {
    audio,
    asked,
    answer: (index, value) => answers[index]?.(value),
    revoked,
    speech: createLocalSpeech(deps),
  };
}

function part(events: string[], change: Partial<SpokenPart> = {}): SpokenPart {
  return {
    text: "Hola, buenos días.",
    whole: "Hola, buenos días.",
    offset: 0,
    language: "es",
    voiceId: null,
    rate: 1,
    onWord: (at) => events.push(`word ${String(at)}`),
    onEnd: () => events.push("end"),
    onError: (error) => events.push(`error ${error}`),
    ...change,
  };
}

/** Lets the promises of a test run. */
function settle(): Promise<void> {
  return Bun.sleep(0);
}

describe("createLocalSpeech", () => {
  test("asks Eva for the audio of the whole part, plays it at the speed, and moves the word with the audio", async () => {
    const { audio, asked, answer, speech } = setup();
    const events: string[] = [];
    speech.speak(part(events, { rate: 1.5 }));
    expect(asked.map((one) => one.text)).toEqual(["Hola, buenos días."]);
    answer(0, new Blob(["RIFF"]));
    await settle();
    audio.load();
    await settle();
    expect(audio.paused).toBe(false);
    expect(audio.playbackRate).toBe(1.5);
    audio.reach(5);
    // Half of the audio gives half of the characters: an estimate.
    expect(events).toEqual(["word 9"]);
    audio.end();
    expect(events).toEqual(["word 9", "end"]);
  });

  test("starts inside the audio of the part at the share of its text, and asks Eva only once", async () => {
    const { audio, asked, answer, speech } = setup();
    const events: string[] = [];
    speech.speak(part(events));
    answer(0, new Blob(["RIFF"]));
    await settle();
    audio.load();
    await settle();
    speech.cancel();
    expect(audio.paused).toBe(true);
    speech.speak(part(events, { text: "buenos días.", offset: 6 }));
    await settle();
    expect(asked).toHaveLength(1);
    expect(audio.currentTime).toBeCloseTo((10 * 6) / 18);
    expect(audio.paused).toBe(false);
  });

  test("prepares the next part while one plays, and drops the audio that no part needs", async () => {
    const { asked, answer, revoked, speech } = setup();
    speech.speak(part([]));
    speech.prepare?.({ whole: "Segunda parte.", language: "es" });
    expect(asked.map((one) => one.text)).toEqual(["Hola, buenos días.", "Segunda parte."]);
    answer(0, new Blob(["RIFF"]));
    answer(1, new Blob(["RIFF"]));
    speech.prepare?.({ whole: "Tercera.", language: "es" });
    speech.prepare?.({ whole: "Cuarta.", language: "es" });
    await settle();
    // Only a few parts stay: the oldest one that does not speak is dropped, and a request that waits is aborted.
    expect(revoked).toEqual(["blob:2"]);
    speech.prepare?.({ whole: "Quinta.", language: "es" });
    expect(asked.find((one) => one.text === "Tercera.")?.signal.aborted).toBe(true);
  });

  test("a part with no voice on Eva's computer says so, and a failed request names its problem", async () => {
    const { answer, speech } = setup();
    const events: string[] = [];
    speech.speak(part(events));
    answer(0, null);
    await settle();
    expect(events).toEqual(["error no-local-voice"]);
    speech.speak(part(events, { whole: "Otra.", text: "Otra." }));
    answer(1, new Error("Eva is not reachable."));
    await settle();
    expect(events.at(-1)).toBe("error Eva is not reachable.");
  });

  test("a canceled part changes nothing when its audio arrives", async () => {
    const { audio, answer, speech } = setup();
    const events: string[] = [];
    speech.speak(part(events));
    speech.cancel();
    answer(0, new Blob(["RIFF"]));
    await settle();
    expect(audio.src).toBe("");
    expect(events).toEqual([]);
  });

  test("a browser that refuses to play names the problem", async () => {
    const { audio, answer, speech } = setup();
    const events: string[] = [];
    audio.playRefusal = Object.assign(new Error("The user did not press."), { name: "NotAllowedError" });
    speech.speak(part(events));
    answer(0, new Blob(["RIFF"]));
    await settle();
    audio.load();
    await settle();
    expect(events).toEqual(["error not-allowed"]);
  });

  test("the unlock plays a silent sound in the press, so a later answer can play on iOS", () => {
    const { audio, speech } = setup();
    speech.unlock();
    expect(audio.src).toStartWith("data:audio/wav;base64,");
    expect(audio.paused).toBe(false);
  });
});

describe("createRoutingSpeech", () => {
  function browser(spoken: string[]): BrowserSpeech {
    return {
      speak: (spokenPart) => spoken.push(`browser ${spokenPart.text}`),
      cancel: () => spoken.push("browser cancel"),
      unlock: () => spoken.push("browser unlock"),
      stalled: () => false,
    };
  }

  test("speaks with the browser's voice when the engine is the browser", () => {
    const spoken: string[] = [];
    const local = setup();
    const speech = createRoutingSpeech(local.speech, browser(spoken), () => "browser");
    speech.speak(part([]));
    expect(spoken).toEqual(["browser Hola, buenos días."]);
    expect(local.asked).toHaveLength(0);
    speech.prepare({ whole: "Dos.", language: "es" });
    expect(local.asked).toHaveLength(0);
  });

  test("speaks with Eva's computer, and a part with no voice there speaks with the browser's voice", async () => {
    const spoken: string[] = [];
    const local = setup();
    const speech = createRoutingSpeech(local.speech, browser(spoken), () => "local");
    const events: string[] = [];
    speech.speak(part(events));
    expect(local.asked).toHaveLength(1);
    local.answer(0, null);
    await settle();
    expect(spoken).toEqual(["browser Hola, buenos días."]);
    expect(events).toEqual([]);
  });

  test("a cancel stops both voices", () => {
    const spoken: string[] = [];
    const local = setup();
    const speech = createRoutingSpeech(local.speech, browser(spoken), () => "local");
    speech.cancel();
    expect(spoken).toEqual(["browser cancel"]);
  });
});
