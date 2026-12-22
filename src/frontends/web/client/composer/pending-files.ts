import type { UploadedFile } from "./attachments.ts";

/** A file to attach: a new file to upload, or the uploaded file of an edited message (#1341). */
export type OfferedFile = File | UploadedFile;

/**
 * The files that wait for a message box, by its draft key, such as the files of a share from the Android share menu
 * (#1300). The box takes them when it can attach files: before the login it does not show yet.
 */
export class PendingFiles {
  private readonly waiting: Map<string, OfferedFile[]>;
  private readonly listeners: Map<string, Set<() => void>>;

  constructor() {
    this.waiting = new Map();
    this.listeners = new Map();
  }

  offer(key: string, files: readonly OfferedFile[]): void {
    if (files.length === 0) return;
    this.waiting.set(key, [...(this.waiting.get(key) ?? []), ...files]);
    for (const listener of this.listeners.get(key) ?? []) listener();
  }

  /** The files that wait for the box with this key. They no longer wait. */
  take(key: string): OfferedFile[] {
    const files = this.waiting.get(key) ?? [];
    this.waiting.delete(key);
    return files;
  }

  /** Tells the box of each new offer. Returns the function that stops it. */
  subscribe(key: string, listener: () => void): () => void {
    const set = this.listeners.get(key) ?? new Set();
    set.add(listener);
    this.listeners.set(key, set);
    return () => set.delete(listener);
  }
}

/** The files of the page that wait for a message box. */
export const pendingFiles = new PendingFiles();
