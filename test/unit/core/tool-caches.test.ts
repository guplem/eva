import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { emptyToolCacheTrash, removeToolCache, sweepToolCaches } from "../../../src/core/tool-caches.ts";
import { prepareToolCaches } from "../../../src/shared/shell-wall-settings.ts";

const day = 24 * 60 * 60_000;
const now = new Date("2026-06-01T12:00:00Z");

let folder: string;
let cacheRoot: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-tool-caches-sweep-"));
  cacheRoot = join(folder, "tool-caches");
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

/** Prepares the cache of an area as a turn does, with a last use `daysAgo` days before `now`. */
function usedCache(area: string, daysAgo: number): { readonly cache: string; readonly script: string } {
  const prepared = prepareToolCaches({ area, cacheRoot, closed: [], readable: [], socketFilter: false });
  if (prepared === null) throw new Error("no cache root");
  const cache = prepared.script.slice(0, -".sh".length);
  // A tool writes inside, so the delete must take a folder that is not empty.
  mkdirSync(join(cache, "npm"), { recursive: true });
  writeFileSync(join(cache, "npm", "package.tgz"), "data");
  const at = new Date(now.getTime() - daysAgo * day);
  utimesSync(prepared.script, at, at);
  utimesSync(cache, at, at);
  return { cache, script: prepared.script };
}

describe("sweepToolCaches", () => {
  test("deletes a cache and its script that no turn used for 30 days, and keeps a newer one", () => {
    const old = usedCache("/srv/projects/example-app/repos/clone-0", 31);
    const recent = usedCache("/srv/projects/example-app/repos/clone-1", 29);

    expect(sweepToolCaches(cacheRoot, now, [])).toBe(1);

    expect(existsSync(old.cache)).toBe(false);
    expect(existsSync(old.script)).toBe(false);
    expect(existsSync(recent.cache)).toBe(true);
    expect(existsSync(recent.script)).toBe(true);
  });

  test("keeps the cache of a running chat, however old its script is", () => {
    const area = "/srv/projects/example-app/repos/clone-0";
    const running = usedCache(area, 40);

    expect(sweepToolCaches(cacheRoot, now, [area])).toBe(0);

    expect(existsSync(running.cache)).toBe(true);
    expect(existsSync(running.script)).toBe(true);
  });

  test("a recent script keeps its cache, even when the folder itself is old", () => {
    const used = usedCache("/srv/projects/example-app/repos/clone-0", 40);
    const recent = new Date(now.getTime() - day);
    utimesSync(used.script, recent, recent);

    expect(sweepToolCaches(cacheRoot, now, [])).toBe(0);
    expect(existsSync(used.cache)).toBe(true);
  });

  test("deletes an old cache with no script, and an old script with no cache", () => {
    const lone = usedCache("/srv/projects/example-app/repos/clone-0", 31);
    rmSync(lone.script);
    const orphan = usedCache("/srv/projects/example-app/repos/clone-1", 31);
    rmSync(orphan.cache, { recursive: true });

    expect(sweepToolCaches(cacheRoot, now, [])).toBe(2);
    expect(existsSync(lone.cache)).toBe(false);
    expect(existsSync(orphan.script)).toBe(false);
  });

  test("a missing cache root removes nothing and does not throw", () => {
    expect(sweepToolCaches(join(folder, "missing"), now, [])).toBe(0);
  });

  test("a turn that starts after the sweep gets a new, empty cache, which the trash never takes", async () => {
    const area = "/srv/projects/example-app/repos/clone-0";
    const old = usedCache(area, 31);

    expect(sweepToolCaches(cacheRoot, now, [])).toBe(1);
    prepareToolCaches({ area, cacheRoot, closed: [], readable: [], socketFilter: false });
    await emptyToolCacheTrash(cacheRoot);

    expect(existsSync(old.cache)).toBe(true);
    expect(existsSync(join(old.cache, "npm", "package.tgz"))).toBe(false);
    expect(readdirSync(cacheRoot).sort()).toEqual([".removing", basename(old.cache), basename(old.script)].sort());
    expect(readdirSync(join(cacheRoot, ".removing"))).toEqual([]);
  });

  test("the sweep never takes the trash for a cache", () => {
    mkdirSync(join(cacheRoot, ".removing", "left-by-a-crash"), { recursive: true });
    const old = new Date(now.getTime() - 40 * day);
    utimesSync(join(cacheRoot, ".removing"), old, old);

    expect(sweepToolCaches(cacheRoot, now, [])).toBe(0);
    expect(existsSync(join(cacheRoot, ".removing", "left-by-a-crash"))).toBe(true);
  });
});

describe("emptyToolCacheTrash", () => {
  test("deletes what an earlier run left in the trash, and no cache", async () => {
    const kept = usedCache("/srv/projects/example-app/repos/clone-0", 0);
    mkdirSync(join(cacheRoot, ".removing", "left-by-a-crash", "npm"), { recursive: true });

    await emptyToolCacheTrash(cacheRoot);

    expect(readdirSync(join(cacheRoot, ".removing"))).toEqual([]);
    expect(existsSync(kept.cache)).toBe(true);
  });

  test("a missing cache root does not throw", async () => {
    await emptyToolCacheTrash(join(folder, "missing"));
  });

  test("a cache that goes while an empty runs goes too, with the next empty", async () => {
    const first = usedCache("/srv/projects/example-app/repos/clone-0", 0);
    const second = usedCache("/srv/projects/example-app/repos/clone-1", 0);
    removeToolCache(cacheRoot, "/srv/projects/example-app/repos/clone-0");
    const running = emptyToolCacheTrash(cacheRoot);
    removeToolCache(cacheRoot, "/srv/projects/example-app/repos/clone-1");

    await Promise.all([running, emptyToolCacheTrash(cacheRoot)]);

    expect(existsSync(first.cache)).toBe(false);
    expect(existsSync(second.cache)).toBe(false);
    expect(readdirSync(join(cacheRoot, ".removing"))).toEqual([]);
  });
});

describe("removeToolCache", () => {
  test("deletes the cache and the script of one area, and no other", () => {
    const area = "/srv/projects/example-app/repos/clone-0";
    const gone = usedCache(area, 0);
    const kept = usedCache("/srv/projects/example-app/repos/clone-1", 0);

    removeToolCache(cacheRoot, area);

    expect(existsSync(gone.cache)).toBe(false);
    expect(existsSync(gone.script)).toBe(false);
    expect(existsSync(kept.cache)).toBe(true);
    expect(existsSync(kept.script)).toBe(true);
  });

  test("an area with no cache changes nothing and does not throw", () => {
    removeToolCache(cacheRoot, "/srv/projects/example-app/repos/clone-0");
    expect(existsSync(cacheRoot)).toBe(false);
  });
});
