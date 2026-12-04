import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { listedModelAt, voiceModels } from "../../../../src/core/voice/voice-models.ts";

describe("voice models (#1236)", () => {
  const home = join("eva-home");

  test("each listed model has its own file and a checksum", () => {
    expect(new Set(voiceModels.map((model) => model.file)).size).toBe(voiceModels.length);
    for (const model of voiceModels) expect(model.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test("a path in the voice folder names its listed model, and any other path names none", () => {
    expect(listedModelAt(home, join(home, "voice", "ggml-small-q5_1.bin"))?.id).toBe("small");
    expect(listedModelAt(home, join(home, "voice", "my-model.bin"))).toBeNull();
    expect(listedModelAt(home, join(home, "elsewhere", "ggml-small-q5_1.bin"))).toBeNull();
  });
});
