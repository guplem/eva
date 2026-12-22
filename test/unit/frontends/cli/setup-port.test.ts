import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultConfig, homePaths, instanceHome, saveConfig } from "../../../../src/core/settings/home.ts";
import { firstFreePort, otherInstancePorts, readPort } from "../../../../src/frontends/cli/setup-port.ts";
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
    expect(await readPort(answersOf(["1024"]), 7420)).toBe(1024);
    expect(await readPort(answersOf(["65535"]), 7420)).toBe(65_535);
  });

  test("a port that is no port stops the setup", async () => {
    for (const answer of ["80", "1023", "65536", "1.5", "web"]) {
      const error: unknown = await readPort(answersOf([answer]), 7420).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: "config_invalid" });
    }
  });
});

describe("firstFreePort", () => {
  test("the probe of a port listens only on this computer, and answers nothing", async () => {
    const serve = spyOn(Bun, "serve");
    try {
      const port = await firstFreePort(20_000);
      const probe = serve.mock.lastCall?.[0] as unknown as { hostname: string; port: number; fetch: () => Response };
      expect(probe).toMatchObject({ hostname: "127.0.0.1", port });
      expect(await probe.fetch().text()).toBe("");
    } finally {
      serve.mockRestore();
    }
  });

  test("with no free port in the next 50, the start stays", async () => {
    const taken = new Set(Array.from({ length: 50 }, (_, index) => 20_000 + index));
    expect(await firstFreePort(20_000, taken)).toBe(20_000);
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
