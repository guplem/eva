import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultConfig, homePaths, instanceHome, saveConfig } from "../../../../src/core/settings/home.ts";
import { otherInstancePorts, readPort } from "../../../../src/frontends/cli/setup-port.ts";
import { answersOf } from "./setup-support.ts";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-setup-port-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("readPort", () => {
  test("Enter keeps the current port, and a number picks another one", async () => {
    const questions: string[] = [];
    expect(await readPort(answersOf([""], questions), 7420)).toBe(7420);
    expect(questions).toEqual(["Local port [7420]: "]);
    expect(await readPort(answersOf(["8000"]), 7420)).toBe(8000);
  });

  test("a port that is no port stops the setup", async () => {
    for (const answer of ["80", "65536", "1.5", "web"]) {
      const error: unknown = await readPort(answersOf([answer]), 7420).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: "config_invalid" });
    }
  });
});

test("otherInstancePorts gives the ports of the other Evas, and passes over a broken config", () => {
  for (const [name, port] of [
    ["main", 7420],
    ["work", 7421],
  ] as const)
    saveConfig(homePaths(instanceHome(folder, name)), { ...defaultConfig, port });
  const broken = homePaths(instanceHome(folder, "broken"));
  mkdirSync(broken.root, { recursive: true });
  writeFileSync(broken.config, "{ not JSON");
  const ports = otherInstancePorts(homePaths(instanceHome(folder, "main")));
  expect(ports.has(7421)).toBe(true);
  expect(ports.has(7420)).toBe(false);
});
