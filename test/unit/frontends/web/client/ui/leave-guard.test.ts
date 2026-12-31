import { afterEach, describe, expect, test } from "bun:test";
import {
  answerLeave,
  askToLeave,
  hasUnsavedChanges,
  holdLeave,
  isAskingToLeave,
  leaveQuestion,
  subscribeToLeave,
  subscribeToStay,
  watchLeaving,
  type LeaveHold,
  type LeaveWindow,
} from "../../../../../../src/frontends/web/client/ui/leave-guard.ts";

const holds: LeaveHold[] = [];
const hold = (save: (() => Promise<boolean>) | null = () => Promise.resolve(true)): LeaveHold => {
  const held = holdLeave(save);
  holds.push(held);
  return held;
};

afterEach(async () => {
  await answerLeave("stay");
  for (const held of holds.splice(0)) held.release();
});

describe("askToLeave", () => {
  test("with nothing unsaved, the move runs at once", () => {
    let moved = false;
    askToLeave(() => (moved = true));
    expect(moved).toBe(true);
    expect(isAskingToLeave()).toBe(false);
  });

  test("with an unsaved change, the move waits and the listeners hear it", () => {
    let heard = 0;
    const stop = subscribeToLeave(() => heard++);
    hold();
    let moved = false;
    askToLeave(() => (moved = true));
    expect(moved).toBe(false);
    expect(leaveQuestion()).toEqual({ move: "leave", canSave: true });
    expect(heard).toBe(1);
    stop();
  });

  test("a released guard asks no more", () => {
    const held = holdLeave(() => Promise.resolve(true));
    expect(hasUnsavedChanges()).toBe(true);
    held.release();
    expect(hasUnsavedChanges()).toBe(false);
  });

  test("a guard with no save hides Save for the whole question", () => {
    hold();
    hold(null);
    askToLeave(() => undefined);
    expect(leaveQuestion()).toEqual({ move: "leave", canSave: false });
  });
});

describe("LeaveHold.ask", () => {
  test("asks about its own guard only, with the name of the move", async () => {
    const saved: string[] = [];
    hold(() => {
      saved.push("page");
      return Promise.resolve(true);
    });
    const dialog = hold(() => {
      saved.push("dialog");
      return Promise.resolve(true);
    });
    let closed = false;
    dialog.ask(() => (closed = true), "close");
    expect(leaveQuestion()).toEqual({ move: "close", canSave: true });
    expect(await answerLeave("save")).toBe(true);
    expect(saved).toEqual(["dialog"]);
    expect(closed).toBe(true);
  });

  test("a guard with no save under a page with one still hides Save only for itself", () => {
    hold(null);
    const page = hold();
    page.ask(() => undefined, "load again");
    expect(leaveQuestion()).toEqual({ move: "load again", canSave: true });
  });

  test("after its release, the move runs at once", () => {
    const held = holdLeave(() => Promise.resolve(true));
    held.release();
    let moved = false;
    held.ask(() => (moved = true), "close");
    expect(moved).toBe(true);
  });
});

describe("answerLeave", () => {
  test("Stay keeps the page and the guard", async () => {
    hold();
    let moved = false;
    askToLeave(() => (moved = true));
    expect(await answerLeave("stay")).toBe(false);
    expect(moved).toBe(false);
    expect(isAskingToLeave()).toBe(false);
    expect(hasUnsavedChanges()).toBe(true);
  });

  test("tells a listener when the person stays, so what the move wanted goes too", async () => {
    let stays = 0;
    const stop = subscribeToStay(() => (stays += 1));
    let saved = false;
    hold(() => Promise.resolve(saved));
    askToLeave(() => undefined);
    await answerLeave("stay");
    expect(stays).toBe(1);
    // A failed save keeps the page too.
    askToLeave(() => undefined);
    await answerLeave("save");
    expect(stays).toBe(2);
    saved = true;
    askToLeave(() => undefined);
    await answerLeave("save");
    askToLeave(() => undefined);
    await answerLeave("discard");
    expect(stays).toBe(2);
    stop();
    askToLeave(() => undefined);
    await answerLeave("stay");
    expect(stays).toBe(2);
  });

  test("Discard makes the move without a save, and the move itself asks no more", async () => {
    let saves = 0;
    hold(() => {
      saves++;
      return Promise.resolve(true);
    });
    let inner = false;
    askToLeave(() => askToLeave(() => (inner = true)));
    expect(await answerLeave("discard")).toBe(true);
    expect(inner).toBe(true);
    expect(saves).toBe(0);
  });

  test("Discard keeps each guard until its form releases it, so a form that stays still asks later", async () => {
    hold();
    askToLeave(() => undefined);
    await answerLeave("discard");
    expect(hasUnsavedChanges()).toBe(true);
  });

  test("Save runs every save, then makes the move", async () => {
    const saved: string[] = [];
    hold(() => {
      saved.push("first");
      return Promise.resolve(true);
    });
    hold(() => {
      saved.push("second");
      return Promise.resolve(true);
    });
    let moved = false;
    askToLeave(() => (moved = true));
    expect(await answerLeave("save")).toBe(true);
    expect(saved).toEqual(["first", "second"]);
    expect(moved).toBe(true);
  });

  test("a failed save keeps the page, so the form can show why", async () => {
    hold(() => Promise.resolve(false));
    let moved = false;
    askToLeave(() => (moved = true));
    expect(await answerLeave("save")).toBe(false);
    expect(moved).toBe(false);
    expect(isAskingToLeave()).toBe(false);
    expect(hasUnsavedChanges()).toBe(true);
  });

  test("Save does nothing for a guard with no save", async () => {
    hold(null);
    let moved = false;
    askToLeave(() => (moved = true));
    expect(await answerLeave("save")).toBe(false);
    expect(moved).toBe(false);
  });

  test("with no move waiting, an answer does nothing", async () => {
    expect(await answerLeave("discard")).toBe(false);
  });
});

/** A window with an address, a history of entries and listeners in order, as a browser has. */
class FakeWindow extends EventTarget implements LeaveWindow {
  entries: { hash: string; state: unknown }[] = [{ hash: "#/projects", state: null }];
  at = 0;
  readonly seen: string[] = [];
  /** The address that each event that reached the views says the person left. */
  readonly left: string[] = [];
  readonly history = {
    state: null as unknown,
    replaceState: (data: unknown, _unused: string, url?: string): void => {
      this.entries[this.at] = { hash: url === undefined ? this.address : hashOf(url), state: data };
      this.history.state = data;
    },
    pushState: (data: unknown, _unused: string, url: string): void => {
      this.entries.splice(this.at + 1);
      this.entries.push({ hash: hashOf(url), state: data });
      this.at += 1;
      this.history.state = data;
    },
    back: (): void => this.history.go(-1),
    forward: (): void => this.history.go(1),
    go: (delta: number): void => this.step(delta),
  };

  constructor(staysOnPage?: (oldURL: string, newURL: string) => boolean) {
    super();
    watchLeaving(this, staysOnPage);
    // A view listens after the watch, as App does.
    this.addEventListener("hashchange", (event) => {
      this.seen.push(this.address);
      this.left.push(hashOf((event as HashChangeEvent).oldURL));
    });
  }

  get address(): string {
    return this.entries[this.at]?.hash ?? "";
  }

  /** A tap on a link or a tab: a new entry, then the event. */
  link(hash: string): void {
    const oldURL = urlOf(this.address);
    this.history.pushState(null, "", urlOf(hash));
    this.fire(oldURL);
  }

  private step(by: number): void {
    const oldURL = urlOf(this.address);
    this.at += by;
    this.history.state = this.entries[this.at]?.state ?? null;
    this.fire(oldURL);
  }

  private fire(oldURL: string): void {
    this.dispatchEvent(Object.assign(new Event("hashchange"), { oldURL, newURL: urlOf(this.address) }));
  }
}

const urlOf = (hash: string): string => `http://eva.test/${hash}`;
const hashOf = (url: string): string => new URL(url, "http://eva.test/").hash;

describe("watchLeaving", () => {
  test("with nothing unsaved, a new address reaches the views", () => {
    const window = new FakeWindow();
    window.link("#/chats");
    expect(window.seen).toEqual(["#/chats"]);
  });

  test("a tap on a link asks, and the old address comes back until the answer", async () => {
    const window = new FakeWindow();
    hold();
    window.link("#/chats");
    expect(window.address).toBe("#/projects");
    expect(window.seen).toEqual([]);
    expect(isAskingToLeave()).toBe(true);

    expect(await answerLeave("discard")).toBe(true);
    expect(window.entries.map((entry) => entry.hash)).toEqual(["#/projects", "#/chats"]);
    expect(window.address).toBe("#/chats");
    expect(window.seen).toEqual(["#/chats"]);
    // App keeps the page that the person left, so its entry opens it again (#1206).
    expect(window.left).toEqual(["#/projects"]);
  });

  test("Stay after a link keeps one entry for the page, so Back leaves it at once", async () => {
    const window = new FakeWindow();
    window.link("#/files");
    hold();
    window.link("#/chats");
    await answerLeave("stay");
    expect(window.address).toBe("#/files");
    expect(window.entries.slice(0, window.at + 1).map((entry) => entry.hash)).toEqual(["#/projects", "#/files"]);
  });

  test("Back asks, Stay keeps the entry before the page, and Discard goes back", async () => {
    const window = new FakeWindow();
    window.link("#/settings");
    hold();
    window.history.back();
    expect(window.address).toBe("#/settings");
    await answerLeave("stay");
    expect(window.address).toBe("#/settings");
    expect(window.entries.map((entry) => entry.hash)).toEqual(["#/projects", "#/settings"]);

    window.history.back();
    expect(await answerLeave("discard")).toBe(true);
    expect(window.address).toBe("#/projects");
    expect(window.seen).toEqual(["#/settings", "#/projects"]);
  });

  test("Forward asks too, and Stay keeps the page", async () => {
    const window = new FakeWindow();
    window.link("#/settings");
    window.history.back();
    hold();
    window.history.forward();
    expect(window.address).toBe("#/projects");
    await answerLeave("stay");
    expect(window.address).toBe("#/projects");
    window.history.forward();
    await answerLeave("discard");
    expect(window.address).toBe("#/settings");
  });

  test("a jump of two entries steps back to the page, and Discard makes the same jump", async () => {
    const window = new FakeWindow();
    window.link("#/files");
    window.link("#/settings");
    hold();
    window.history.go(-2);
    expect(window.address).toBe("#/settings");
    expect(await answerLeave("discard")).toBe(true);
    expect(window.address).toBe("#/projects");
    expect(window.seen).toEqual(["#/files", "#/settings", "#/projects"]);
  });

  test("a move while the question is open does not replace the question", async () => {
    const window = new FakeWindow();
    hold();
    window.link("#/chats");
    window.link("#/files");
    expect(window.address).toBe("#/projects");
    await answerLeave("discard");
    expect(window.address).toBe("#/chats");
  });

  test("a move that keeps the same page asks nothing", () => {
    const window = new FakeWindow(() => true);
    hold();
    window.link("#/settings/engines/pi");
    expect(isAskingToLeave()).toBe(false);
    expect(window.seen).toEqual(["#/settings/engines/pi"]);
  });

  test("a reload or a closed tab asks the browser only with an unsaved change", () => {
    const window = new FakeWindow();
    const unload = (): Event => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event;
    };
    expect(unload().defaultPrevented).toBe(false);
    hold();
    expect(unload().defaultPrevented).toBe(true);
  });
});
