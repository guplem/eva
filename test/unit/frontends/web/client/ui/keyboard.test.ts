import { describe, expect, test } from "bun:test";
import {
  fullHeightsAfter,
  keyboardIsUp,
  keyboardRoom,
} from "../../../../../../src/frontends/web/client/ui/keyboard.ts";

const portrait = { width: 375, height: 812 };

describe("fullHeightsAfter", () => {
  test("the first view gives the full height of its width", () => {
    expect(fullHeightsAfter(new Map(), portrait, false).get(375)).toBe(812);
  });

  test("with a text field focused, a lower view keeps the full height, since a keyboard took the room", () => {
    const heights = fullHeightsAfter(new Map([[375, 812]]), { width: 375, height: 450 }, true);
    expect(heights.get(375)).toBe(812);
  });

  test("with a text field focused, a taller view raises the full height, such as an address bar that went away", () => {
    const heights = fullHeightsAfter(new Map([[375, 760]]), portrait, true);
    expect(heights.get(375)).toBe(812);
  });

  test("with no text field focused, no keyboard is up, so the view is the full height, also a lower one", () => {
    // A split screen makes the window lower at the same width.
    const heights = fullHeightsAfter(new Map([[375, 812]]), { width: 375, height: 400 }, false);
    expect(heights.get(375)).toBe(400);
  });

  test("each width keeps its own full height, so a phone turned with the keyboard up and back still finds it", () => {
    const turned = fullHeightsAfter(new Map([[375, 812]]), { width: 812, height: 375 }, false);
    expect(turned.get(375)).toBe(812);
    expect(turned.get(812)).toBe(375);
    const back = fullHeightsAfter(turned, { width: 375, height: 450 }, true);
    expect(back.get(375)).toBe(812);
  });
});

describe("keyboardIsUp", () => {
  test("a focused text field in a much lower view means the keyboard is up", () => {
    expect(keyboardIsUp({ textFieldFocused: true, visibleHeight: 450, fullHeight: 812 })).toBe(true);
  });

  test("a focused text field in the full view means the keyboard closed, also with the focus kept", () => {
    expect(keyboardIsUp({ textFieldFocused: true, visibleHeight: 812, fullHeight: 812 })).toBe(false);
  });

  test("an address bar takes less room than a keyboard", () => {
    expect(keyboardIsUp({ textFieldFocused: true, visibleHeight: 812 - keyboardRoom + 1, fullHeight: 812 })).toBe(
      false,
    );
    expect(keyboardIsUp({ textFieldFocused: true, visibleHeight: 812 - keyboardRoom, fullHeight: 812 })).toBe(true);
  });

  test("a lower view with no text field focused is not a keyboard", () => {
    expect(keyboardIsUp({ textFieldFocused: false, visibleHeight: 450, fullHeight: 812 })).toBe(false);
  });
});
