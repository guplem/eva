import { join } from "node:path";
import { chatKind } from "../../shared/chat-kind.ts";
import { EvaError } from "../../shared/errors.ts";
import { receivedFileNote } from "../../shared/received-files.ts";
import { saveInClone } from "../projects/clone-files.ts";
import type { Project } from "../projects/project-catalog.ts";
import type { SessionRecord } from "../sessions/session-store.ts";
import type { VaultEncryption } from "../vault/vault-encryption.ts";
import { requireVault } from "../vault/vault-presence.ts";
import {
  browseVault,
  createVaultEntry,
  deleteVaultEntry,
  duplicateVaultFile,
  existingVaultPaths,
  normalizedPath,
  renameVaultEntry,
  saveVaultFile,
  type BrowsedPath,
} from "./file-browser.ts";
import { downloadVaultPath, viewVaultFile, type VaultDownload } from "./file-download.ts";
import { thumbnailOf } from "./file-thumbnail.ts";
import { decryptMoveOf, encryptMoveOf, newSecretPlace } from "./secret-moves.ts";
import { findBacklinks, type BacklinksResult } from "./vault-backlinks.ts";
import { dropFavorites, moveFavorites, readFavorites, setFavorite, type Favorite } from "./vault-favorites.ts";
import { saveReceivedFile } from "./vault-files.ts";
import { searchVault, type SearchResult } from "./vault-search.ts";

export interface FilesOptions {
  readonly vaultPath: string | null;
  readonly redact: (text: string) => string;
  /** The chat with this id. It throws when the chat is gone. */
  readonly chatOf: (sessionId: string) => SessionRecord;
  readonly projects: () => Project[];
  readonly encryption: Pick<VaultEncryption, "encryptByRename" | "createEncrypted" | "decryptByRename">;
  /** The paths among these that the vault remote still holds in a plain version, or null when Eva cannot say. */
  readonly plainOnRemote: (paths: readonly string[]) => Promise<string[] | null>;
  readonly checkPlainHistory: () => void;
}

/** The vault's files for the file explorer, the chats and the front ends: browse, change, favorites, receive, encrypt. */
export class Files {
  private readonly options: FilesOptions;

  constructor(options: FilesOptions) {
    this.options = options;
  }

  /** A vault folder's entries, or a text file, for the file explorer of the web page. */
  browse(path: string): BrowsedPath {
    return browseVault(requireVault(this.options.vaultPath), path, (text) => this.options.redact(text));
  }

  /** The paths that the Files page opens, so a chat links only these (#932). */
  existing(paths: readonly string[]): string[] {
    return existingVaultPaths(requireVault(this.options.vaultPath), paths);
  }

  /**
   * The vault files and folders whose name holds `query`, and with `contents` the files whose text
   * holds it. With `shareable`, only what a chat in a clone may be given (#706).
   */
  search(query: string, contents: boolean, shareable = false): SearchResult {
    return searchVault(requireVault(this.options.vaultPath), query, { contents, shareable }, (text) =>
      this.options.redact(text),
    );
  }

  /** The vault notes that link to the file at `path`, for the links button of the file explorer (#992). */
  backlinks(path: string): BacklinksResult {
    return findBacklinks(requireVault(this.options.vaultPath), path, (text) => this.options.redact(text));
  }

  /** A vault file, or a folder as one zip, for the Download button of the file explorer. */
  download(path: string): VaultDownload {
    return downloadVaultPath(requireVault(this.options.vaultPath), path, (text) => this.options.redact(text));
  }

  /** A vault file for a tab of its own (#1371): the checks of a download, and never a folder. */
  view(path: string): VaultDownload {
    return viewVaultFile(requireVault(this.options.vaultPath), path, (text) => this.options.redact(text));
  }

  /** A small copy of a vault image for the preview in a chat bubble, with the checks of a download (#1345). */
  async thumbnail(path: string): Promise<VaultDownload> {
    return thumbnailOf(this.download(path));
  }

  /** Replaces the text of a vault file from the file explorer. The idle sweep commits the change. */
  save(path: string, version: string, text: string): BrowsedPath {
    return saveVaultFile(requireVault(this.options.vaultPath), path, version, text, (shown) =>
      this.options.redact(shown),
    );
  }

  /** Renames a vault file or folder from the file explorer, and answers its new path. The idle sweep commits it. */
  rename(path: string, name: string): { path: string } {
    const vaultPath = requireVault(this.options.vaultPath);
    const renamed = renameVaultEntry(vaultPath, path, name);
    try {
      moveFavorites(vaultPath, normalizedPath(path), renamed);
    } catch {
      // The rename is done. A favorite that could not follow it shows as missing, and the person can star it again.
    }
    return { path: renamed };
  }

  /** Makes an empty file or folder in a vault folder from the file explorer (#1117). Answers its path. */
  create(folder: string, name: string, kind: "file" | "folder"): { path: string } {
    return { path: createVaultEntry(requireVault(this.options.vaultPath), folder, name, kind) };
  }

  /** Deletes a vault file or folder from the file explorer (#1117). The idle sweep commits it. */
  delete(path: string): { path: string } {
    const vaultPath = requireVault(this.options.vaultPath);
    deleteVaultEntry(vaultPath, path);
    try {
      dropFavorites(vaultPath, normalizedPath(path));
    } catch {
      // The delete is done. A favorite that stays shows as missing, and the person can remove it.
    }
    return { path: normalizedPath(path) };
  }

  /** Copies a vault file next to itself from the file explorer (#1117). Answers the path of the copy. */
  duplicate(path: string): { path: string } {
    return { path: duplicateVaultFile(requireVault(this.options.vaultPath), path) };
  }

  /** The favorite files and folders, which the file explorer shows first. */
  favorites(): Favorite[] {
    return readFavorites(requireVault(this.options.vaultPath));
  }

  /** Adds a vault path to the favorites, or removes it. The idle sweep commits the change. */
  setFavorite(path: string, favorite: boolean): Favorite[] {
    return setFavorite(requireVault(this.options.vaultPath), path, favorite);
  }

  /**
   * Keeps a file that the person attached, and answers the note for the agent. A chat in a clone
   * gets it in the clone, with a path from the clone folder, so it sees no vault path (#706). A
   * chat in a project folder gets it in its project's received folder, which its wall opens
   * read-only (#768). The agent copies a file worth keeping into the project folder.
   */
  receive(name: string, bytes: Uint8Array, sessionId: string | null = null): { path: string; note: string } {
    const chat = sessionId === null ? null : this.options.chatOf(sessionId);
    // Eva may have given the clone of a closed chat to another chat (issue 521), so a late file must not land there.
    if (chat?.closed === true)
      throw new EvaError("session_closed", "This chat is closed, because Eva reused its clone. Start a new chat.");
    this.checkReceive(sessionId);
    const kind = chat === null ? "assistant" : chatKind(chat);
    const path =
      kind === "project" && chat !== null
        ? saveInClone(chat.startFolder, name, bytes)
        : saveReceivedFile(
            requireVault(this.options.vaultPath),
            name,
            bytes,
            kind === "specialist" ? (chat?.projectId ?? null) : null,
          );
    if (kind === "specialist")
      return { path, note: receivedFileNote(join(requireVault(this.options.vaultPath), path), true) };
    return { path, note: receivedFileNote(path) };
  }

  /**
   * Throws when the chat runs in a project folder whose project is gone, so a front end can refuse
   * a file before it downloads it (#768).
   */
  checkReceive(sessionId: string | null): void {
    const chat = sessionId === null ? null : this.options.chatOf(sessionId);
    if (chat === null || chatKind(chat) !== "specialist") return;
    if (!this.options.projects().some((project) => project.id === chat.projectId))
      throw new EvaError("project_not_found", "The project of this chat is gone, so it takes no file.");
  }

  /**
   * Encrypts a vault file from the file explorer: it gets the `.eva-secret` end, and Eva encrypts and
   * saves it at once (#1108). Answers its new path.
   */
  async encrypt(path: string): Promise<{ path: string }> {
    const vaultPath = requireVault(this.options.vaultPath);
    const move = encryptMoveOf(vaultPath, path);
    await this.options.encryption.encryptByRename(move.from, move.to);
    // With sync off, no sync step follows to check the history of the old name (#1110).
    this.options.checkPlainHistory();
    try {
      moveFavorites(vaultPath, normalizedPath(path), move.to);
    } catch {
      // The file is encrypted. A favorite that could not follow it shows as missing, and the person can star it again.
    }
    return { path: move.to };
  }

  /**
   * Makes an empty secret file in a vault folder from the file explorer, encrypted from its first
   * write, and saves it at once (#1481). Answers its path, with the `.eva-secret` end.
   */
  async createSecret(folder: string, name: string): Promise<{ path: string }> {
    const path = newSecretPlace(requireVault(this.options.vaultPath), folder, name);
    await this.options.encryption.createEncrypted(path);
    return { path };
  }

  /**
   * Decrypts a `.eva-secret` file from the file explorer, for an unlocked device: the plain file
   * takes the name without the end, and Eva saves (#1109). Answers its new path.
   */
  async decrypt(deviceToken: string | null, secret: string | null, path: string): Promise<{ path: string }> {
    const vaultPath = requireVault(this.options.vaultPath);
    const move = decryptMoveOf(vaultPath, path);
    await this.options.encryption.decryptByRename(deviceToken, secret, move.from, move.to);
    try {
      moveFavorites(vaultPath, normalizedPath(path), move.to);
    } catch {
      // The file is decrypted. A favorite that could not follow it shows as missing, and the person can star it again.
    }
    return { path: move.to };
  }

  /**
   * Whether the remote history holds a plain version of a file, for the Encrypt question (#1110).
   * Null when Eva cannot say, such as for a file that Encrypt refuses.
   */
  async plainHistoryOf(path: string): Promise<{ plain: boolean | null }> {
    let from: string;
    try {
      from = encryptMoveOf(requireVault(this.options.vaultPath), path).from;
    } catch {
      return { plain: null };
    }
    const found = await this.options.plainOnRemote([from]);
    return { plain: found === null ? null : found.length > 0 };
  }
}
