import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  download,
  downloadAddress,
  openEncryptedFile,
  speechPart,
  thumbnailAddress,
} from "../../../../../../src/frontends/web/client/api/byte-requests.ts";
import { ApiError } from "../../../../../../src/frontends/web/client/api/request.ts";

const realFetch = globalThis.fetch;
let calls: { path: string; init: RequestInit }[] = [];

/** Puts a fetch in place that records each call and gives `answer`. */
function fakeFetch(answer: () => Response): void {
  const fetcher = (path: string, init: RequestInit): Promise<Response> => {
    calls.push({ path, init });
    return Promise.resolve(answer());
  };
  Object.defineProperty(globalThis, "fetch", { value: fetcher, configurable: true, writable: true });
}

const failure = (status: number, code: string): Response =>
  new Response(JSON.stringify({ error: "It failed.", code }), { status });

beforeEach(() => {
  calls = [];
});
afterEach(() => {
  Object.defineProperty(globalThis, "fetch", { value: realFetch, configurable: true, writable: true });
});

test("the addresses of a file escape its path", () => {
  expect(downloadAddress("Notes/a & b.png")).toBe("/api/files/download?path=Notes%2Fa%20%26%20b.png");
  expect(thumbnailAddress("Notes/a & b.png")).toBe("/api/files/thumbnail?path=Notes%2Fa%20%26%20b.png");
});

describe("download", () => {
  test("gives the bytes, the name of the core and the part that arrived", async () => {
    fakeFetch(
      () =>
        new Response("12345", {
          headers: {
            "content-length": "5",
            "content-type": "application/zip",
            "content-disposition": "attachment; filename*=UTF-8''My%20notes.zip",
          },
        }),
    );
    const shares: number[] = [];
    const { name, blob } = await download("Notes", (share) => shares.push(share));
    expect(name).toBe("My notes.zip");
    expect(await blob.text()).toBe("12345");
    expect(blob.type).toBe("application/zip");
    expect(shares.at(-1)).toBe(1);
    expect(calls[0]?.path).toBe("/api/files/download?path=Notes");
    expect("signal" in (calls[0]?.init ?? {})).toBe(false);
  });

  test("with no name from the core, the file keeps its own, and an unknown size gives no part", async () => {
    fakeFetch(() => new Response("abc"));
    const shares: number[] = [];
    const { signal } = new AbortController();
    const { name } = await download("Notes/a.txt", (share) => shares.push(share), signal);
    expect(name).toBe("a.txt");
    expect(shares).toEqual([]);
    expect(calls[0]?.init.signal).toBe(signal);
  });

  test("a failure throws the error of Eva's answer", async () => {
    fakeFetch(() => failure(404, "file_not_found"));
    const error: unknown = await download("gone.txt", () => undefined).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("file_not_found");
  });
});

describe("openEncryptedFile", () => {
  test("a text opens with its version, and any other file gives its bytes and its name", async () => {
    fakeFetch(() => Response.json({ text: "secret", version: "v1" }));
    expect(await openEncryptedFile("Keys/a.txt")).toEqual({ kind: "text", text: "secret", version: "v1" });
    fakeFetch(() => new Response("bytes", { headers: { "content-type": "image/png" } }));
    const opened = await openEncryptedFile("Keys/a.png");
    expect(opened).toMatchObject({ kind: "binary", name: "a.png" });
    expect(calls.map((call) => call.path)).toEqual([
      "/api/files/encrypted?path=Keys%2Fa.txt",
      "/api/files/encrypted?path=Keys%2Fa.png",
    ]);
  });

  test("a locked vault throws the error of Eva's answer", async () => {
    fakeFetch(() => failure(403, "vault_locked"));
    const error: unknown = await openEncryptedFile("Keys/a.txt").catch((caught: unknown) => caught);
    expect((error as ApiError).status).toBe(403);
  });
});

describe("speechPart", () => {
  test("sends the text with its voice, and gives the audio", async () => {
    fakeFetch(() => new Response("wav"));
    const { signal } = new AbortController();
    const audio = await speechPart("Hello", { language: "en" }, signal);
    expect(await audio?.text()).toBe("wav");
    expect(calls[0]?.path).toBe("/api/speech");
    expect(calls[0]?.init.body).toBe('{"text":"Hello","language":"en"}');
    expect(calls[0]?.init.signal).toBe(signal);
  });

  test("is null for a part that is too long and for no voice, and throws any other failure", async () => {
    fakeFetch(() => failure(413, "invalid_request"));
    expect(await speechPart("a", {})).toBeNull();
    fakeFetch(() => failure(503, "voice_unavailable"));
    expect(await speechPart("a", {})).toBeNull();
    fakeFetch(() => failure(500, "internal"));
    const error: unknown = await speechPart("a", {}).catch((caught: unknown) => caught);
    expect((error as ApiError).status).toBe(500);
  });
});
