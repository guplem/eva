import { afterEach, describe, expect, test } from "bun:test";
import { chatPrompt, chatRecord, sessionParts, type SessionParts, failureOf } from "../../../support/session-parts.ts";

let parts: SessionParts | undefined;
function start(): SessionParts {
  parts = sessionParts({ chatDefaults: () => ({ model: "haiku", effort: "low" }) });
  parts.store.save(
    chatRecord("a", {
      mode: "project",
      clone: "clone-0",
      projectId: "p",
      title: "Door",
      turns: [{ startSnapshot: "s0" }, { lastMessageId: null, failure: "no" }],
    }),
  );
  return parts;
}
afterEach(() => parts?.dispose());

const input = {
  mode: "assistant" as const,
  engine: "claude-code" as const,
  startFolder: "/vault",
  source: "web" as const,
};

test("a new chat takes the defaults of its mode, and a given title is no first line", () => {
  const { creation, store } = start();
  const chat = creation.createSession(input);
  expect(chat).toMatchObject({ modelAlias: "haiku", effort: "low", title: "New chat", titleByHand: false });
  expect(store.get(chat.id)).toEqual(chat);
  const named = creation.createSession({ ...input, model: "opus", title: "Morning" });
  expect(named).toMatchObject({ modelAlias: "opus", title: "Morning", titleByHand: true });
});

test("a fork goes on from an answer in the same place", () => {
  const { creation, store } = start();
  expect(creation.fork("a", "a-m0")).toMatchObject({
    parentId: "a",
    forkAtMessageId: "a-m0",
    forkFromEngineSessionId: "engine-a",
    clone: "clone-0",
    projectId: "p",
    title: "Door",
  });
  store.save(chatRecord("closed", { closed: true, turns: [{}] }));
  expect(() => creation.fork("closed", "closed-m0")).toThrow("This chat is closed");
});

test("a fork takes the prompt of its chat, and a retry of the first answer takes none (#1464)", async () => {
  const { creation, runtimes, prompts } = start();
  prompts.save("a", chatPrompt("The first rules."));
  const fork = creation.fork("a", "a-m0");
  prompts.delete("a");
  expect(prompts.get(fork.id)?.text).toBe("The first rules.");
  prompts.save("a", chatPrompt("The first rules."));
  const later = await creation.retry("a", 1);
  expect(prompts.get(later.id)?.text).toBe("The first rules.");
  const restarted = await creation.retry("a", 0);
  expect(prompts.get(restarted.id)).toBeNull();
  while (runtimes.isActive(later.id) || runtimes.isActive(restarted.id)) await Bun.sleep(1);
});

describe("a retry", () => {
  test("branches at the answer before the turn, and sends the message again", async () => {
    const { creation, tree, runtimes } = start();
    const branch = await creation.retry("a", 1);
    expect(branch).toMatchObject({ parentId: "a", forkAtMessageId: "a-m0", pendingRestore: null });
    expect(runtimes.isActive(branch.id)).toBe(true);
    while (runtimes.isActive(branch.id)) await Bun.sleep(1);
    expect(tree.get(branch.id).turns[0]?.userText).toBe("question 1");
  });

  test("of the first turn starts with no history, and an undo waits for the turn", async () => {
    const { creation, runtimes } = start();
    const branch = await creation.retry("a", 0, "undo");
    expect(branch).toMatchObject({ parentId: "a", forkAtMessageId: null, pendingRestore: "s0" });
    while (runtimes.isActive(branch.id)) await Bun.sleep(1);
    expect(await failureOf(creation.retry("a", 7))).toContain("has no turn 7");
  });

  test("of the first turn of a fork goes on from the parent's answer", async () => {
    const { creation, store, runtimes } = start();
    store.save(chatRecord("fork", { parentId: "a", forkAtMessageId: "a-m0", turns: [{}] }));
    const branch = await creation.retry("fork", 0);
    expect(branch).toMatchObject({ parentId: "a", forkAtMessageId: "a-m0" });
    while (runtimes.isActive(branch.id)) await Bun.sleep(1);
  });
});

test("a branch in another clone is a new root that remembers its point", () => {
  const { creation } = start();
  const place = { startFolder: "/vault/clone-1", clone: "clone-1" };
  const point = { engineSessionId: "engine-a", atMessageId: "a-m0" };
  expect(creation.createMovedBranch("a", point, place)).toMatchObject({
    parentId: null,
    clone: "clone-1",
    title: "Door",
    forkFromEngineSessionId: "engine-a",
    forkedFrom: { sessionId: "a", clone: "clone-0", engineSessionId: "engine-a", atMessageId: "a-m0" },
  });
  expect(creation.createMovedBranch("a", null, place).forkFromEngineSessionId).toBeNull();
});
