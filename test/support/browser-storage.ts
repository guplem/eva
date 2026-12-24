/** The `localStorage` of a browser, for the unit tests of the web client. */

/** A storage that keeps its items in a map, as a browser does. */
export class FakeStorage {
  readonly items: Map<string, string>;

  constructor(initial: Record<string, string> = {}) {
    this.items = new Map(Object.entries(initial));
  }

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }

  removeItem(key: string): void {
    this.items.delete(key);
  }
}

/** Gives the page this storage. A test also gives one that throws, as in a private window, or none. */
export function useStorage(storage: unknown): void {
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
}

/** Takes the storage away again. Run it after each test. */
export function removeStorage(): void {
  Reflect.deleteProperty(globalThis, "localStorage");
}
