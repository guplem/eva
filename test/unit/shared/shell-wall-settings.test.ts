import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  chatCacheFolder,
  prepareToolCaches,
  shellWallSettings,
  toolCacheVariables,
} from "../../../src/shared/shell-wall-settings.ts";
import { isInside } from "../../../src/shared/path-area.ts";

const wall = {
  area: "/srv/vault/Projects/2025-03-02-1015-example-app/repos/clone-0",
  closed: ["/srv/vault", "/srv/vault/Projects/2025-03-02-1015-example-app/repos"],
  readable: ["/srv/eva/engines/gh"],
  readOnly: ["/srv/vault/Projects/2025-03-02-1015-example-app"],
  socketFilter: true,
};

const cacheRoot = "/srv/eva/state/tool-caches";
const otherWall = { ...wall, area: "/srv/vault/Projects/2025-03-02-1015-example-app/repos/clone-1", cacheRoot };

let folder: string | null = null;
afterEach(() => {
  if (folder !== null) rmSync(folder, { recursive: true, force: true });
  folder = null;
});

describe("the shell wall settings that each engine's sandbox uses (#759)", () => {
  test("hold only the network and the folders, with no option of one engine", () => {
    const settings = shellWallSettings(wall, { runtimeFolder: null, platform: "linux" });
    expect(Object.keys(settings)).toEqual(["network", "filesystem"]);
    expect(settings.filesystem).toEqual({
      denyRead: wall.closed,
      allowRead: [wall.area, ...wall.readOnly, ...wall.readable],
      // No package cache of the home folder: a process outside the sandbox reads it (#1149).
      allowWrite: [wall.area, tmpdir()],
    });
    expect(settings.network.allowedDomains).toContain("github.com");
    expect(settings.network.deniedDomains).toContain("*.ts.net");
  });
});

describe("the package caches of a chat's shell (#1149)", () => {
  test("live in a folder of the chat's own area, which only its sandbox writes", () => {
    const own = chatCacheFolder({ ...wall, cacheRoot });
    const other = chatCacheFolder(otherWall);
    expect(own).not.toBeNull();
    expect(own).not.toBe(other);
    expect(isInside(cacheRoot, own ?? "")).toBe(true);
    const settings = shellWallSettings({ ...wall, cacheRoot }, { runtimeFolder: null, platform: "linux" });
    expect(settings.filesystem.allowWrite).toEqual([wall.area, tmpdir(), own ?? ""]);
    expect(settings.filesystem.allowRead).toContain(own ?? "");
    // The script of the variables is readable, never writable: it sits beside the folder, not in it.
    expect(settings.filesystem.allowRead).toContain(`${own ?? ""}.sh`);
    expect(settings.filesystem.allowWrite.some((place) => isInside(place, `${own ?? ""}.sh`))).toBe(false);
    // Another chat's sandbox may not write this chat's caches, nor the temporary folder hold them.
    const others = shellWallSettings(otherWall, { runtimeFolder: null, platform: "linux" }).filesystem.allowWrite;
    expect(others.some((place) => isInside(place, own ?? ""))).toBe(false);
    expect(isInside(tmpdir(), own ?? "")).toBe(false);
  });

  test("point npm and the other tools into that folder", () => {
    const own = join(cacheRoot, "abc");
    const variables = toolCacheVariables(own);
    expect(variables["npm_config_cache"]).toBe(join(own, "npm"));
    expect(variables["UV_CACHE_DIR"]).toBe(join(own, "uv"));
    expect(variables["PIP_CACHE_DIR"]).toBe(join(own, "pip"));
    expect(variables["BUN_INSTALL_CACHE_DIR"]).toBe(join(own, "bun"));
  });

  test("a wall with no cache root has no cache folder", () => {
    expect(chatCacheFolder(wall)).toBeNull();
    expect(prepareToolCaches(wall)).toBeNull();
  });

  test("Eva makes the folder and a script of the variables beside it, which the sandbox cannot write", () => {
    folder = mkdtempSync(join(tmpdir(), "eva-tool-caches-test-"));
    const root = join(folder, "tool-caches");
    const prepared = prepareToolCaches({ ...wall, cacheRoot: root });
    const own = chatCacheFolder({ ...wall, cacheRoot: root }) ?? "";
    expect(prepared?.variables).toEqual(toolCacheVariables(own));
    expect(existsSync(own)).toBe(true);
    expect(prepared?.script).toBe(`${own}.sh`);
    const script = readFileSync(prepared?.script ?? "", "utf-8");
    expect(script).toContain(`export npm_config_cache='${join(own, "npm")}'\n`);
  });
});
