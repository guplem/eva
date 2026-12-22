import { describe, expect, test } from "bun:test";
import {
  lastAddressOf,
  rememberPage,
  type PageStore,
} from "../../../../../../src/frontends/web/client/app/last-pages.ts";

function memoryStore(): PageStore {
  const stored = new Map<string, string>();
  return {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => {
      stored.set(key, value);
    },
  };
}

describe("last pages", () => {
  test("an entry opens its top address before the person leaves it", () => {
    expect(lastAddressOf("files", memoryStore())).toBe("#/files");
  });

  test("Chats reopens the chat that the person left", () => {
    const store = memoryStore();
    rememberPage("#/chats/chat-1", store);
    expect(lastAddressOf("chats", store)).toBe("#/chats/chat-1");
  });

  test("Files reopens the folder or document, and each entry keeps its own page", () => {
    const store = memoryStore();
    rememberPage("#/files/Notes/today.md", store);
    rememberPage("#/projects/2026-01-01-0900-example-app/chat/chat-2", store);
    expect(lastAddressOf("files", store)).toBe("#/files/Notes/today.md");
    expect(lastAddressOf("projects", store)).toBe("#/projects/2026-01-01-0900-example-app/chat/chat-2");
  });

  test("a later page of the same entry replaces the earlier one", () => {
    const store = memoryStore();
    rememberPage("#/settings/vault", store);
    rememberPage("#/settings/updates", store);
    expect(lastAddressOf("settings", store)).toBe("#/settings/updates");
  });

  test("an address that names no entry is not kept", () => {
    // An empty address opens Chats, and a chat link opens a chat in Chats or in Projects: neither is a page of Chats.
    const store = memoryStore();
    rememberPage("", store);
    rememberPage("#/chat/chat-3", store);
    rememberPage("#/unknown/page", store);
    expect(lastAddressOf("chats", store)).toBe("#/chats");
  });

  test("a stored page of another entry or a bad record is ignored", () => {
    const store = memoryStore();
    store.setItem("eva.lastPages", JSON.stringify({ files: "#/chats/chat-1", chats: 7 }));
    expect(lastAddressOf("files", store)).toBe("#/files");
    expect(lastAddressOf("chats", store)).toBe("#/chats");
    store.setItem("eva.lastPages", "[]");
    expect(lastAddressOf("files", store)).toBe("#/files");
    store.setItem("eva.lastPages", "not json");
    expect(lastAddressOf("files", store)).toBe("#/files");
    rememberPage("#/files/Notes", store);
    expect(lastAddressOf("files", store)).toBe("#/files/Notes");
  });

  test("an old address of Schedules is no page of Eva's work: the entry opens its top (#1417)", () => {
    const store = memoryStore();
    rememberPage("#/schedules/daily-review", store);
    expect(lastAddressOf("eva-work", store)).toBe("#/eva-work");
  });

  test("the browser tab's own storage keeps the pages", () => {
    Object.defineProperty(globalThis, "sessionStorage", { value: memoryStore(), configurable: true });
    try {
      rememberPage("#/eva-work/daily-review");
      expect(lastAddressOf("eva-work")).toBe("#/eva-work/daily-review");
    } finally {
      Reflect.deleteProperty(globalThis, "sessionStorage");
    }
  });

  test("blocked storage gives the top address and does not throw", () => {
    const blocked: PageStore = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => rememberPage("#/files/Notes", blocked)).not.toThrow();
    expect(lastAddressOf("files", blocked)).toBe("#/files");
    // A browser with no storage at all.
    expect(() => rememberPage("#/files/Notes")).not.toThrow();
    expect(lastAddressOf("files")).toBe("#/files");
  });
});
