import { afterEach, describe, expect, test } from "bun:test";
import type { BranchNameRequest, ChatNaming } from "../../../../src/core/sessions/session-names.ts";
import { chatRecord, sessionParts, type SessionParts } from "../../../support/session-parts.ts";

let parts: SessionParts | undefined;
function start(chatNaming?: ChatNaming): SessionParts {
  parts = sessionParts(chatNaming === undefined ? {} : { chatNaming });
  return parts;
}
afterEach(() => parts?.dispose());

const naming = (name: string | null, asked: BranchNameRequest[] = []): ChatNaming => ({
  namesAfter: () => true,
  name: (request) => {
    asked.push(request);
    return Promise.resolve(name);
  },
});

describe("a name by hand", () => {
  test("is one line, locks the chat, and a name from a model unlocks it", () => {
    const { names, store, sent } = start();
    store.save(chatRecord("a"));
    expect(names.rename("a", "  Two\n words ")).toMatchObject({ title: "Two words", titleByHand: true });
    expect(names.renameAutomatically("a", "Better")).toMatchObject({ titleByHand: false, autoNames: ["Better"] });
    expect(sent[0]).toMatchObject({ kind: "session_renamed", title: "Two words" });
    expect(() => names.rename("a", " ")).toThrow("at least one character");
  });

  test("of a branch is apart from its title", () => {
    const { names, store } = start();
    store.save(chatRecord("a"));
    store.save(chatRecord("f", { parentId: "a" }));
    expect(names.nameFork("f", "Try two")).toMatchObject({ forkName: "Try two", forkNameByHand: true });
    expect(names.nameForkAutomatically("f", "Try 2")).toMatchObject({ forkNameByHand: false, autoNames: ["Try 2"] });
    expect(names.nameForkAutomatically("a", "First")).toMatchObject({ forkName: "First", autoNames: [] });
    expect(() => names.nameFork("f", "")).toThrow("at least one character");
  });
});

test("the first message names a chat with the default title only", () => {
  const { names, store, sent } = start();
  store.save(chatRecord("a"));
  store.save(chatRecord("b", { title: "Mine" }));
  names.nameByFirstLine("a", "Fix the door\nplease");
  names.nameByFirstLine("b", "Fix the door");
  expect(store.get("a")?.title).toBe("Fix the door");
  expect(store.get("b")?.title).toBe("Mine");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ automatic: true, firstLine: true });
});

describe("a name in the background", () => {
  test("gives a chat its title and a fork its fork name, from every turn of the branch", async () => {
    const asked: BranchNameRequest[] = [];
    const { names, store } = start(naming("The door", asked));
    store.save(chatRecord("a", { titleByHand: false, turns: [{}] }));
    store.save(chatRecord("f", { parentId: "a", forkAtMessageId: "a-m0", turns: [{}] }));
    names.nameInBackground("a");
    names.nameInBackground("f");
    await Bun.sleep(0);
    expect(store.get("a")?.title).toBe("The door");
    expect(store.get("f")).toMatchObject({ forkName: "The door", title: "New chat" });
    expect(asked.map((request) => request.turns.length)).toEqual([1, 2]);
  });

  test("never replaces a name by hand, also one that comes meanwhile", async () => {
    const { names, store } = start(naming("The door"));
    store.save(chatRecord("a", { titleByHand: true }));
    store.save(chatRecord("b", { titleByHand: false }));
    names.nameInBackground("a");
    names.nameInBackground("b");
    names.rename("b", "Mine");
    await Bun.sleep(0);
    expect([store.get("a")?.title, store.get("b")?.title]).toEqual(["New chat", "Mine"]);
  });

  test("changes nothing with no naming, no answer or a gone chat", async () => {
    const none = start();
    none.store.save(chatRecord("a", { titleByHand: false }));
    none.names.nameInBackground("a");
    none.dispose();
    const { names, store, sent } = start(naming(null));
    store.save(chatRecord("a", { titleByHand: false }));
    names.nameInBackground("a");
    names.nameInBackground("gone");
    await Bun.sleep(0);
    expect(sent).toEqual([]);
  });
});
