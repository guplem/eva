import { describe, expect, test } from "bun:test";
import { fileBarRoom } from "../../../../../../src/frontends/web/client/files/file-bar-room.ts";

describe("the room of the bar of an open file (#1393)", () => {
  test("a wide bar shows the words of the Formatted / Raw control", () => {
    expect(fileBarRoom(500)).toBe("wide");
    expect(fileBarRoom(1200)).toBe("wide");
  });

  test("a column of the Files page or a phone shows the icons of the control alone", () => {
    expect(fileBarRoom(456)).toBe("narrow");
    expect(fileBarRoom(359)).toBe("narrow");
    expect(fileBarRoom(340)).toBe("narrow");
  });

  test("the bar of a narrow phone also leaves out the size of the file, so it keeps one row", () => {
    expect(fileBarRoom(304)).toBe("tight");
  });

  test("a bar that is not on the screen yet measures zero, and shows everything", () => {
    expect(fileBarRoom(0)).toBe("wide");
    expect(fileBarRoom(0, 3)).toBe("wide");
  });

  test("the three modes of a Thing need more room for each step (#1570)", () => {
    expect(fileBarRoom(580, 3)).toBe("wide");
    expect(fileBarRoom(579, 3)).toBe("narrow");
    expect(fileBarRoom(384, 3)).toBe("narrow");
    expect(fileBarRoom(383, 3)).toBe("tight");
    expect(fileBarRoom(336, 3)).toBe("tight");
    expect(fileBarRoom(304, 3)).toBe("least");
  });

  test("the button that makes the file large takes room beside three modes, not beside two", () => {
    expect(fileBarRoom(580, 3, true)).toBe("wide");
    expect(fileBarRoom(448, 3, true)).toBe("narrow");
    expect(fileBarRoom(447, 3, true)).toBe("tight");
    expect(fileBarRoom(399, 3, true)).toBe("least");
    expect(fileBarRoom(340, 2, true)).toBe("narrow");
  });
});
