import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  listInstalledApp,
  uninstallScriptName,
  type InstalledAppHost,
} from "../../../../src/core/instance/windows-app-list.ts";
import type { ProcessRunner } from "../../../../src/shared/process-runner.ts";
import { evaVersion } from "../../../../src/shared/version.ts";

const appKey = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Eva";

let root = "";
let folder = "";
let program = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "eva-app-list-"));
  folder = join(root, "Programs", "Eva");
  program = join(folder, "eva.exe");
  mkdirSync(folder, { recursive: true });
  writeFileSync(program, "x".repeat(3000));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A registry that keeps each value in the order of the writes, and refuses the value `refused`. */
function fakeRegistry(refused?: string): ProcessRunner & { readonly values: Map<string, readonly string[]> } {
  const values = new Map<string, readonly string[]>();
  return {
    values,
    run: (command) => {
      const [reg, add, key, , name = "", , type = "", , data = "", force] = command;
      expect([reg, add, key, force]).toEqual(["reg", "add", appKey, "/f"]);
      if (name === refused) return Promise.resolve({ exitCode: 1, stdout: "", stderr: "Access is denied." });
      values.set(name, [type, data]);
      return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
    },
  };
}

function host(runner: ProcessRunner, changes: Partial<InstalledAppHost> = {}): InstalledAppHost {
  return {
    platform: "win32",
    standalone: true,
    execPath: program,
    environment: { LOCALAPPDATA: root, SystemRoot: "C:\\Windows" },
    runner,
    ...changes,
  };
}

describe("listInstalledApp", () => {
  test("writes the entry of the installed release, with the name last", async () => {
    const registry = fakeRegistry();

    expect(await listInstalledApp(host(registry))).toBeNull();

    const script = join(folder, uninstallScriptName);
    expect([...registry.values]).toEqual([
      [
        "UninstallString",
        [
          "REG_SZ",
          `"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "${script}"`,
        ],
      ],
      ["DisplayIcon", ["REG_SZ", program]],
      ["DisplayVersion", ["REG_SZ", evaVersion]],
      ["Publisher", ["REG_SZ", "guplem"]],
      ["InstallLocation", ["REG_SZ", folder]],
      ["EstimatedSize", ["REG_DWORD", "3"]],
      ["NoModify", ["REG_DWORD", "1"]],
      ["NoRepair", ["REG_DWORD", "1"]],
      ["DisplayName", ["REG_SZ", "Eva"]],
    ]);
  });

  test("puts the uninstall script beside the program, and replaces an old one", async () => {
    const script = join(folder, uninstallScriptName);
    writeFileSync(script, "old");

    await listInstalledApp(host(fakeRegistry()));
    await listInstalledApp(host(fakeRegistry()));

    expect(readFileSync(script, "utf-8")).toBe(readFileSync("install/uninstall.ps1", "utf-8"));
    expect(readdirSync(folder).sort()).toEqual(["eva.exe", uninstallScriptName]);
  });

  test("does nothing for the source, another system, or an executable at another place", async () => {
    const elsewhere = join(root, "eva.exe");
    writeFileSync(elsewhere, "x");
    for (const changes of [
      { standalone: false },
      { platform: "linux" },
      { execPath: elsewhere },
      { execPath: join(root, "missing.exe") },
      { environment: {} },
    ] as const) {
      const registry = fakeRegistry();
      expect(await listInstalledApp(host(registry, changes))).toBeNull();
      expect(registry.values.size).toBe(0);
    }
    expect(existsSync(join(folder, uninstallScriptName))).toBe(false);
  });

  test("stops at a refused value and says why, so a half entry has no name and does not show", async () => {
    const registry = fakeRegistry("Publisher");
    expect(await listInstalledApp(host(registry))).toBe("Access is denied.");
    expect(registry.values.has("DisplayName")).toBe(false);
  });

  test("never throws when the script cannot be written or reg cannot start", async () => {
    const broken: ProcessRunner = { run: () => Promise.reject(new Error("no reg")) };
    expect(await listInstalledApp(host(broken))).toBe("no reg");

    rmSync(join(folder, uninstallScriptName));
    mkdirSync(join(folder, uninstallScriptName, "in-the-way"), { recursive: true });
    const registry = fakeRegistry();
    expect(await listInstalledApp(host(registry))).toBeString();
    expect(registry.values.size).toBe(0);
  });
});

describe("the uninstall script", () => {
  const script = readFileSync("install/uninstall.ps1", "utf-8");

  test("is plain ASCII: Windows PowerShell 5.1 reads a file with no byte order mark in the old encoding", () => {
    expect(/^[\t\r\n -~]*$/.test(script)).toBe(true);
  });

  test("never calls exit, which closes the person's window under `irm | iex`", () => {
    const code = script.split("\n").filter((line) => !line.trimStart().startsWith("#"));
    expect(code.filter((line) => /(^|[\s;{(])exit\b/i.test(line))).toEqual([]);
  });
});
