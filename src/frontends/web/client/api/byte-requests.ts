/**
 * The calls of the page whose answer is a file or audio, not JSON: a vault file, an unlocked file
 * and a part of read aloud.
 */
import { failureOf } from "./request.ts";
import { unlockHeaders } from "../vault/vault-unlock.ts";

/** The address of the route that sends the bytes of a vault file. An `<img>` reads it with the cookie of the page. */
export function downloadAddress(path: string): string {
  return `/api/files/download?path=${encodeURIComponent(path)}`;
}

/** The address of a small copy of a vault image, for a preview that shows it small (#1345). */
export function thumbnailAddress(path: string): string {
  return `/api/files/thumbnail?path=${encodeURIComponent(path)}`;
}

/**
 * A vault file, or a folder as a zip, with the name that the core gives it. The page reads it
 * before the save, so a failure shows on the page instead of as a broken file. `onShare` gets
 * the part that arrived, from 0 to 1. A `signal` stops the read when the person leaves the file.
 */
export async function download(
  path: string,
  onShare: (share: number) => void,
  signal?: AbortSignal,
): Promise<{ name: string; blob: Blob }> {
  const response = await fetch(downloadAddress(path), {
    credentials: "same-origin",
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) throw await failureOf(response);
  const total = Number(response.headers.get("content-length") ?? "0");
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  const reader = response.body?.getReader();
  for (let chunk = await reader?.read(); chunk !== undefined && !chunk.done; chunk = await reader?.read()) {
    chunks.push(chunk.value);
    received += chunk.value.byteLength;
    if (total > 0) onShare(received / total);
  }
  const named = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get("content-disposition") ?? "")?.[1];
  const name = named === undefined ? (path.split("/").pop() ?? "download") : decodeURIComponent(named);
  return { name, blob: new Blob(chunks, { type: response.headers.get("content-type") ?? "" }) };
}

/** An encrypted file that this tab unlocked: a text opens in the page, any other file downloads (#707). */
export type OpenedEncryptedFile =
  | { readonly kind: "text"; readonly text: string; readonly version: string }
  | { readonly kind: "binary"; readonly name: string; readonly blob: Blob };

export async function openEncryptedFile(path: string): Promise<OpenedEncryptedFile> {
  const response = await fetch(`/api/files/encrypted?path=${encodeURIComponent(path)}`, {
    credentials: "same-origin",
    headers: unlockHeaders(),
  });
  if (!response.ok) throw await failureOf(response);
  if ((response.headers.get("content-type") ?? "").startsWith("application/json")) {
    const { text, version } = (await response.json()) as { text: string; version: string };
    return { kind: "text", text, version };
  }
  return { kind: "binary", name: path.split("/").pop() ?? "file", blob: await response.blob() };
}

/**
 * The WAV audio of one part of read aloud, made on Eva's computer (#1253), or null when it has no voice for the part.
 * No time limit: a part waits for the parts before it. The page aborts a part that it no longer wants.
 */
export async function speechPart(
  text: string,
  choice: { readonly language?: string; readonly voice?: string },
  signal?: AbortSignal,
): Promise<Blob | null> {
  const response = await fetch("/api/speech", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, ...choice }),
    ...(signal === undefined ? {} : { signal }),
  });
  if (response.ok) return response.blob();
  // A part of one long word, such as a link, cannot be cut at a space: the browser's voice reads it.
  if (response.status === 413) return null;
  const failure = await failureOf(response);
  if (failure.code === "voice_unavailable") return null;
  throw failure;
}
