/** File helpers for state files: atomic writes and reads that never crash (lesson 54). */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Writes a file through a temporary file and a rename, so a reader never sees half a file. */
export function writeFileAtomic(path: string, content: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${String(process.pid)}.${String(Date.now())}.tmp`;
  try {
    // "wx" never follows a link that waits at the temporary name. The rename replaces a link at `path`, and never follows it.
    writeFileSync(temporaryPath, content, { encoding: "utf-8", mode: 0o600, flag: "wx" });
    renameSync(temporaryPath, path);
  } catch (error) {
    // The temporary file can hold a secret, such as a login, so it must not stay behind, also when a full disk
    // cut it. A file that was there before is not this write's to delete.
    if (!isOpenOfExisting(error)) rmSync(temporaryPath, { force: true });
    throw error;
  }
}

/** The "wx" open found a file. A rename can also fail with EEXIST, but then the temporary file is this write's own. */
function isOpenOfExisting(error: unknown): boolean {
  const { code, syscall } = error as NodeJS.ErrnoException;
  return code === "EEXIST" && syscall === "open";
}

export type TolerantJsonResult = { ok: true; value: unknown } | { ok: false; reason: "missing" | "invalid" };

/** Reads and parses a JSON file. A missing or broken file is a result, never an exception. */
export function readJsonTolerant(path: string): TolerantJsonResult {
  if (!existsSync(path)) return { ok: false, reason: "missing" };
  try {
    return { ok: true, value: JSON.parse(readFileSync(path, "utf-8")) as unknown };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

/** Reads a text file. A missing or unreadable file is null, never an exception. */
export function readTextTolerant(path: string): string | null {
  try {
    return readFileSync(path, "utf-8");
  } catch {
    return null;
  }
}
