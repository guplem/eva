import { describe, expect, test } from "bun:test";
import { pillAlong, pillOf } from "../../../../../../src/frontends/web/client/ui/scroll-pill.ts";

describe("pillAlong", () => {
  test("a box with nothing hidden gets no pill", () => {
    expect(pillAlong({ start: 0, length: 400, offset: 0, total: 400 })).toBeNull();
    expect(pillAlong({ start: 0, length: 400, offset: 0, total: 401 })).toBeNull();
  });

  test("the pill keeps clear of the ends of the box", () => {
    const top = pillAlong({ start: 100, length: 400, offset: 0, total: 800 });
    const bottom = pillAlong({ start: 100, length: 400, offset: 400, total: 800 });
    expect(top?.start).toBe(116);
    expect((bottom?.start ?? 0) + (bottom?.length ?? 0)).toBe(484);
  });

  test("the pill shows the visible share of the content", () => {
    // The track is 400 - 2 × 16 = 368 px. Half the content shows, so the pill is half the track.
    expect(pillAlong({ start: 0, length: 400, offset: 0, total: 800 })?.length).toBe(184);
  });

  test("a long content still gives a pill that a person sees", () => {
    expect(pillAlong({ start: 0, length: 400, offset: 0, total: 100_000 })?.length).toBe(32);
  });

  test("a bounce past an end keeps the pill inside the track", () => {
    const above = pillAlong({ start: 0, length: 400, offset: -60, total: 800 });
    const below = pillAlong({ start: 0, length: 400, offset: 460, total: 800 });
    expect(above?.start).toBe(16);
    expect((below?.start ?? 0) + (below?.length ?? 0)).toBe(384);
  });
});

describe("pillOf", () => {
  const box = { left: 10, top: 20, width: 300, height: 400 };

  test("a box that scrolls down gets a thin pill inside its right edge", () => {
    const pill = pillOf(box, { left: 0, top: 0, width: 300, height: 800 }, "vertical");
    expect(pill).toEqual({ left: 300, top: 36, width: 6, height: 184 });
  });

  test("a box that scrolls sideways gets a pill inside its bottom edge", () => {
    const pill = pillOf(box, { left: 0, top: 0, width: 600, height: 400 }, "horizontal");
    expect(pill).toEqual({ left: 26, top: 410, width: 134, height: 6 });
  });

  test("a box that does not scroll on that axis gets no pill", () => {
    expect(pillOf(box, { left: 0, top: 0, width: 300, height: 400 }, "vertical")).toBeNull();
  });
});
