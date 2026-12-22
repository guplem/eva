import { EvaError } from "../../shared/errors.ts";
import type { SessionManager } from "../sessions/session-manager.ts";
import type { SessionRecord } from "../sessions/session-store.ts";
import { listRepositories, type Clone, type CloneRepository } from "./clones.ts";

/** What uses a clone now: a chat, project work that took it, or a pull or a push. It owns both kinds of locks. */
export class CloneUse {
  private readonly sessions: SessionManager;
  /** Clones that project work has taken, so two chats never get the same working tree (lesson 49). */
  private readonly reservedClones: Set<string>;
  /** Repositories with a pull or a push running, so two never share one index. */
  private readonly syncingRepositories: Set<string>;

  constructor(sessions: SessionManager) {
    this.sessions = sessions;
    this.reservedClones = new Set();
    this.syncingRepositories = new Set();
  }

  isReserved(clone: Clone): boolean {
    return this.reservedClones.has(clone.path);
  }

  reserve(clone: Clone): void {
    this.reservedClones.add(clone.path);
  }

  release(clone: Clone): void {
    this.reservedClones.delete(clone.path);
  }

  /** The chats of a clone, closed ones and forks too. */
  chatsIn(clone: Clone): SessionRecord[] {
    return this.sessions.list().filter((session) => session.startFolder === clone.path);
  }

  async oneSyncAtATime<Result>(repository: CloneRepository, work: () => Promise<Result>): Promise<Result> {
    if (this.syncingRepositories.has(repository.path))
      throw new EvaError("session_busy", `Eva already pulls or pushes ${repository.name}. Try again when it ends.`);
    this.syncingRepositories.add(repository.path);
    try {
      return await work();
    } finally {
      this.syncingRepositories.delete(repository.path);
    }
  }

  /** True while Eva pulls or pushes any repository in the clone folder, so an undo waits (issue 523). */
  isSyncingFolder(clonePath: string): boolean {
    return listRepositories(clonePath).some((repository) => this.syncingRepositories.has(repository.path));
  }

  /** True while Eva pulls or pushes any repository of the clone. */
  isSyncing(clone: Clone): boolean {
    return clone.repositories.some((repository) => this.syncingRepositories.has(repository.path));
  }
}
