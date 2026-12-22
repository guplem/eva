import { describe, expect, test } from "bun:test";
import { effectiveTimeZone } from "../../../../src/core/settings/time-zone.ts";

const computerZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

describe("effectiveTimeZone", () => {
  test("keeps a zone that Intl knows", () => {
    expect(effectiveTimeZone("Europe/Madrid")).toBe("Europe/Madrid");
  });

  test("falls back to the computer's zone for a zone that Intl does not know", () => {
    expect(effectiveTimeZone("Mars/Olympus_Mons")).toBe(computerZone);
  });

  test("uses the computer's zone when no zone is set", () => {
    expect(effectiveTimeZone(null)).toBe(computerZone);
  });
});
