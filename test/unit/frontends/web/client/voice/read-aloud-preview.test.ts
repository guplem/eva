import { describe, expect, test } from "bun:test";
import {
  VoicePreview,
  type PreviewAudio,
  type VoicePreviewDeps,
} from "../../../../../../src/frontends/web/client/voice/read-aloud-preview.ts";

interface FakeAudio extends PreviewAudio {
  played: string[];
  paused: number;
  fail: boolean;
}

function fakeAudio(): FakeAudio {
  const audio: FakeAudio = {
    src: "",
    played: [],
    paused: 0,
    fail: false,
    onended: null,
    onerror: null,
    play() {
      audio.played.push(audio.src);
      return audio.fail
        ? Promise.reject(Object.assign(new Error("Denied."), { name: "NotAllowedError" }))
        : Promise.resolve();
    },
    pause() {
      audio.paused += 1;
    },
  };
  return audio;
}

function setup(): {
  preview: VoicePreview;
  audio: FakeAudio;
  spoken: { text: string; voiceId: string; rate: number; done: (problem: string | null) => void }[];
  canceled: { count: number };
  fetched: { text: string; voiceId: string; signal: AbortSignal; answer: (blob: Blob | null) => void }[];
  revoked: string[];
} {
  const audio = fakeAudio();
  const spoken: { text: string; voiceId: string; rate: number; done: (problem: string | null) => void }[] = [];
  const canceled = { count: 0 };
  const fetched: { text: string; voiceId: string; signal: AbortSignal; answer: (blob: Blob | null) => void }[] = [];
  const revoked: string[] = [];
  const deps: VoicePreviewDeps = {
    speakBrowser: (text, voiceId, rate, done) => spoken.push({ text, voiceId, rate, done }),
    cancelBrowser: () => (canceled.count += 1),
    fetchLocal: (text, voiceId, signal) =>
      new Promise((resolve) => fetched.push({ text, voiceId, signal, answer: resolve })),
    audio,
    urlOf: () => "blob:sample",
    revoke: (url) => revoked.push(url),
    silence: "data:silence",
  };
  return { preview: new VoicePreview(deps), audio, spoken, canceled, fetched, revoked };
}

describe("VoicePreview (#1269)", () => {
  test("plays a browser voice by its id, marks it as playing, and clears the mark at the end", () => {
    const { preview, spoken } = setup();
    let calls = 0;
    preview.subscribe(() => (calls += 1));
    preview.play({ engine: "browser", voiceId: "voice-a", text: "Hello.", rate: 1.5 });
    expect(spoken.map(({ text, voiceId, rate }) => ({ text, voiceId, rate }))).toEqual([
      { text: "Hello.", voiceId: "voice-a", rate: 1.5 },
    ]);
    expect(preview.state.playing).toBe("browser:voice-a");
    spoken[0]?.done(null);
    expect(preview.state.playing).toBeNull();
    expect(calls).toBe(2);
  });

  test("a second sample stops the first, and the end of the first changes nothing", () => {
    const { preview, spoken, canceled } = setup();
    preview.play({ engine: "browser", voiceId: "voice-a", text: "One.", rate: 1 });
    preview.play({ engine: "browser", voiceId: "voice-b", text: "Two.", rate: 1 });
    expect(canceled.count).toBeGreaterThan(0);
    spoken[0]?.done(null);
    expect(preview.state.playing).toBe("browser:voice-b");
  });

  test("plays a voice of Eva's computer: a silent sound in the press, then the audio of the named voice", async () => {
    const { preview, audio, fetched } = setup();
    preview.play({ engine: "local", voiceId: "es_ES-davefx-medium", text: "Hola.", rate: 1.25 });
    // Safari on iOS plays a later sound only after a sound in the press.
    expect(audio.played).toEqual(["data:silence"]);
    expect(fetched[0]?.voiceId).toBe("es_ES-davefx-medium");
    fetched[0]?.answer(new Blob(["wave"]));
    await Bun.sleep(0);
    expect(audio.played).toEqual(["data:silence", "blob:sample"]);
    expect(audio.playbackRate).toBe(1.25);
    expect(preview.state.playing).toBe("local:es_ES-davefx-medium");
    audio.onended?.();
    expect(preview.state.playing).toBeNull();
  });

  test("stop ends a sample of Eva's computer, drops its request, and frees its audio", async () => {
    const { preview, audio, fetched, revoked } = setup();
    preview.play({ engine: "local", voiceId: "voice-a", text: "Hola.", rate: 1 });
    fetched[0]?.answer(new Blob(["wave"]));
    await Bun.sleep(0);
    preview.stop();
    expect(audio.paused).toBeGreaterThan(0);
    expect(revoked).toEqual(["blob:sample"]);
    expect(preview.state.playing).toBeNull();

    preview.play({ engine: "local", voiceId: "voice-a", text: "Hola.", rate: 1 });
    preview.stop();
    expect(fetched[1]?.signal.aborted).toBe(true);
    // An answer that comes after the stop plays nothing.
    fetched[1]?.answer(new Blob(["late"]));
    await Bun.sleep(0);
    expect(audio.played.filter((src) => src === "blob:sample")).toHaveLength(1);
  });

  test("names the problem when Eva's computer has no such voice, or the audio cannot play", async () => {
    const { preview, audio, fetched } = setup();
    preview.play({ engine: "local", voiceId: "voice-a", text: "Hola.", rate: 1 });
    fetched[0]?.answer(null);
    await Bun.sleep(0);
    expect(preview.state).toEqual({ playing: null, problem: "Download this voice first.", failed: "local:voice-a" });

    audio.fail = true;
    preview.play({ engine: "local", voiceId: "voice-a", text: "Hola.", rate: 1 });
    expect(preview.state.problem).toBeNull();
    fetched[1]?.answer(new Blob(["wave"]));
    await Bun.sleep(0);
    expect(preview.state.playing).toBeNull();
    expect(preview.state.problem).toContain("could not play");
  });

  test("a stop with no browser sample leaves the speech of the browser alone, so a reading of an answer goes on", () => {
    const { preview, canceled } = setup();
    preview.stop();
    preview.play({ engine: "local", voiceId: "voice-a", text: "Hola.", rate: 1 });
    preview.stop();
    expect(canceled.count).toBe(0);
    preview.play({ engine: "browser", voiceId: "voice-b", text: "Hello.", rate: 1 });
    preview.stop();
    expect(canceled.count).toBe(1);
  });

  test("a browser voice that fails names its problem", () => {
    const { preview, spoken } = setup();
    preview.play({ engine: "browser", voiceId: "voice-a", text: "Hello.", rate: 1 });
    spoken[0]?.done("The voice stopped: network.");
    expect(preview.state).toEqual({ playing: null, problem: "The voice stopped: network.", failed: "browser:voice-a" });
  });

  test("a refused press names the problem of its voice", () => {
    const { preview, spoken } = setup();
    preview.refuse("local", "voice-a", "Download this voice first.");
    expect(preview.state).toEqual({ playing: null, problem: "Download this voice first.", failed: "local:voice-a" });
    preview.play({ engine: "browser", voiceId: "voice-b", text: "Hello.", rate: 1 });
    expect(preview.state).toEqual({ playing: "browser:voice-b", problem: null, failed: null });
    expect(spoken).toHaveLength(1);
  });
});
