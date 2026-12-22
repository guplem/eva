import { describe, expect, test } from "bun:test";
import {
  ReadAloudPlayer,
  type PlayerState,
  type Speech,
  type SpokenPart,
} from "../../../../../../src/frontends/web/client/voice/read-aloud-player.ts";
import { readingOf } from "../../../../../../src/frontends/web/client/voice/read-aloud-text.ts";

/** A speech that keeps each part, so a test ends or interrupts it by hand. */
class FakeSpeech implements Speech {
  readonly spoken: SpokenPart[] = [];
  cancels = 0;
  speak(part: SpokenPart): void {
    this.spoken.push(part);
  }
  cancel(): void {
    this.cancels += 1;
    // A browser ends a canceled utterance with an error, after the cancel.
    for (const part of this.spoken) part.onError("interrupted");
  }
  get last(): SpokenPart {
    const part = this.spoken.at(-1);
    if (part === undefined) throw new Error("Nothing was spoken.");
    return part;
  }
}

const reading = readingOf(["The plan is ready.", "El plan está listo."], ["en", "es"]);

function player(): { player: ReadAloudPlayer; speech: FakeSpeech; states: PlayerState[] } {
  const speech = new FakeSpeech();
  const made = new ReadAloudPlayer(speech, (language) => `voice-${language}`);
  const states: PlayerState[] = [];
  made.subscribe(() => states.push(made.state));
  return { player: made, speech, states };
}

describe("ReadAloudPlayer", () => {
  test("speaks each part in order, with its language, voice and speed", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1.5);
    expect(speech.last).toMatchObject({ text: "The plan is ready.", language: "en", voiceId: "voice-en", rate: 1.5 });
    speech.last.onEnd();
    expect(speech.last).toMatchObject({ text: "El plan está listo.", language: "es", voiceId: "voice-es" });
    speech.last.onEnd();
    expect(reader.state.playing).toBe(false);
    expect(speech.spoken).toHaveLength(2);
  });

  test("follows the word that the browser says", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    speech.last.onWord(9);
    expect(reading.text.slice(reading.words[reader.state.word]?.start)).toStartWith("is ready");
  });

  test("a drop speaks from the picked word, to the end of its part", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    reader.drag(2);
    reader.drop();
    expect(speech.last.text).toBe("is ready.");
    expect(reader.state.word).toBe(2);
    // The canceled part's error does not stop the new one.
    expect(reader.state.playing).toBe(true);
  });

  test("the next part follows the end of a part with no cancel, which some browsers answer with silence", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    const before = speech.cancels;
    speech.last.onEnd();
    expect(speech.cancels).toBe(before);
    expect(speech.spoken).toHaveLength(2);
  });

  test("a drag moves the place with no speech, and the drop speaks from there", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    reader.drag(1);
    reader.drag(2);
    reader.drag(3);
    expect(speech.spoken).toHaveLength(1);
    expect(reader.state).toMatchObject({ word: 3, playing: false });
    reader.drop();
    expect(speech.last.text).toBe("ready.");
    expect(reader.state.playing).toBe(true);
  });

  test("a drop after a drag of a paused reading keeps it paused", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    reader.pause();
    reader.drag(2);
    reader.drop();
    expect(speech.spoken).toHaveLength(1);
    expect(reader.state).toMatchObject({ word: 2, playing: false });
  });

  test("a word in the next part starts that part", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    reader.drag(5);
    reader.drop();
    expect(speech.last.text).toBe("plan está listo.");
  });

  test("a pause keeps the place, and play goes on from it", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    speech.last.onWord(4);
    reader.pause();
    expect(reader.state).toMatchObject({ playing: false, word: 1 });
    reader.drag(3);
    reader.drop();
    expect(speech.spoken).toHaveLength(1);
    reader.play();
    expect(speech.last.text).toBe("ready.");
  });

  test("play after the end starts again from the first word", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    speech.last.onEnd();
    speech.last.onEnd();
    reader.play();
    expect(speech.last.text).toBe("The plan is ready.");
  });

  test("a new speed speaks again from the current word", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    speech.last.onWord(4);
    reader.setSpeed(2);
    expect(speech.last).toMatchObject({ text: "plan is ready.", rate: 2 });
    expect(reader.state.speed).toBe(2);
  });

  test("a new start stops the reading of another answer", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    reader.start("answer-2", reading, 1);
    expect(reader.state.id).toBe("answer-2");
    expect(speech.cancels).toBeGreaterThan(0);
  });

  test("stop forgets the answer", () => {
    const { player: reader, states } = player();
    reader.start("answer-1", reading, 1);
    reader.stop();
    expect(reader.state).toMatchObject({ id: null, playing: false });
    expect(states.length).toBeGreaterThan(1);
  });

  test("a failed part stops the reading and names the problem", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    speech.last.onError("synthesis-failed");
    expect(reader.state).toMatchObject({ playing: false, problem: "synthesis-failed" });
  });

  test("an interruption, such as a phone call, pauses the reading and names no problem", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    speech.last.onError("interrupted");
    expect(reader.state).toMatchObject({ playing: false, problem: null });
  });

  test("says when the reading came to its end, until it plays again", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    expect(reader.state.finished).toBe(false);
    speech.last.onEnd();
    speech.last.onEnd();
    expect(reader.state.finished).toBe(true);
    reader.play();
    expect(reader.state.finished).toBe(false);
  });

  test("a new start forgets a drag that the browser never ended", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    reader.drag(2);
    reader.start("answer-2", reading, 1);
    reader.pause();
    reader.drop();
    expect(speech.spoken).toHaveLength(2);
  });

  test("play and pause end a drag that no pointer or key ended, as a screen reader moves a slider", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    reader.drag(2);
    reader.pause();
    reader.drop();
    expect(speech.spoken).toHaveLength(1);
    reader.drag(3);
    reader.play();
    reader.drop();
    expect(speech.spoken).toHaveLength(2);
    expect(speech.last.text).toBe("ready.");
  });

  test("a reading with no words does nothing", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", readingOf(["…"], ["en"]), 1);
    expect(speech.spoken).toHaveLength(0);
    expect(reader.state.playing).toBe(false);
  });

  test("a listener that unsubscribes hears no more", () => {
    const { player: reader } = player();
    let calls = 0;
    const unsubscribe = reader.subscribe(() => (calls += 1));
    unsubscribe();
    reader.start("answer-1", reading, 1);
    expect(calls).toBe(0);
  });
});

describe("the seam of a voice that reads a whole part (#1253)", () => {
  test("each part gives its whole text and the place where the speech starts, so one audio serves each start", () => {
    const { player: reader, speech } = player();
    reader.start("answer-1", reading, 1);
    expect(speech.last).toMatchObject({ whole: "The plan is ready.", offset: 0 });
    reader.drag(2);
    reader.drop();
    expect(speech.last).toMatchObject({ text: "is ready.", whole: "The plan is ready.", offset: 9 });
  });

  test("a speech that prepares gets the next part while the first one speaks", () => {
    const prepared: string[] = [];
    const speech = new FakeSpeech();
    const reader = new ReadAloudPlayer(
      Object.assign(speech, { prepare: (part: { whole: string; language: string }) => prepared.push(part.whole) }),
      () => null,
    );
    reader.start("answer-1", reading, 1);
    expect(prepared).toEqual(["El plan está listo."]);
    speech.last.onEnd();
    // The last part has no next part.
    expect(prepared).toEqual(["El plan está listo."]);
  });
});
