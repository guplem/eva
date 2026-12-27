import { expect, test } from "bun:test";
import {
  forgetNextMode,
  nextModeOf,
  openNextIn,
} from "../../../../../../src/frontends/web/client/things/thing-mode.ts";

test("a Thing opens to read, but the next open of one path can take another mode, once (#1570)", () => {
  const path = "Life/Things/Water the plants.thing.md";
  expect(nextModeOf(path)).toBe("formatted");
  openNextIn(path, "form");
  expect(nextModeOf("Life/Things/Another.thing.md")).toBe("formatted");
  expect(nextModeOf(path)).toBe("form");
  forgetNextMode(path);
  expect(nextModeOf(path)).toBe("formatted");
});

test("a file that opens before the named one does not take its mode away", () => {
  const path = "Life/Things/Water the plants.thing.md";
  openNextIn(path, "raw");
  forgetNextMode("Notes/list.md");
  expect(nextModeOf(path)).toBe("raw");
  forgetNextMode(path);
});
