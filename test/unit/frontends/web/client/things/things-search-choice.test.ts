import { afterEach, describe, expect, test } from "bun:test";
import { defaultSearchFilters } from "../../../../../../src/core/things/thing-search.ts";
import {
  defaultSearchChoice,
  placeChoice,
  readSearchChoice,
  saveSearchChoice,
  searchChoiceKey,
} from "../../../../../../src/frontends/web/client/things/things-search-choice.ts";

class MemoryStorage {
  public readonly items = new Map<string, string>();
  public getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  public setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
}

function useStorage(storage: unknown): void {
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
}

afterEach(() => Reflect.deleteProperty(globalThis, "localStorage"));

describe("the choice of the Things page (#1440)", () => {
  test("stays as the person left it", () => {
    useStorage(new MemoryStorage());
    expect(readSearchChoice()).toEqual(defaultSearchChoice);
    saveSearchChoice({ filters: ["archive:deleted"], sort: "updated" });
    expect(readSearchChoice()).toEqual({ filters: ["archive:deleted"], sort: "updated" });
  });

  test("a broken value or no storage gives the defaults, and a save never throws", () => {
    const storage = new MemoryStorage();
    storage.setItem(searchChoiceKey, "{not json");
    useStorage(storage);
    expect(readSearchChoice()).toEqual(defaultSearchChoice);
    storage.setItem(searchChoiceKey, JSON.stringify({ filters: [1, "state:ready"], sort: "odd" }));
    expect(readSearchChoice()).toEqual({ filters: ["state:ready"], sort: "priority" });
    useStorage(undefined);
    expect(readSearchChoice()).toEqual(defaultSearchChoice);
    expect(() => saveSearchChoice(defaultSearchChoice)).not.toThrow();
  });

  test("a page for one place keeps the default filters and adds that place", () => {
    expect(placeChoice("Projects/2026-01-01-1000-example-app", "updated")).toEqual({
      filters: [...defaultSearchFilters, "place:Projects/2026-01-01-1000-example-app"],
      sort: "updated",
    });
  });
});
