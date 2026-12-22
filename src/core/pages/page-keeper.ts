import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Favorite } from "../files/vault-favorites.ts";
import type { Project } from "../projects/project-catalog.ts";
import { assertPinnable } from "../sessions/session-changes.ts";
import type { SessionManager } from "../sessions/session-manager.ts";
import type { SessionRecord } from "../sessions/session-store.ts";
import { requireVault } from "../vault/vault-presence.ts";
import { savedPathOf } from "./chat-pages.ts";
import { olderVersionPath, pagePlaces, type PagePlaces } from "./page-places.ts";
import { removeSavedPage, savePage } from "./saved-pages.ts";

export interface PageKeeperOptions {
  readonly vaultPath: string | null;
  readonly now: () => Date;
  readonly sessions: Pick<SessionManager, "list" | "get" | "pinPage" | "repinEverywhere" | "unpinEverywhere">;
  readonly projects: () => Project[];
  readonly favorites: () => Favorite[];
}

/** Save, places, remove and pin of the pages of the chats (#1130), with the pins of the chats that follow them. */
export class PageKeeper {
  private readonly options: PageKeeperOptions;

  constructor(options: PageKeeperOptions) {
    this.options = options;
  }

  /**
   * Keeps the page of a chat answer (#1130). Answers its saved path. The idle sweep commits it. `folder` is the
   * folder that the person chose (#1379). With none, the page stays with its older version, or goes to `.eva/pages/`.
   */
  save(path: string, folder?: string): { path: string } {
    const vaultPath = requireVault(this.options.vaultPath);
    const before = savedPathOf(vaultPath, path);
    const older = olderVersionPath(vaultPath, path);
    const saved = savePage(vaultPath, path, folder, this.options.now());
    // A pin names the saved file, so it follows the page to its new place. A file that the person changed
    // is their own now: the save did not replace it, and its pins still show it.
    if (before !== null && before !== saved && (before === older || !existsSync(join(vaultPath, before))))
      this.options.sessions.repinEverywhere(before, saved);
    return { path: saved };
  }

  /** The folders that the chooser of Save suggests for a page (#1379). `sessionId` names the chat that shows it. */
  places(path: string, sessionId?: string): PagePlaces {
    const projectId = this.options.sessions.list().find((session) => session.id === sessionId)?.projectId ?? null;
    const project =
      projectId === null ? null : (this.options.projects().find((candidate) => candidate.id === projectId) ?? null);
    // A project in an extra root has no folder in the vault, so it is no place for a page.
    const folder = project?.vaultFolder ?? null;
    const folders = this.options.favorites().filter((favorite) => favorite.kind === "folder");
    return pagePlaces(
      requireVault(this.options.vaultPath),
      path,
      project === null || folder === null ? null : { path: folder, title: project.title },
      folders.map((favorite) => ({
        path: favorite.path,
        ...(favorite.title === undefined ? {} : { title: favorite.title }),
      })),
    );
  }

  /** Deletes a saved page, and unpins it from each chat, so no column shows a page that is gone (#1130). */
  remove(path: string): { path: string } {
    const removed = removeSavedPage(requireVault(this.options.vaultPath), path);
    this.options.sessions.unpinEverywhere(removed);
    return { path: removed };
  }

  /** Pins a page beside one branch of a chat, which also saves it, or unpins with null (#1130). */
  pin(sessionId: string, path: string | null): SessionRecord {
    // Before the save, so a refused pin changes no file.
    if (path !== null) assertPinnable(this.options.sessions.get(sessionId));
    return this.options.sessions.pinPage(sessionId, path === null ? null : this.save(path).path);
  }
}
