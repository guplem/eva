import { afterEach, describe, expect, test } from "bun:test";
import {
  composerHeightRange,
  heightShare,
  keptHeightShare,
  readComposerHeight,
  saveComposerHeight,
} from "../../../../../../src/frontends/web/client/composer/composer-height.ts";
import { FakeStorage, removeStorage, useStorage } from "../../../../../support/browser-storage.ts";

const blocked = (): never => {
  throw new Error("blocked");
};

describe("composer height", () => {
  afterEach(removeStorage);

  test("a drag keeps its height as a share of the window", () => {
    expect(heightShare(400, 800)).toBe(0.5);
  });

  test("a share stays inside the range, so the box never covers the whole chat", () => {
    expect(heightShare(790, 800)).toBe(composerHeightRange.max);
    expect(heightShare(1, 800)).toBe(composerHeightRange.min);
  });

  test("a stored share that is missing or broken gives the usual height", () => {
    expect(keptHeightShare(null)).toBeNull();
    expect(keptHeightShare("tall")).toBeNull();
    expect(keptHeightShare("0.3")).toBe(0.3);
    expect(keptHeightShare("5")).toBe(composerHeightRange.max);
  });

  test("the browser keeps the share, and a reset forgets it", () => {
    useStorage(new FakeStorage());
    expect(readComposerHeight()).toBeNull();
    saveComposerHeight(0.6);
    expect(readComposerHeight()).toBe(0.6);
    saveComposerHeight(null);
    expect(readComposerHeight()).toBeNull();
  });

  test("a blocked storage gives the usual height and loses only the save", () => {
    useStorage({ getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(readComposerHeight()).toBeNull();
    expect(() => {
      saveComposerHeight(0.6);
      saveComposerHeight(null);
    }).not.toThrow();
  });
});
