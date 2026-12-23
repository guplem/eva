import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../../../../src/frontends/cli/commands.ts";
import { fakeHost } from "../../../support/fake-host.ts";
import { noWiring } from "./commands-support.ts";

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "eva-installed-app-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

test("setup puts Eva in the Installed apps of Windows before its first question", async () => {
  const program = join(root, "Programs", "Eva", "eva.exe");
  mkdirSync(join(root, "Programs", "Eva"), { recursive: true });
  writeFileSync(program, "x");
  const host = {
    ...fakeHost({ platform: "win32", environment: { LOCALAPPDATA: root, APPDATA: root } }),
    standalone: true,
    execPath: program,
    interactive: true,
    withPrompt: () => Promise.reject(new Error("stopped at the name")),
  };

  await runCli(["setup"], host, noWiring).catch(() => undefined);

  expect(host.commands.at(-1)).toContain("DisplayName");
});
