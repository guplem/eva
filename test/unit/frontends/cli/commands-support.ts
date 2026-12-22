import { afterEach, beforeEach } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHomeFolders, homePaths, instanceHome, type HomePaths } from "../../../../src/core/settings/home.ts";
import { runCli, type CliWiring } from "../../../../src/frontends/cli/commands.ts";
import { type FakeHost } from "../../../support/fake-host.ts";

export const noWiring: CliWiring = {
  serve: () => Promise.reject(new Error("serve is not part of this test")),
  startLongProcess: () => {
    throw new Error("no long process in this test");
  },
  startLineProcess: () => {
    throw new Error("no line process in this test");
  },
  shellSandbox: () => Promise.reject(new Error("no shell sandbox in this test")),
};

export function run(host: FakeHost, ...argv: string[]): Promise<number> {
  return runCli(["--instance", "test", ...argv], inRoot(host), noWiring);
}

/** The host with the test folder as its config folder, where the instances live. */
export function inRoot<Host extends FakeHost>(host: Host): Host {
  return { ...host, environment: { ...host.environment, XDG_CONFIG_HOME: root, APPDATA: root } };
}

export function printed(host: FakeHost): string {
  return host.output.join("");
}

export let root: string;
export let paths: HomePaths;

/** Gives each test an instance home in a temporary folder. */
export function useCommandsHome(): void {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "eva-commands-"));
    paths = homePaths(instanceHome(root, "test"));
    createHomeFolders(paths);
    // Setup writes the config, so a home without one is no Eva.
    writeFileSync(paths.config, "{}\n");
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });
}
