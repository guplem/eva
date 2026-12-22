import { cutTitle, defaultChatTitle, firstLineTitle, keptEarlierNames } from "../../shared/chat-names.ts";
import type { EngineName, ModelAlias } from "../../shared/engine-port.ts";
import { EvaError } from "../../shared/errors.ts";
import type { Redactor } from "../../shared/redaction.ts";
import type { SessionEvents } from "./session-events.ts";
import type { SessionRecord, SessionStore } from "./session-store.ts";
import type { SessionTree } from "./session-tree.ts";

/** What a model reads to name one branch of a chat (#1288). */
export interface BranchNameRequest {
  readonly engine: EngineName;
  /** The chat's own model, which a namer may keep. */
  readonly model: ModelAlias;
  /** Every turn of the branch, oldest first. */
  readonly turns: SessionRecord["turns"];
  /** The title of a chat, or the name of a fork: null for a fork with none yet. */
  readonly currentName: string | null;
  readonly earlierNames: readonly string[];
}

/** Names the branches of chats. The turn never waits for it, and a name that the person gave wins over it. */
export interface ChatNaming {
  /** True when Eva asks for a name after this many turns of a branch. It is read at each turn end. */
  namesAfter(turnCount: number): boolean;
  /** The name, or null to keep the name as it is. */
  name(request: BranchNameRequest): Promise<string | null>;
}

/**
 * Where a name comes from (#1288). `by hand`: the person typed it, so it locks. `asked`: the person asked a
 * model for it, so it unlocks. `automatic`: a periodic name. `first line`: the first message of a chat.
 */
type NameSource = "by hand" | "asked" | "automatic" | "first line";

export interface SessionNamesOptions {
  readonly store: SessionStore;
  readonly redactor: Redactor;
  readonly chatNaming?: ChatNaming;
}

/** The names of the chats and of their branches: by hand, by a model, or by the first line. */
export class SessionNames {
  private readonly options: SessionNamesOptions;
  private readonly events: SessionEvents;
  private readonly tree: SessionTree;

  constructor(options: SessionNamesOptions, events: SessionEvents, tree: SessionTree) {
    this.options = options;
    this.events = events;
    this.tree = tree;
  }

  /**
   * Gives a chat the person's title, and locks it against automatic names (#1288). A running turn
   * keeps it, because its end reads the record again. A first message names only a chat that still
   * has the default title, so a chat renamed to exactly the default title takes its first line.
   */
  rename(sessionId: string, title: string): SessionRecord {
    return this.retitle(this.tree.get(sessionId), title, "by hand");
  }

  /**
   * Gives a chat a name that the person asked a model for (#996). It removes the lock, so the
   * periodic names go on. The person asked for it, so every front end shows it, as for a rename.
   */
  renameAutomatically(sessionId: string, title: string): SessionRecord {
    return this.retitle(this.tree.get(sessionId), title, "asked");
  }

  /**
   * Gives a branch the person's name (issue 637), and locks it against automatic names (#1288). It is
   * apart from the title, which a fork copies from its chat, so a rename of the chat leaves the branch
   * name. The first branch takes one too (issue 647).
   */
  nameFork(sessionId: string, name: string): SessionRecord {
    return this.setForkName(this.tree.get(sessionId), name, "by hand");
  }

  /** Gives a branch a name that the person asked a model for (#996). It removes the lock of the fork name. */
  nameForkAutomatically(sessionId: string, name: string): SessionRecord {
    return this.setForkName(this.tree.get(sessionId), name, "asked");
  }

  /**
   * Names a new chat by the first line of its first message as soon as it is sent (#1288), so no front
   * end shows the default title while Eva answers. A message that waits behind it changes nothing.
   */
  nameByFirstLine(sessionId: string, text: string): void {
    const session = this.tree.get(sessionId);
    if (session.turns.length > 0 || session.parentId !== null || session.title !== defaultChatTitle) return;
    const title = firstLineTitle(this.options.redactor.redact(text));
    if (title !== defaultChatTitle) this.retitle(session, title, "first line");
  }

  /**
   * Asks for a new name of a branch in the background, when the settings say so (#1288). A chat
   * names its title, and a fork its fork name. A failed or empty answer keeps the name.
   */
  nameInBackground(sessionId: string): void {
    const naming = this.options.chatNaming;
    const session = this.options.store.get(sessionId);
    if (naming === undefined || session === undefined) return;
    const fork = session.parentId !== null;
    if (fork ? session.forkNameByHand : session.titleByHand) return;
    const turns = this.tree.branchTurns(sessionId);
    // A failed turn has no answer to name, so it does not move the next name further away.
    if (!naming.namesAfter(turns.filter((turn) => turn.failure === null).length)) return;
    void naming
      .name({
        engine: session.engine,
        model: session.modelAlias,
        turns,
        currentName: fork ? session.forkName : session.title,
        earlierNames: session.autoNames,
      })
      .then((name) => {
        const current = this.options.store.get(sessionId);
        if (name === null || current === undefined) return;
        // While the model thinks, the person may give a name, or a deleted parent may make the fork the chat.
        const nowFork = current.parentId !== null;
        if (nowFork ? current.forkNameByHand : current.titleByHand) return;
        const cleaned = cleanName(name, this.options.redactor);
        if (cleaned.length === 0 || cleaned === (nowFork ? current.forkName : current.title)) return;
        if (nowFork) this.setForkName(current, cleaned, "automatic");
        else this.retitle(current, cleaned, "automatic");
      })
      .catch(() => undefined);
  }

  private setForkName(session: SessionRecord, name: string, source: NameSource): SessionRecord {
    const cleaned = cleanName(name, this.options.redactor);
    if (cleaned.length === 0) throw new EvaError("title_invalid", "A fork name needs at least one character.");
    const updated = {
      ...session,
      forkName: cleaned,
      forkNameByHand: source === "by hand",
      // The first branch keeps its earlier names for its title, so its own fork names stay out of them.
      autoNames:
        source === "by hand" || session.parentId === null ? session.autoNames : withName(session.autoNames, cleaned),
    };
    this.options.store.save(updated);
    this.events.emit(session.id, { kind: "fork_named", name: cleaned });
    return updated;
  }

  private retitle(session: SessionRecord, title: string, source: NameSource): SessionRecord {
    const cleaned = cleanName(title, this.options.redactor);
    if (cleaned.length === 0) throw new EvaError("title_invalid", "A chat title needs at least one character.");
    const updated = {
      ...session,
      title: cleaned,
      titleByHand: source === "by hand",
      autoNames:
        source === "asked" || source === "automatic" ? withName(session.autoNames, cleaned) : session.autoNames,
    };
    this.options.store.save(updated);
    // Lesson 125: only a topic that Eva opened follows a name that the person did not choose.
    const automatic = source === "automatic" || source === "first line";
    this.events.emit(session.id, {
      kind: "session_renamed",
      title: cleaned,
      ...(automatic ? { automatic: true } : {}),
      ...(source === "first line" ? { firstLine: true } : {}),
    });
    return updated;
  }
}

/** One line, cut to the title length, and redacted. */
function cleanName(name: string, redactor: Redactor): string {
  return cutTitle(redactor.redact(name).replace(/\s+/g, " ").trim());
}

/** The newest automatic names, with a new one at the end. */
function withName(names: readonly string[], name: string): string[] {
  return [...names.filter((earlier) => earlier !== name), name].slice(-keptEarlierNames);
}
