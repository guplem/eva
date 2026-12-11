/**
 * Pins the sandbox of a Claude Code Project chat and its package cache script, byte for byte,
 * from the core's wall roots to the `settings` and `env` options (#759). The wall settings move
 * between the core, `src/shared/` and the adapter, and none of these moves may change what Claude
 * Code gets.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { engineEnvironment, projectWallRoots } from "../../../../src/core/instance/child-environments.ts";
import { userspaceFolders } from "../../../../src/core/remote-access/tailscale.ts";
import { engineFolders, homePaths, type HomePaths } from "../../../../src/core/settings/home.ts";
import { buildQueryOptions } from "../../../../src/engines/claude-code/claude-code-adapter.ts";
import type { FileWall, TurnRequest } from "../../../../src/shared/engine-port.ts";
import { isInside } from "../../../../src/shared/path-area.ts";
import { defaultOutwardActionLevels } from "../../../../src/shared/outward-actions.ts";

let home: string;
let paths: HomePaths;
let vault: string;
let project: string;
let clone: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-sandbox-contract-"));
  paths = homePaths(join(home, "eva"));
  vault = join(home, "vault");
  project = join(vault, "Projects", "2025-03-02-1015-example-app");
  clone = join(project, "repos", "clone-0");
  mkdirSync(clone, { recursive: true });
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

/** The wall of a clone chat, as `ProjectPreparer` builds it. */
function cloneWall(socketFilter: boolean): FileWall {
  const roots = projectWallRoots(paths, vault, ["/srv/projects"], home);
  return {
    area: clone,
    ...roots,
    socketFilter,
    closed: [...roots.closed, join(project, "repos")],
    readOnly: [project],
  };
}

function sandboxOf(fileWall: FileWall): unknown {
  return (optionsOf(fileWall).settings as { sandbox: unknown }).sandbox;
}

function optionsOf(fileWall: FileWall): Options {
  const environment = engineEnvironment({ paths, processEnvironment: { PATH: "/usr/bin" }, evaCommand: ["eva"] }, {});
  const request: TurnRequest = {
    mode: "project",
    history: { kind: "new", engineSessionId: "session-1" },
    startFolder: clone,
    projectFolder: project,
    prompt: "Hello",
    model: "opus",
    effort: null,
    appendSystemPrompt: null,
    pluginFolders: [],
    mcpServers: {},
    trusted: true,
    harnessMemory: true,
    folderHooks: true,
    fileWall,
    environment,
    requestApproval: () => Promise.resolve("allow"),
    outwardActionLevels: () => defaultOutwardActionLevels,
    askQuestions: () => Promise.resolve("declined"),
    signal: new AbortController().signal,
  };
  return buildQueryOptions(request, "/bin/claude", "auto");
}

/** The package cache folder of an area, written out here as Eva names it (#1149). */
function cacheOf(area: string): string {
  return join(paths.stateFolder, "tool-caches", createHash("sha256").update(area).digest("hex").slice(0, 16));
}

/** The root of the chats' temporary folders, in the test's own folder, or null where no sandbox runs (#1156). */
function temporaryRoot(): string | null {
  const uid = process.getuid?.();
  return uid === undefined || process.platform === "win32" ? null : join(home, `eva-${String(uid)}`);
}

/** The temporary folder of an area, written out here as Eva names it (#1156). */
function temporaryOf(area: string): string | null {
  const root = temporaryRoot();
  return root === null ? null : join(root, createHash("sha256").update(area).digest("hex").slice(0, 8));
}

/** Every list is written out here, so a move of a constant cannot change both sides at once. */
function expectedSandbox(socketFilter: boolean): unknown {
  const folders = engineFolders(paths);
  const noFilter = !socketFilter && process.platform !== "darwin";
  const uid = process.getuid?.();
  const socketFolders = noFilter
    ? [
        ...(uid === undefined ? [] : [`/run/user/${String(uid)}`, `/tmp/tmux-${String(uid)}`]),
        "/run",
        "/var/run",
        "/var/snap/lxd",
        "/tmp/.X11-unix",
        ...[".docker", ".rd", ".colima", ".lima"].map((name) => join(homedir(), name)),
      ]
    : [];
  // On macOS, `repos/` sits inside the read-only project folder, so it closes as a glob (#774).
  const repos = process.platform === "darwin" ? `${join(project, "repos")}/**` : join(project, "repos");
  return {
    enabled: true,
    failIfUnavailable: false,
    allowUnsandboxedCommands: false,
    autoAllowBashIfSandboxed: false,
    network: {
      allowedDomains: [
        "github.com",
        "*.github.com",
        "*.githubusercontent.com",
        "gitlab.com",
        "bitbucket.org",
        "registry.npmjs.org",
        "registry.yarnpkg.com",
        "pypi.org",
        "files.pythonhosted.org",
        "crates.io",
        "*.crates.io",
        "proxy.golang.org",
        "repo.maven.apache.org",
      ],
      deniedDomains: ["localhost", "127.0.0.1", "[::1]", "0.0.0.0", "*.ts.net"],
      allowLocalBinding: true,
      ...(noFilter ? { allowAllUnixSockets: true } : {}),
    },
    filesystem: {
      denyRead: [
        vault,
        "/srv/projects",
        paths.root,
        userspaceFolders(homedir()).state,
        ...(temporaryRoot() === null ? [] : [temporaryRoot() ?? ""]),
        repos,
        ...socketFolders,
      ],
      allowRead: [
        clone,
        project,
        folders.git,
        folders.gh,
        join(paths.root, "bin"),
        join(folders.claude, "shell-snapshots"),
        join(folders.claude, "session-env"),
        join(folders.claude, "skills"),
        join(folders.claude, "plugins"),
        ...(noFilter ? ["/run/systemd/resolve", "/run/resolvconf"] : []),
        cacheOf(clone),
        `${cacheOf(clone)}.sh`,
        ...(temporaryOf(clone) === null ? [] : [temporaryOf(clone) ?? ""]),
      ],
      // The shared temporary folder is no longer writable: only the chat's own (#1156).
      allowWrite: [clone, temporaryOf(clone) ?? tmpdir(), cacheOf(clone)],
    },
  };
}

describe("the sandbox of a Claude Code Project chat stays the same (#759)", () => {
  test("with the socket filter", () => {
    expect(JSON.stringify(sandboxOf(cloneWall(true)))).toBe(JSON.stringify(expectedSandbox(true)));
  });

  test("without the socket filter (#760)", () => {
    expect(JSON.stringify(sandboxOf(cloneWall(false)))).toBe(JSON.stringify(expectedSandbox(false)));
  });

  test("in a chat in the project folder, which reads the files sent to its project", () => {
    const folders = engineFolders(paths);
    const received = join(vault, ".eva", "scratch", "received", "2025-03-02-1015-example-app");
    const roots = projectWallRoots(paths, vault, ["/srv/projects"], home);
    const wall: FileWall = { area: project, ...roots, socketFilter: true, readOnly: [received] };
    const filesystem = (sandboxOf(wall) as { filesystem: unknown }).filesystem;
    expect(JSON.stringify(filesystem)).toBe(
      JSON.stringify({
        denyRead: [
          vault,
          "/srv/projects",
          paths.root,
          userspaceFolders(homedir()).state,
          ...(temporaryRoot() === null ? [] : [temporaryRoot() ?? ""]),
        ],
        allowRead: [
          project,
          received,
          folders.git,
          folders.gh,
          join(paths.root, "bin"),
          join(folders.claude, "shell-snapshots"),
          join(folders.claude, "session-env"),
          join(folders.claude, "skills"),
          join(folders.claude, "plugins"),
          cacheOf(project),
          `${cacheOf(project)}.sh`,
          ...(temporaryOf(project) === null ? [] : [temporaryOf(project) ?? ""]),
        ],
        allowWrite: [project, temporaryOf(project) ?? tmpdir(), cacheOf(project)],
      }),
    );
  });

  test("Claude Code gets the chat's own temporary folder, which no other chat's sandbox opens (#1156)", () => {
    const env = optionsOf(cloneWall(true)).env ?? {};
    const own = temporaryOf(clone);
    expect(env["CLAUDE_CODE_TMPDIR"]).toBe(own ?? undefined);
    if (own === null) return;
    expect(existsSync(own)).toBe(true);
    // Another chat's sandbox neither reads nor writes it.
    const other = join(project, "repos", "clone-1");
    const otherSandbox = sandboxOf({ ...cloneWall(true), area: other }) as {
      filesystem: { denyRead: string[]; allowRead: string[]; allowWrite: string[] };
    };
    expect(otherSandbox.filesystem.denyRead).toContain(temporaryRoot() ?? "");
    expect(otherSandbox.filesystem.allowWrite).toContain(temporaryOf(other) ?? "");
    const opened = [...otherSandbox.filesystem.allowRead, ...otherSandbox.filesystem.allowWrite];
    expect(opened.some((place) => isInside(place, own))).toBe(false);
  });

  test("the package caches move to the chat's own folder, and only its shell commands get them (#1149)", () => {
    const env = optionsOf(cloneWall(true)).env ?? {};
    const folder = cacheOf(clone);
    // The engine and its MCP servers run outside the sandbox: no cache variable reaches them.
    expect(Object.keys(env).filter((name) => /CACHE|npm_config|GOMOD/i.test(name))).toEqual([]);
    expect(env["CLAUDE_ENV_FILE"]).toBe(`${folder}.sh`);
    expect(readFileSync(`${folder}.sh`, "utf-8")).toBe(
      [
        ["npm_config_cache", join(folder, "npm")],
        ["PIP_CACHE_DIR", join(folder, "pip")],
        ["UV_CACHE_DIR", join(folder, "uv")],
        ["YARN_CACHE_FOLDER", join(folder, "yarn")],
        ["npm_config_store_dir", join(folder, "pnpm")],
        ["BUN_INSTALL_CACHE_DIR", join(folder, "bun")],
        ["GOCACHE", join(folder, "go-build")],
        ["GOMODCACHE", join(folder, "go-mod")],
      ]
        .map(([name, value]) => `export ${name ?? ""}='${value ?? ""}'\n`)
        .join(""),
    );
  });
});
