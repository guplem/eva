import { describe, expect, test } from "bun:test";
import {
  afterCancelMs,
  createBrowserSpeech,
  type SynthesisLike,
  type UtteranceLike,
} from "../../../../../../src/frontends/web/client/voice/read-aloud-speech.ts";
import type { SpokenPart } from "../../../../../../src/frontends/web/client/voice/read-aloud-player.ts";

function fakes(): {
  synthesis: SynthesisLike & { spoken: UtteranceLike[]; cancels: number; speaking: boolean; paused: boolean };
  clock: { now: () => number; later: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
  advance: (ms: number) => void;
} {
  let time = 1000;
  const timers = new Map<number, { at: number; run: () => void }>();
  let next = 0;
  const synthesis = {
    spoken: [] as UtteranceLike[],
    cancels: 0,
    speaking: false,
    pending: false,
    paused: false,
    speak(utterance: UtteranceLike) {
      this.spoken.push(utterance);
    },
    cancel() {
      this.cancels += 1;
    },
    getVoices: () => [{ voiceURI: "voice-es", lang: "es-ES" }],
  };
  return {
    synthesis,
    clock: {
      now: () => time,
      later: (run, ms) => {
        next += 1;
        timers.set(next, { at: time + ms, run });
        return next;
      },
      clear: (handle) => timers.delete(handle as number),
    },
    advance: (ms) => {
      time += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= time) {
          timers.delete(id);
          timer.run();
        }
      }
    },
  };
}

function utterance(text: string): UtteranceLike {
  return { text, lang: "", rate: 1, volume: 1, voice: null, onboundary: null, onend: null, onerror: null };
}

function part(events: string[], voiceId: string | null = null): SpokenPart {
  return {
    text: "Hola, buenos días.",
    whole: "Hola, buenos días.",
    offset: 0,
    language: "es",
    voiceId,
    rate: 1.5,
    onWord: (at) => events.push(`word ${String(at)}`),
    onEnd: () => events.push("end"),
    onError: (error) => events.push(`error ${error}`),
  };
}

describe("createBrowserSpeech", () => {
  test("speaks a part with its language, rate and voice, and passes on its events", () => {
    const { synthesis, clock } = fakes();
    const speech = createBrowserSpeech(synthesis, utterance, clock);
    const events: string[] = [];
    speech.speak(part(events, "voice-es"));
    const spoken = synthesis.spoken[0];
    expect(spoken).toMatchObject({ text: "Hola, buenos días.", lang: "es-ES", rate: 1.5 });
    expect(spoken?.voice?.voiceURI).toBe("voice-es");
    spoken?.onboundary?.({ name: "sentence", charIndex: 0 });
    spoken?.onboundary?.({ name: "word", charIndex: 6 });
    spoken?.onend?.();
    spoken?.onerror?.({ error: "synthesis-failed" });
    expect(events).toEqual(["word 6", "end", "error synthesis-failed"]);
  });

  test("cancels a part that it handed over, even when the browser does not say yet that it speaks", () => {
    const { synthesis, clock } = fakes();
    const speech = createBrowserSpeech(synthesis, utterance, clock);
    speech.speak(part([]));
    speech.cancel();
    expect(synthesis.cancels).toBe(1);
  });

  test("does not cancel when nothing speaks, so no speak comes just after a needless cancel", () => {
    const { synthesis, clock } = fakes();
    const speech = createBrowserSpeech(synthesis, utterance, clock);
    speech.cancel();
    expect(synthesis.cancels).toBe(0);
    speech.speak(part([]));
    expect(synthesis.spoken).toHaveLength(1);
  });

  test("waits a moment after a cancel before the next speak, and a cancel drops a speak that waits", () => {
    const { synthesis, clock, advance } = fakes();
    const speech = createBrowserSpeech(synthesis, utterance, clock);
    speech.speak(part([]));
    speech.cancel();
    speech.speak(part([]));
    expect(synthesis.spoken).toHaveLength(1);
    expect(speech.stalled()).toBe(false);
    advance(afterCancelMs);
    expect(synthesis.spoken).toHaveLength(2);
    speech.cancel();
    speech.speak(part([]));
    speech.cancel();
    advance(afterCancelMs);
    expect(synthesis.spoken).toHaveLength(2);
  });

  test("unlocks once, with a silent space", () => {
    const { synthesis, clock } = fakes();
    const speech = createBrowserSpeech(synthesis, utterance, clock);
    speech.unlock();
    speech.unlock();
    expect(synthesis.spoken).toHaveLength(1);
    expect(synthesis.spoken[0]).toMatchObject({ text: " ", volume: 0 });
  });

  test("does not unlock behind a reading", () => {
    const { synthesis, clock } = fakes();
    synthesis.speaking = true;
    createBrowserSpeech(synthesis, utterance, clock).unlock();
    expect(synthesis.spoken).toHaveLength(0);
  });

  test("is stalled when the voice is paused, or says nothing and waits for nothing", () => {
    const { synthesis, clock } = fakes();
    const speech = createBrowserSpeech(synthesis, utterance, clock);
    expect(speech.stalled()).toBe(true);
    synthesis.speaking = true;
    expect(speech.stalled()).toBe(false);
    synthesis.paused = true;
    expect(speech.stalled()).toBe(true);
  });
});
