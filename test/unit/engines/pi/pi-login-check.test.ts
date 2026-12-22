import { describe, expect, test } from "bun:test";
import { loginCheckTarget, loginMissing, type PiLoginCheckOptions } from "../../../../src/engines/pi/pi-login-check.ts";
import type { PiProcess } from "../../../../src/engines/pi/pi-process.ts";
import type { TurnRequest } from "../../../../src/shared/engine-port.ts";
import { deafPi, FakePi, type PiRecord } from "../../../support/fake-pi.ts";
import { request } from "./pi-adapter-support.ts";

const target = ["--provider", "openai-codex"] as const;

function options(given: Partial<PiLoginCheckOptions> = {}): PiLoginCheckOptions {
  return { command: ["pi"], models: { opus: "openai/gpt-5", sonnet: "--help", haiku: null }, ...given };
}

describe("loginCheckTarget", () => {
  const targetOf = (given: Partial<TurnRequest>, provider: string | null): readonly [string, string] | null =>
    loginCheckTarget(options(), request(given), provider);

  test("names the provider that answered, or the model of the tier", () => {
    expect(targetOf({}, "openai-codex")).toEqual(["--provider", "openai-codex"]);
    expect(targetOf({}, null)).toEqual(["--model", "openai/gpt-5"]);
  });

  test("is null for a model call, for no model, and for a name that reads as a flag", () => {
    expect(targetOf({ mode: "model-call" }, "openai-codex")).toBeNull();
    expect(targetOf({ model: "haiku" }, null)).toBeNull();
    expect(targetOf({ model: "sonnet" }, null)).toBeNull();
  });
});

describe("loginMissing", () => {
  const answered = async (records: readonly PiRecord[]): Promise<boolean> => {
    const pi = new FakePi([{ records, oneShot: true }]);
    const missing = await loginMissing(options({ start: pi.start }), request(), target);
    expect(pi.runs[0]?.command).toEqual(["pi", "auth", "check", "--provider", "openai-codex", "--json"]);
    return missing;
  };

  test("is true only for credentials that are not configured", async () => {
    expect(await answered([{ status: "not_ready", reason: "credentials_not_configured" }])).toBe(true);
    expect(await answered([{ status: "not_ready", reason: "network" }])).toBe(false);
    expect(await answered([{ status: "ready" }])).toBe(false);
    expect(await answered([{ status: "unknown", reason: "credentials_not_configured" }])).toBe(false);
    expect(await answered([{ note: "no status" }])).toBe(false);
  });

  test("a pi that does not start, or whose answer breaks, counts as a working login", async () => {
    const start = (): PiProcess => {
      throw new Error("no pi");
    };
    expect(await loginMissing(options({ start }), request(), target)).toBe(false);
    const broken = (): PiProcess => ({
      send: () => undefined,
      // eslint-disable-next-line require-yield, @typescript-eslint/require-await
      records: (async function* (): AsyncGenerator<PiRecord> {
        throw new Error("broken pipe");
      })(),
      close: () => Promise.reject(new Error("no such process")),
      stderrTail: () => "",
    });
    expect(await loginMissing(options({ start: broken }), request(), target)).toBe(false);
  });

  test("a slow check ends at its limit, and a stopped turn ends it at once", async () => {
    expect(await loginMissing(options({ start: deafPi().start, loginCheckMs: 5 }), request(), target)).toBe(false);
    const stop = new AbortController();
    const check = loginMissing(options({ start: deafPi().start }), request({ signal: stop.signal }), target);
    stop.abort();
    expect(await check).toBe(false);
  });
});
