import { chatKind } from "../../shared/chat-kind.ts";
import type { SessionEvents } from "./session-events.ts";
import type { SessionRuntimes } from "./session-runtimes.ts";
import type { SessionRecord } from "./session-store.ts";

/** What a turn waits for before it starts: its folder, and the chat that asked for the work. It owns the held folders. */
export class TurnWaits {
  private readonly events: SessionEvents;
  private readonly runtimes: SessionRuntimes;
  /** The running turn of each Project folder, so two chats never edit one clone at once (issue 356). */
  private readonly folderTurns: Map<string, Promise<void>>;

  constructor(events: SessionEvents, runtimes: SessionRuntimes) {
    this.events = events;
    this.runtimes = runtimes;
    this.folderTurns = new Map();
  }

  /**
   * Waits until no other chat runs a turn in the folder of a Project chat, then holds the folder.
   * Two agents in one clone would pull, commit and push against each other (issue 356). Two chats
   * in one project folder would write the same files (#703, #768). Every Assistant chat runs at the
   * vault root, and Eva's vault sync handles them, so they never wait.
   */
  async takeFolder(session: SessionRecord, signal: AbortSignal): Promise<() => void> {
    if (session.mode !== "project") return () => undefined;
    const folder = session.startFolder;
    const inClone = chatKind(session) === "project";
    let told = false;
    // Several turns can wait. The first to wake takes the folder, and the others wait again.
    for (let held = this.folderTurns.get(folder); held !== undefined; held = this.folderTurns.get(folder)) {
      if (!told) {
        told = true;
        this.events.emit(session.id, {
          kind: "notice",
          text: inClone
            ? "Another chat runs a turn in this clone. This turn starts when that turn ends."
            : "Another chat of this project runs a turn. This turn starts when that turn ends.",
        });
      }
      // A front end can stop the turn inside the notice event, before the listener exists.
      if (!signal.aborted) {
        await new Promise<void>((resolve) => {
          const onAbort = (): void => resolve();
          signal.addEventListener("abort", onAbort, { once: true });
          void held.then(() => {
            signal.removeEventListener("abort", onAbort);
            resolve();
          });
        });
      }
      if (signal.aborted)
        throw new Error(
          `The turn stopped while it waited for another chat ${inClone ? "in this clone" : "of this project"}.`,
        );
    }
    let release = (): void => undefined;
    this.folderTurns.set(
      folder,
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    return () => {
      this.folderTurns.delete(folder);
      release();
    };
  }

  /**
   * A specialist chat that does work for an Assistant chat works in the vault too, and `eva work`
   * returns while the asking turn still runs. So the specialist's turn waits until that turn ends:
   * two vault turns would pull and save under each other (#703, lesson 30). The chat is busy while
   * it waits, so it cannot go, and a message to it waits in its queue.
   */
  async waitForAskingTurn(session: SessionRecord, signal: AbortSignal): Promise<void> {
    const asking = session.reportsTo;
    if (asking === null || chatKind(session) !== "specialist" || !this.runtimes.isTurnRunning(asking)) return;
    this.events.emit(session.id, {
      kind: "notice",
      text: "This chat starts when the chat that gave it the work ends its turn.",
    });
    await new Promise<void>((resolve) => {
      const done = (): void => {
        stop();
        signal.removeEventListener("abort", done);
        resolve();
      };
      const stop = this.events.subscribe((event) => {
        if (event.sessionId === asking && (event.kind === "turn_finished" || event.kind === "turn_failed")) done();
      });
      signal.addEventListener("abort", done, { once: true });
      // After the listener: the turn could end between the check above and the subscription.
      if (signal.aborted || !this.runtimes.isTurnRunning(asking)) done();
    });
    if (signal.aborted) throw new Error("The turn stopped while it waited for the chat that gave it the work.");
  }
}
