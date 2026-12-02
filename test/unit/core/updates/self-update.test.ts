import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "bun";
import {
  assetNameFor,
  parseChecksums,
  releasePublicKey,
  sha256Hex,
  verifyChecksumsSignature,
} from "../../../../src/core/updates/release-verification.ts";
import {
  executableUpdateChannel,
  publishedReleaseNotes,
  updateExecutable,
} from "../../../../src/core/updates/self-update.ts";
import type { UpdateDownload } from "../../../../src/core/updates/updater.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";

const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ type: "spki", format: "der" }).toString("base64");
const otherKey = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "der" }).toString("base64");

function signText(text: string): string {
  return sign(null, Buffer.from(text, "utf8"), keys.privateKey).toString("base64");
}

describe("release verification", () => {
  test("a signature matches only its key and its exact text", () => {
    const sums = "aa  eva-linux-x64\n";
    const signature = signText(sums);
    expect(verifyChecksumsSignature(sums, signature, publicKey)).toBe(true);
    expect(verifyChecksumsSignature(sums + " ", signature, publicKey)).toBe(false);
    expect(verifyChecksumsSignature(sums, signature, otherKey)).toBe(false);
    expect(verifyChecksumsSignature(sums, "not base64 at all", publicKey)).toBe(false);
    expect(verifyChecksumsSignature(sums, signature, "broken-key")).toBe(false);
  });

  test("Eva carries a real Ed25519 public key", () => {
    expect(Buffer.from(releasePublicKey, "base64")).toHaveLength(44);
  });

  test("checksums are read from sha256sum output, in text or binary mode", () => {
    const hash = "a".repeat(64);
    expect(parseChecksums(`${hash}  eva-linux-x64\r\n${hash} *eva-windows-x64.exe\nnoise\n`)).toEqual(
      new Map([
        ["eva-linux-x64", hash],
        ["eva-windows-x64.exe", hash],
      ]),
    );
  });

  test("each supported machine has an asset, and others have none", () => {
    expect(assetNameFor("win32", "x64")).toBe("eva-windows-x64.exe");
    expect(assetNameFor("linux", "x64")).toBe("eva-linux-x64");
    expect(assetNameFor("linux", "arm64")).toBe("eva-linux-arm64");
    expect(assetNameFor("darwin", "arm64")).toBeNull();
  });
});

describe("updateExecutable", () => {
  let folder: string;
  let server: Server<undefined>;
  /** The files of the newest release, v0.2.0. */
  let files: Record<string, Uint8Array<ArrayBuffer> | string>;
  /** The files of an older release, v0.1.5. */
  let olderFiles: Record<string, Uint8Array<ArrayBuffer> | string>;
  let listStatus: number;
  let brokenDownloads: boolean;
  /** The executable comes gzip-compressed, so the length of the reply is not the length of the file. */
  let compressedExecutable: boolean;
  /** GitHub lists the size of each asset. */
  let listsSizes: boolean;
  /** The executable stops halfway, as a dropped connection does. */
  let brokenExecutable: boolean;
  let probeAnswer: string;
  let executable: string;

  function signedFiles(version: string, build: string): Record<string, Uint8Array<ArrayBuffer> | string> {
    const bytes = new TextEncoder().encode(build);
    const sums = `${sha256Hex(bytes)}  eva-linux-x64\n# version ${version}\n`;
    return { "eva-linux-x64": bytes, SHA256SUMS: sums, "SHA256SUMS.sig": signText(sums) };
  }

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "eva-update-"));
    executable = join(folder, "eva");
    writeFileSync(executable, "old build");
    listStatus = 200;
    brokenDownloads = false;
    compressedExecutable = false;
    listsSizes = true;
    brokenExecutable = false;
    probeAnswer = "0.2.0";
    files = signedFiles("0.2.0", "new build");
    olderFiles = signedFiles("0.1.5", "older build");
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        const path = new URL(request.url).pathname;
        const release = (
          tag: string,
          body: string,
          assets: Record<string, unknown>,
          flags: { draft?: boolean; prerelease?: boolean; published?: string } = {},
        ): unknown => ({
          tag_name: tag,
          body,
          draft: flags.draft ?? false,
          prerelease: flags.prerelease ?? false,
          ...(flags.published === undefined ? {} : { published_at: flags.published }),
          assets: Object.keys(assets).map((name) => ({
            name,
            ...(listsSizes ? { size: sizeOf(assets[name]) } : {}),
            browser_download_url: `http://127.0.0.1:${String(server.port)}/download/${tag}/${name}`,
          })),
        });
        if (path === "/repos/guplem/eva/releases") {
          return Response.json(
            [
              release("v0.3.0", "", files, { draft: true }),
              release("v0.2.1-rc", "", files, { prerelease: true }),
              release("v0.2.0", "## New features\n\n- feat: voice notes\n", files, {
                published: "2026-10-12T09:00:00Z",
              }),
              release("v0.1.5", "## Fixes and other changes\n\n- fix: a crash\n", olderFiles),
              release("v0.1.0", "", {}),
            ],
            { status: listStatus },
          );
        }
        if (brokenDownloads) return new Response("broken", { status: 500 });
        const [, , tag, name = ""] = path.split("/");
        const body = (tag === "v0.1.5" ? olderFiles : files)[name];
        if (brokenExecutable && name === "eva-linux-x64")
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("half"));
                // Later, so that the headers and the first bytes reach Eva first.
                setTimeout(() => {
                  controller.error(new Error("connection lost"));
                }, 50);
              },
            }),
            { headers: { "content-length": "100" } },
          );
        if (compressedExecutable && name === "eva-linux-x64" && body !== undefined)
          return new Response(Bun.gzipSync(body), { headers: { "content-encoding": "gzip" } });
        return body === undefined ? new Response("missing", { status: 404 }) : new Response(body);
      },
    });
  });
  afterEach(() => {
    void server.stop(true);
    rmSync(folder, { recursive: true, force: true });
  });

  function inputs(currentVersion = "0.1.0"): Parameters<typeof updateExecutable>[0] {
    return {
      currentVersion,
      executablePath: executable,
      platform: "linux",
      arch: "x64",
      apiBaseUrl: `http://127.0.0.1:${String(server.port)}`,
      publicKey,
      runner: { run: () => Promise.resolve({ exitCode: 0, stdout: `${probeAnswer}\n`, stderr: "" }) },
      environment: {},
    };
  }

  async function failure(run: Promise<unknown>): Promise<unknown> {
    return run.then(
      () => null,
      (error: unknown) => error,
    );
  }

  test("as an update channel, a check lists the newer published releases with their dates, and installs nothing", async () => {
    const channel = executableUpdateChannel(inputs());
    expect(channel.kind).toBe("executable");
    expect(await channel.check()).toEqual({
      current: "0.1.0",
      latest: "0.2.0",
      available: true,
      releases: [
        { version: "0.2.0", notes: "## New features\n\n- feat: voice notes\n", publishedAt: "2026-10-12T09:00:00Z" },
        { version: "0.1.5", notes: "## Fixes and other changes\n\n- fix: a crash\n", publishedAt: null },
      ],
    });
    expect(await executableUpdateChannel(inputs("0.2.0")).check()).toMatchObject({ available: false, releases: [] });
    expect(readFileSync(executable, "utf8")).toBe("old build");
  });

  test("the changelog reads every published release, newest first, also the installed and older ones", async () => {
    expect(await publishedReleaseNotes({ apiBaseUrl: `http://127.0.0.1:${String(server.port)}` })).toEqual([
      { version: "0.2.0", notes: "## New features\n\n- feat: voice notes\n", publishedAt: "2026-10-12T09:00:00Z" },
      { version: "0.1.5", notes: "## Fixes and other changes\n\n- fix: a crash\n", publishedAt: null },
      { version: "0.1.0", notes: "", publishedAt: null },
    ]);
  });

  test("an update to a chosen version installs that release, not the newest", async () => {
    probeAnswer = "0.1.5";
    expect(await updateExecutable(inputs(), "0.1.5")).toEqual({ status: "updated", from: "0.1.0", to: "0.1.5" });
    expect(readFileSync(executable, "utf8")).toBe("older build");
  });

  test("a chosen version that is unknown, a draft or not newer is refused", async () => {
    for (const version of ["0.9.9", "0.3.0", "0.2.1-rc"])
      expect(String(await failure(updateExecutable(inputs(), version)))).toContain(`No release ${version}`);
    expect(String(await failure(updateExecutable(inputs("0.2.0"), "0.1.5")))).toContain("never installs an older");
    expect(readFileSync(executable, "utf8")).toBe("old build");
  });

  test("as an update channel, apply installs the release, and is a no-op when up to date", async () => {
    expect(await executableUpdateChannel(inputs("0.2.0")).apply()).toEqual({
      current: "0.2.0",
      latest: "0.2.0",
      available: false,
      releases: [],
    });
    expect(await executableUpdateChannel(inputs()).apply()).toEqual({
      current: "0.1.0",
      latest: "0.2.0",
      available: false,
      releases: [],
    });
    expect(readFileSync(executable, "utf8")).toBe("new build");
  });

  test("a newer signed release replaces the executable, and the old one stays beside it", async () => {
    expect(await updateExecutable(inputs())).toEqual({ status: "updated", from: "0.1.0", to: "0.2.0" });
    expect(readFileSync(executable, "utf8")).toBe("new build");
    expect(readFileSync(`${executable}.old`, "utf8")).toBe("old build");
    expect(existsSync(`${executable}.new`)).toBe(false);
  });

  test("an old executable that is still open moves aside under its own name (Windows supervisor)", async () => {
    // A folder stands in for a file that cannot be removed, as Windows keeps a running executable.
    mkdirSync(`${executable}.old`);
    writeFileSync(join(`${executable}.old`, "busy"), "");
    writeFileSync(`${executable}.old-1`, "a leftover that nothing holds any more");
    mkdirSync(`${executable}.old-2`);
    writeFileSync(join(`${executable}.old-2`, "busy"), "a leftover that still runs");
    writeFileSync(`${executable}.old-notes`, "a file of the person's own");
    expect(await updateExecutable(inputs())).toEqual({ status: "updated", from: "0.1.0", to: "0.2.0" });
    expect(readFileSync(executable, "utf8")).toBe("new build");
    expect(existsSync(`${executable}.old-1`)).toBe(false);
    expect(existsSync(`${executable}.old-2`)).toBe(true);
    expect(existsSync(`${executable}.old-notes`)).toBe(true);
    const moved = readdirSync(folder).filter((name) => /^eva\.old-\d{4,}$/.test(name));
    expect(moved).toHaveLength(1);
    expect(readFileSync(join(folder, moved[0] ?? ""), "utf8")).toBe("old build");
  });

  test("the same version is up to date and changes nothing", async () => {
    expect(await updateExecutable(inputs("0.2.0"))).toEqual({ status: "up_to_date", version: "0.2.0" });
    expect(readFileSync(executable, "utf8")).toBe("old build");
  });

  test("a wrong signature or a changed download changes nothing", async () => {
    files["SHA256SUMS.sig"] = signText("something else");
    expect(String(await failure(updateExecutable(inputs())))).toContain("signature");
    const sums = `${"0".repeat(64)}  eva-linux-x64\n# version 0.2.0\n`;
    files = { ...files, SHA256SUMS: sums, "SHA256SUMS.sig": signText(sums) };
    expect(String(await failure(updateExecutable(inputs())))).toContain("does not match its signed checksum");
    expect(readFileSync(executable, "utf8")).toBe("old build");
  });

  test("a new executable that does not start, or names another version, changes nothing (lesson 91)", async () => {
    probeAnswer = "0.1.9";
    expect(String(await failure(updateExecutable(inputs())))).toContain("did not start and say 0.2.0");
    expect(readFileSync(executable, "utf8")).toBe("old build");
    expect(existsSync(`${executable}.new`)).toBe(false);
    const crashing = { ...inputs(), runner: { run: () => Promise.reject(new Error("bad format")) } };
    expect(String(await failure(updateExecutable(crashing)))).toContain("did not start");
  });

  test("an old signed build under a new tag is refused (no rollback)", async () => {
    const fresh = new TextEncoder().encode("new build");
    for (const versionLine of ["# version 0.1.0\n", ""]) {
      const sums = `${sha256Hex(fresh)}  eva-linux-x64\n${versionLine}`;
      files = { ...files, SHA256SUMS: sums, "SHA256SUMS.sig": signText(sums) };
      expect(String(await failure(updateExecutable(inputs())))).toContain("not a newer version");
    }
    expect(readFileSync(executable, "utf8")).toBe("old build");
  });

  test("a missing asset, a GitHub error, an unreachable server and an unknown machine are clear errors", async () => {
    Reflect.deleteProperty(files, "eva-linux-x64");
    expect(String(await failure(updateExecutable(inputs())))).toContain("has no eva-linux-x64");
    listStatus = 404;
    expect(String(await failure(updateExecutable(inputs())))).toContain("GitHub answered 404");
    expect(String(await failure(updateExecutable({ ...inputs(), apiBaseUrl: "http://127.0.0.1:1" })))).toContain(
      "could not be reached",
    );
    const unknown = await failure(updateExecutable({ ...inputs(), platform: "darwin" }));
    expect(isEvaError(unknown, "update_failed")).toBe(true);
  });

  test("a download that the server refuses is a clear error", async () => {
    brokenDownloads = true;
    expect(String(await failure(updateExecutable(inputs())))).toContain("SHA256SUMS could not be downloaded (500)");
  });

  test("the download of the new executable reports its share, from the length of the reply", async () => {
    listsSizes = false;
    const reports: UpdateDownload[] = [];
    await updateExecutable(inputs(), undefined, (download) => reports.push(download));
    expect(reports.at(-1)).toEqual({ receivedBytes: 9, totalBytes: 9 });
  });

  test("a compressed reply takes the size that GitHub lists", async () => {
    compressedExecutable = true;
    const reports: UpdateDownload[] = [];
    await updateExecutable(inputs(), undefined, (download) => reports.push(download));
    expect(reports.at(-1)).toEqual({ receivedBytes: 9, totalBytes: 9 });
  });

  test("a download with no known size reports no total, so the share stays unknown", async () => {
    compressedExecutable = true;
    listsSizes = false;
    const reports: UpdateDownload[] = [];
    expect(await updateExecutable(inputs(), undefined, (download) => reports.push(download))).toEqual({
      status: "updated",
      from: "0.1.0",
      to: "0.2.0",
    });
    expect(reports.at(-1)).toEqual({ receivedBytes: 9, totalBytes: null });
  });

  test("a download that stops halfway is a clear error, and changes nothing", async () => {
    brokenExecutable = true;
    const error = await failure(updateExecutable(inputs(), undefined, () => undefined));
    expect(isEvaError(error, "update_failed")).toBe(true);
    expect(String(error)).toContain("eva-linux-x64 could not be downloaded");
    expect(readFileSync(executable, "utf8")).toBe("old build");
    // Bun reports the error of the broken body when the server ends its stream. In a parallel run that can
    // fall after the last test of the file, and Bun then fails the run. Waiting keeps it inside this test.
    await Bun.sleep(100);
  });

  test("as an update channel, apply passes the share on", async () => {
    const reports: UpdateDownload[] = [];
    await executableUpdateChannel(inputs()).apply("0.2.0", (download) => reports.push(download));
    expect(reports.at(-1)).toEqual({ receivedBytes: 9, totalBytes: 9 });
  });
});

describe("a list of releases that Eva cannot read", () => {
  let server: Server<undefined>;
  let reply: string;

  beforeEach(() => {
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(reply) });
  });
  afterEach(() => {
    void server.stop(true);
  });

  async function notesError(): Promise<unknown> {
    return publishedReleaseNotes({ apiBaseUrl: `http://127.0.0.1:${String(server.port)}` }).then(
      () => null,
      (error: unknown) => error,
    );
  }

  test("a reply that is not JSON, or not a list, is a clear update error", async () => {
    for (const body of ["<html>not json</html>", '{"message":"rate limited"}']) {
      reply = body;
      const error = await notesError();
      expect(isEvaError(error, "update_failed")).toBe(true);
      expect(String(error)).toContain("GitHub sent a list of releases that Eva cannot read.");
    }
  });

  test("an entry that is not a release is skipped", async () => {
    reply = JSON.stringify([null, 42, { name: "no tag" }, { tag_name: "v0.4.0", assets: [] }]);
    expect(await publishedReleaseNotes({ apiBaseUrl: `http://127.0.0.1:${String(server.port)}` })).toEqual([
      { version: "0.4.0", notes: "", publishedAt: null },
    ]);
  });
});

function sizeOf(body: unknown): number {
  return typeof body === "string" ? new TextEncoder().encode(body).length : (body as Uint8Array).length;
}
