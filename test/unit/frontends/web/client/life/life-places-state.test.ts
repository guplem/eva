import { describe, expect, test } from "bun:test";
import {
  applyLifePlaces,
  onLifePlacesChange,
} from "../../../../../../src/frontends/web/client/life/life-places-state.ts";

describe("applyLifePlaces (#1182)", () => {
  test("tells each listener when the places change, and nobody when they stay", () => {
    let calls = 0;
    const stop = onLifePlacesChange(() => (calls += 1));
    expect(applyLifePlaces({ cases: "Matters" })).toBe(true);
    expect(applyLifePlaces({ cases: "Matters" })).toBe(false);
    expect(calls).toBe(1);
    stop();
    expect(applyLifePlaces(undefined)).toBe(true);
    expect(calls).toBe(1);
  });
});
