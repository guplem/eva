import { afterEach, describe, expect, test } from "bun:test";
import {
  chatReplies,
  defaultRepliesWhileTyping,
  fillsSuggestion,
  readRepliesWhileTyping,
  saveRepliesWhileTyping,
  shownReplies,
  suggestionHint,
} from "../../../../../../src/frontends/web/client/composer/suggested-replies.ts";

const answer = "Shall I go on?\n[[reply: Yes]]\n[[reply: No]]";
const free = { kind: "assistant", closed: false, busy: false, newest: { answerText: answer, failure: null } } as const;

describe("chatReplies (#1127)", () => {
  test("gives the replies of the newest answer of a free chat with Eva", () => {
    expect(chatReplies(free)).toEqual(["Yes", "No"]);
  });

  test("gives none in a Project chat or a specialist chat, also when the answer holds the marker", () => {
    expect(chatReplies({ ...free, kind: "project" })).toEqual([]);
    expect(chatReplies({ ...free, kind: "specialist" })).toEqual([]);
  });

  test("gives none while the chat is busy, for a closed chat, or with no answer", () => {
    expect(chatReplies({ ...free, busy: true })).toEqual([]);
    expect(chatReplies({ ...free, closed: true })).toEqual([]);
    expect(chatReplies({ ...free, newest: undefined })).toEqual([]);
  });

  test("gives none for a failed or stopped answer", () => {
    expect(chatReplies({ ...free, newest: { answerText: answer, failure: "The turn failed." } })).toEqual([]);
  });

  test("gives none for an answer with no reply line", () => {
    expect(chatReplies({ ...free, newest: { answerText: "Done.", failure: null } })).toEqual([]);
  });
});

describe("shownReplies", () => {
  const box = { text: "", files: 0, locked: false, busy: false, keep: false };

  test("shows the replies in an empty free box", () => {
    expect(shownReplies(["Yes", "No"], box)).toEqual(["Yes", "No"]);
  });

  test("hides them once the person types any character, also a space or a new line, so Tab never drops it", () => {
    for (const text of ["x", " ", "\n"]) expect(shownReplies(["Yes"], { ...box, text })).toEqual([]);
  });

  test("hides them with an attached file, while the box is locked or busy", () => {
    expect(shownReplies(["Yes"], { ...box, files: 1 })).toEqual([]);
    expect(shownReplies(["Yes"], { ...box, locked: true })).toEqual([]);
    expect(shownReplies(["Yes"], { ...box, busy: true })).toEqual([]);
  });

  test("keeps them while the person types when the person chose to keep them (#1191)", () => {
    expect(shownReplies(["Yes", "No"], { ...box, keep: true, text: "Maybe" })).toEqual(["Yes", "No"]);
  });

  test("still hides kept replies with an attached file, or while the box is locked or busy", () => {
    const kept = { ...box, keep: true, text: "Maybe" };
    expect(shownReplies(["Yes"], { ...kept, files: 1 })).toEqual([]);
    expect(shownReplies(["Yes"], { ...kept, locked: true })).toEqual([]);
    expect(shownReplies(["Yes"], { ...kept, busy: true })).toEqual([]);
  });
});

describe("the choice of replies while typing (#1191)", () => {
  afterEach(() => Reflect.deleteProperty(globalThis, "localStorage"));

  function useStorage(storage: unknown): void {
    Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
  }

  function mapStorage(): Storage {
    const items = new Map<string, string>();
    return {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
    } as unknown as Storage;
  }

  test("a new browser hides the replies when the person types, as before", () => {
    useStorage(mapStorage());
    expect(defaultRepliesWhileTyping).toBe("hide");
    expect(readRepliesWhileTyping()).toBe("hide");
  });

  test("a browser keeps the choice of the person", () => {
    useStorage(mapStorage());
    saveRepliesWhileTyping("keep");
    expect(readRepliesWhileTyping()).toBe("keep");
    saveRepliesWhileTyping("hide");
    expect(readRepliesWhileTyping()).toBe("hide");
  });

  test("a broken value or blocked storage gives the default", () => {
    const storage = mapStorage();
    storage.setItem("eva.replies-while-typing", "toString");
    useStorage(storage);
    expect(readRepliesWhileTyping()).toBe("hide");
    const blocked = (): never => {
      throw new Error("blocked");
    };
    useStorage({ getItem: blocked, setItem: blocked });
    expect(readRepliesWhileTyping()).toBe("hide");
    expect(() => saveRepliesWhileTyping("keep")).not.toThrow();
  });
});

describe("fillsSuggestion", () => {
  const tab = { key: "Tab", shiftKey: false, ctrlKey: false, metaKey: false, altKey: false };
  const press = { ...tab, isComposing: false, keyCode: 9 };
  const state = { shown: true, mentionOpen: false, typed: false };

  test("a plain Tab puts the shown suggestion in the box", () => {
    expect(fillsSuggestion(press, state)).toBe(true);
  });

  test("Tab does what it does today with no suggestion or with the mention list open", () => {
    expect(fillsSuggestion(press, { ...state, shown: false })).toBe(false);
    expect(fillsSuggestion(press, { ...state, mentionOpen: true })).toBe(false);
  });

  test("Tab moves the focus as before in a box with text, so it never drops the typed text (#1191)", () => {
    expect(fillsSuggestion(press, { ...state, typed: true })).toBe(false);
  });

  test("Shift+Tab and Tab with another modifier key leave the box", () => {
    for (const modifier of ["shiftKey", "ctrlKey", "metaKey", "altKey"] as const)
      expect(fillsSuggestion({ ...press, [modifier]: true }, state)).toBe(false);
  });

  test("a key of an input method and another key send nothing", () => {
    expect(fillsSuggestion({ ...press, isComposing: true }, state)).toBe(false);
    expect(fillsSuggestion({ ...press, keyCode: 229 }, state)).toBe(false);
    expect(fillsSuggestion({ ...press, key: "Enter" }, state)).toBe(false);
  });
});

describe("the words of a suggestion", () => {
  test("a hint for a screen reader names the reply and the key", () => {
    expect(suggestionHint("Yes")).toBe("Suggested reply: Yes. Press Tab to put it in the box.");
  });
});
