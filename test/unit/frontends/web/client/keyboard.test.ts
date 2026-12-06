import { describe, expect, test } from "bun:test";
import { fullHeightAfter, keyboardIsUp, keyboardRoom } from "../../../../../src/frontends/web/client/keyboard.ts";

describe("fullHeightAfter", () => {
  test("the first view gives the full height", () => {
    expect(fullHeightAfter(null, { width: 375, height: 812 })).toEqual({ width: 375, height: 812 });
  });

  test("a lower view keeps the full height, since a keyboard or an address bar took the room", () => {
    expect(fullHeightAfter({ width: 375, height: 812 }, { width: 375, height: 450 })).toEqual({
      width: 375,
      height: 812,
    });
  });

  test("a taller view raises the full height, such as an address bar that went away", () => {
    expect(fullHeightAfter({ width: 375, height: 760 }, { width: 375, height: 812 })).toEqual({
      width: 375,
      height: 812,
    });
  });

  test("a new width starts again, since a turned phone has another full height", () => {
    expect(fullHeightAfter({ width: 375, height: 812 }, { width: 812, height: 200 })).toEqual({
      width: 812,
      height: 200,
    });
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
