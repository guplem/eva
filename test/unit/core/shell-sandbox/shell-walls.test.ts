import { describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertCenter } from "../../../../src/core/alerts/alert-center.ts";
import { homePaths } from "../../../../src/core/settings/home.ts";
import { ShellWalls, type ShellWallsOptions } from "../../../../src/core/shell-sandbox/shell-walls.ts";

function make(overrides: Partial<ShellWallsOptions> = {}): { walls: ShellWalls; alerts: AlertCenter } {
  const alerts = new AlertCenter({ now: () => new Date("2026-10-14T10:30:00Z") });
  const walls = new ShellWalls({
    paths: homePaths(join(tmpdir(), "eva-walls")),
    vaultPath: null,
    projectRoots: [],
    platform: "linux",
    hasEngines: true,
    alerts,
    ...overrides,
  });
  return { walls, alerts };
}

describe("ShellWalls", () => {
  test("before the check, the shell goes in the sandbox and the socket filter is off (#759, #760)", () => {
    const { walls } = make();
    expect(walls.roots()).toMatchObject({ shellSandbox: true, socketFilter: false });
    expect(make({ platform: "win32" }).walls.roots().shellSandbox).toBe(false);
  });

  test("the check turns the filter on where it works, and reports each thing that is missing", async () => {
    const { walls, alerts } = make({
      shellWallGap: () => Promise.resolve({ reason: "No bubblewrap.", fixable: true, piOnly: false }),
      bwrapProfileLeft: () => true,
      nestedSandbox: () => Promise.resolve(true),
    });
    walls.check();
    await Bun.sleep(1);
    expect(walls.roots()).toMatchObject({ shellSandbox: false, socketFilter: true });
    expect(
      alerts
        .problemDetails()
        .map((problem) => problem.key)
        .sort(),
    ).toEqual(["bwrap_profile_left", "shell_wall"]);
  });

  test("with no engine, Eva checks nothing", () => {
    let checks = 0;
    const { walls } = make({
      hasEngines: false,
      nestedSandbox: () => {
        checks++;
        return Promise.resolve(true);
      },
    });
    walls.check();
    expect(checks).toBe(0);
  });
});
