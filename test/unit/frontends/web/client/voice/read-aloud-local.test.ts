import { describe, expect, test } from "bun:test";
import {
  createLocalSpeech,
  createRoutingSpeech,
  type AudioLike,
  type LocalSpeech,
  type LocalSpeechDeps,
} from "../../../../../../src/frontends/web/client/voice/read-aloud-local.ts";
import type { SpokenPart } from "../../../../../../src/frontends/web/client/voice/read-aloud-player.ts";
import type { BrowserSpeech } from "../../../../../../src/frontends/web/client/voice/read-aloud-speech.ts";

/** An audio element that loads when a test says so, and plays at once. A new address starts with no data. */
class FakeAudio implements AudioLike {
  private address = "";
  currentTime = 0;
  duration = Number.NaN;
  readyState = 0;
  playbackRate = 1;
  paused = true;
  playRefusal: Error | null = null;
  onloadedmetadata: (() => void) | null = null;
  ontimeupdate: (() => void) | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;

  get src(): string {
    return this.address;
  }
  set src(address: string) {
    this.address = address;
    this.readyState = 0;
    this.duration = Number.NaN;
    this.paused = true;
  }
  load(): void {
    this.duration = 10;
    this.readyState = 1;
    this.onloadedmetadata?.();
  }
  /** The address holds no audio that the browser can play. */
  fail(): void {
    this.onerror?.();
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
  readonly speech: LocalSpeech;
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
  test("after a change of the voices, the same text asks Eva again, and the old audio is freed", async () => {
    const { audio, asked, answer, revoked, speech } = setup();
    speech.speak(part([]));
    answer(0, new Blob(["old voice"]));
    await settle();
    audio.load();
    speech.cancel();
    speech.forget();
    speech.speak(part([]));
    expect(asked).toHaveLength(2);
    answer(1, new Blob(["new voice"]));
    await settle();
    expect(audio.src).toBe("blob:2");
    // The old audio leaves as the other parts do, when newer ones take its place.
    for (const text of ["Uno.", "Dos.", "Tres."]) speech.prepare?.(part([], { text, whole: text }));
    expect(revoked).toContain("blob:1");
  });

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
    expect(audio.src).not.toStartWith("blob:");
    expect(events).toEqual([]);
  });

  test("a press on Read unlocks the audio at once, before the audio of the part arrives, as Safari on iOS needs", () => {
    const { audio, speech } = setup();
    speech.speak(part([]));
    expect(audio.src).toStartWith("data:audio/wav;base64,");
    expect(audio.paused).toBe(false);
  });

  test("an unlock never cuts a part that plays", async () => {
    const { audio, answer, speech } = setup();
    const events: string[] = [];
    // The first press played no sound: the unlock still waits.
    audio.playRefusal = new Error("No press.");
    speech.speak(part(events));
    audio.playRefusal = null;
    answer(0, new Blob(["RIFF"]));
    await settle();
    audio.load();
    await settle();
    const playing = audio.src;
    speech.unlock();
    expect(audio.src).toBe(playing);
    expect(events).toEqual([]);
  });

  test("a resume while the audio still loads waits for it, and starts at the place of the part", async () => {
    const { audio, answer, speech } = setup();
    speech.speak(part([]));
    answer(0, new Blob(["RIFF"]));
    await settle();
    speech.cancel();
    speech.speak(part([], { text: "buenos días.", offset: 6 }));
    await settle();
    audio.load();
    await settle();
    expect(audio.currentTime).toBeCloseTo((10 * 6) / 18);
    expect(audio.paused).toBe(false);
  });

  test("an audio that the browser cannot load stops the part with a problem", async () => {
    const { audio, answer, speech } = setup();
    const events: string[] = [];
    speech.speak(part(events));
    answer(0, new Blob(["not audio"]));
    await settle();
    audio.fail();
    expect(events).toEqual(["error The audio of this part could not play."]);
  });

  test("a jump to another part drops the parts that wait for Eva and that no reading needs now", async () => {
    const { asked, speech } = setup();
    speech.speak(part([]));
    speech.prepare?.({ whole: "Segunda parte.", language: "es" });
    speech.speak(part([], { whole: "Muy lejos.", text: "Muy lejos." }));
    await settle();
    expect(asked.find((one) => one.text === "Segunda parte.")?.signal.aborted).toBe(true);
    expect(asked.find((one) => one.text === "Muy lejos.")?.signal.aborted).toBe(false);
  });

  test("a dropped part that fails late does not drop the new ask for the same text", async () => {
    const { asked, answer, speech } = setup();
    speech.speak(part([]));
    speech.prepare?.({ whole: "Segunda parte.", language: "es" });
    // A jump drops the waiting second part, and a prepare asks for it again before the first ask fails.
    speech.speak(part([], { whole: "Muy lejos.", text: "Muy lejos." }));
    speech.prepare?.({ whole: "Segunda parte.", language: "es" });
    answer(1, new Error("Aborted."));
    await settle();
    speech.prepare?.({ whole: "Segunda parte.", language: "es" });
    expect(asked.filter((one) => one.text === "Segunda parte.")).toHaveLength(2);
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
