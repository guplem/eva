import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  chatCacheFolder,
  chatTemporaryFolder,
  chatTemporaryRoot,
  prepareChatTemporaryFolder,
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

describe("the temporary folder of a chat's shell (#1156)", () => {
  const temporaryRoot = "/tmp/eva-1000";
  const closed = [...wall.closed, temporaryRoot];
  const ownWall = { ...wall, closed, temporaryRoot };
  const otherTemporaryWall = { ...ownWall, area: otherWall.area };

  test("is one folder for each area, in a root that the wall closes, short enough for Claude Code's own", () => {
    const own = chatTemporaryFolder(ownWall) ?? "";
    const other = chatTemporaryFolder(otherTemporaryWall) ?? "";
    expect(isInside(temporaryRoot, own) && own !== temporaryRoot).toBe(true);
    expect(own).not.toBe(other);
    // Claude Code falls back to the shared temporary folder when its own folder there is longer.
    expect(Buffer.byteLength(join(own, "claude-1000"))).toBeLessThanOrEqual(44);
    expect(chatTemporaryFolder(wall)).toBeNull();
  });

  test("is the only temporary folder that a command writes, and no other chat reads or writes it", () => {
    const own = chatTemporaryFolder(ownWall) ?? "";
    const settings = shellWallSettings(ownWall, { runtimeFolder: null, platform: "linux" }, own).filesystem;
    expect(settings.allowWrite).toEqual([wall.area, own]);
    expect(settings.allowWrite).not.toContain(tmpdir());
    expect(settings.allowRead).toContain(own);
    expect(settings.denyRead).toContain(temporaryRoot);
    for (const platform of ["linux", "darwin"] as const) {
      const otherFolder = chatTemporaryFolder(otherTemporaryWall);
      const others = shellWallSettings(otherTemporaryWall, { runtimeFolder: null, platform }, otherFolder).filesystem;
      expect(others.denyRead).toContain(temporaryRoot);
      expect([...others.allowRead, ...others.allowWrite].some((place) => isInside(place, own))).toBe(false);
    }
  });

  test("with no folder that Eva checked, opens none in the root, and keeps the shared one writable, as before", () => {
    // A root that Eva refused: its owner could have put a link to the vault there.
    const settings = shellWallSettings(ownWall, { runtimeFolder: null, platform: "linux" }).filesystem;
    expect(settings.allowWrite).toEqual([wall.area, tmpdir()]);
    expect(settings.denyRead).toContain(temporaryRoot);
    expect([...settings.allowRead, ...settings.allowWrite].some((place) => isInside(temporaryRoot, place))).toBe(false);
  });

  test("its root is the user's own folder in /tmp, and none where the sandbox never runs", () => {
    const uid = process.getuid?.();
    if (uid === undefined) {
      expect(chatTemporaryRoot("/tmp")).toBeNull();
      return;
    }
    expect(chatTemporaryRoot("/tmp")).toBe(`/tmp/eva-${String(uid)}`);
  });
});

describe.skipIf(process.platform === "win32")("Eva makes the temporary folder of a chat (#1156)", () => {
  test("in a root that only the user opens", () => {
    folder = mkdtempSync(join(tmpdir(), "eva-chat-temp-test-"));
    const root = join(folder, "eva-root");
    const own = { ...wall, closed: [...wall.closed, root], temporaryRoot: root };
    const made = prepareChatTemporaryFolder(own);
    expect(made.folder).toBe(chatTemporaryFolder(own));
    expect(made.wall).toEqual(own);
    expect(existsSync(made.folder ?? "")).toBe(true);
    expect(lstatSync(root).mode & 0o777).toBe(0o700);
  });

  test("closes a root that others could open", () => {
    folder = mkdtempSync(join(tmpdir(), "eva-chat-temp-test-"));
    const root = join(folder, "eva-root");
    mkdirSync(root, { mode: 0o777 });
    chmodSync(root, 0o777);
    expect(prepareChatTemporaryFolder({ ...wall, temporaryRoot: root }).folder).not.toBeNull();
    expect(lstatSync(root).mode & 0o777).toBe(0o700);
  });

  test("refuses a root that is a link, and keeps its target open: someone else could aim it at /usr", () => {
    folder = mkdtempSync(join(tmpdir(), "eva-chat-temp-test-"));
    const elsewhere = join(folder, "elsewhere");
    mkdirSync(elsewhere);
    const root = join(folder, "eva-root");
    symlinkSync(elsewhere, root);
    const made = prepareChatTemporaryFolder({ ...wall, closed: [...wall.closed, root], temporaryRoot: root });
    expect(made.folder).toBeNull();
    // A root that is not Eva's holds no chat's file. Closed, it would close the link's target.
    expect(made.wall.closed).toEqual(wall.closed);
    expect(made.wall.temporaryRoot).toBeUndefined();
    expect(prepareChatTemporaryFolder(wall)).toEqual({ wall, folder: null });
  });

  test("refuses a chat's folder that is a link, such as one into the vault, and keeps its own root closed", () => {
    folder = mkdtempSync(join(tmpdir(), "eva-chat-temp-test-"));
    const vault = join(folder, "vault");
    mkdirSync(vault);
    const root = join(folder, "eva-root");
    mkdirSync(root, { mode: 0o700 });
    const own = { ...wall, closed: [...wall.closed, root], temporaryRoot: root };
    symlinkSync(vault, chatTemporaryFolder(own) ?? "");
    // The root holds the other chats' folders, so it stays closed.
    expect(prepareChatTemporaryFolder(own)).toEqual({ wall: own, folder: null });
  });
});
