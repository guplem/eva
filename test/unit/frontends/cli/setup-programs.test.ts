import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultConfig, engineFolders, homePaths } from "../../../../src/core/settings/home.ts";
import { installEngines } from "../../../../src/frontends/cli/setup-programs.ts";
import { ghInstallRunner, serveGhRelease } from "../../../support/fake-gh-release.ts";
import { setupOptions } from "./setup-support.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-setup-programs-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

test("a failed install says why and what goes on, and each program gets its turn", async () => {
  const lines: string[] = [];
  const nothing = { exitCode: 1, stdout: "", stderr: "" };
  const options = setupOptions(home, lines, { runner: { run: () => Promise.resolve(nothing) } });
  await installEngines(options, defaultConfig, engineFolders(homePaths(home)));
  const text = lines.join("\n");
  const starts = ["Installing Claude Code.", "Installing pi.", "Installing uv,", "Installing gh,"];
  const places = starts.map((start) => text.indexOf(start));
  expect(places.every((place) => place >= 0)).toBe(true);
  expect(places).toEqual([...places].sort((first, second) => first - second));
  expect(text.split("Setup goes on without it.")).toHaveLength(5);
});

test("a gh too old for Eva's login gets a new one, and a new one stays", async () => {
  const lines: string[] = [];
  const release = serveGhRelease();
  const runner = ghInstallRunner(setupOptions(home, []).runner, { version: "2.4.0" });
  const options = setupOptions(home, lines, { runner, ghReleaseUrl: release.url });
  try {
    await installEngines(options, defaultConfig, engineFolders(homePaths(home)));
    expect(lines.join("\n")).toContain("Installing a new gh: gh 2.4.0 is too old for Eva's GitHub login.");
    expect(lines.at(-1)).toContain("Installed gh: ");
    expect(runner.installs).toBe(1);
    await installEngines(options, defaultConfig, engineFolders(homePaths(home)));
    expect(lines.at(-1)).toContain("gh is installed.");
    expect(runner.installs).toBe(1);
  } finally {
    await release.stop();
  }
});
