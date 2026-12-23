import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatPromptStore, type ChatPrompt } from "../../../../src/core/sessions/chat-prompt-store.ts";

let folder: string;
let logged: string[];
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-chat-prompts-"));
  logged = [];
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** A store as a new start of Eva makes it, with nothing in memory. */
function open(): ChatPromptStore {
  return new ChatPromptStore(join(folder, "chat-prompts"), {
    log: (_level, message) => void logged.push(message),
  });
}

const prompt: ChatPrompt = {
  text: "Base rules.\n\n# You are Eva\n",
  basePrompt: "Base rules.",
  rules: "# You are Eva\n",
  pinned: { text: "# Pinned files\n", notShown: 2, complete: false },
  format: {
    settings: { language: "Spanish", timeZone: "Europe/Madrid", units: "metric", clock: "24h", weekStart: "monday" },
    text: "# Format\n",
  },
  places: "# Places\n",
  outward: null,
  widgets: null,
  structureLine: null,
  placesLine: null,
};

test("a prompt is the same after a restart", () => {
  open().save("s1", prompt);
  expect(open().get("s1")).toEqual(prompt);
  expect(open().get("s2")).toBeNull();
});

test("a copy stays when the chat that it came from goes", () => {
  const store = open();
  store.save("s1", prompt);
  store.copy("s1", "s2");
  store.copy("missing", "s3");
  store.delete("s1");
  expect(store.get("s1")).toBeNull();
  expect(readdirSync(join(folder, "chat-prompts"))).toEqual(["s2.json"]);
  expect(open().get("s2")).toEqual(prompt);
});

test("a damaged file reads as no prompt, but a running Eva keeps hers", () => {
  const store = open();
  store.save("s1", prompt);
  const file = join(folder, "chat-prompts", "s1.json");
  for (const damaged of ["{ not json", '{"version":1,"prompt":{"text":"half"}}']) {
    writeFileSync(file, damaged);
    expect(open().get("s1")).toBeNull();
    expect(store.get("s1")).toEqual(prompt);
  }
});

test("a prompt that Eva cannot write stays in memory, and the log says so", () => {
  writeFileSync(join(folder, "chat-prompts"), "a file in the place of the folder");
  const store = open();
  store.save("s1", prompt);
  expect(store.get("s1")).toEqual(prompt);
  expect(logged).toEqual(["Eva could not store the prompt of a chat."]);
});

test("a delete that the disk refuses does not throw, and the prompt is gone from memory", () => {
  const store = open();
  store.save("s1", prompt);
  const file = join(folder, "chat-prompts", "s1.json");
  rmSync(file);
  mkdirSync(join(file, "inside"), { recursive: true });
  store.delete("s1");
  expect(store.get("s1")).toBeNull();
});

test("an id that is no plain name never reaches a path", () => {
  const store = open();
  store.save("../escape", prompt);
  expect(existsSync(join(folder, "escape.json"))).toBe(false);
  store.delete("../escape");
  expect(store.get("../escape")).toBeNull();
});
