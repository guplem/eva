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
  });
});
