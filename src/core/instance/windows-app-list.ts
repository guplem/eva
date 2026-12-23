/**
 * Eva in the Installed apps of the Windows settings (#1492). Every Eva on a computer shares one
 * program, so they all write the same one entry. Eva writes it herself, not the install script: an
 * installed Eva updates herself and never runs that script again, and the entry must show her version.
 */
import { realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import uninstallScript from "../../../install/uninstall.ps1" with { type: "text" };
import { baseEnvironmentAllowlist, buildChildEnvironment, type EnvironmentMap } from "../../shared/environment.ts";
import { readTextTolerant, writeFileAtomic } from "../../shared/files.ts";
import { failureReason, type ProcessRunner } from "../../shared/process-runner.ts";
import { evaVersion } from "../../shared/version.ts";

/** `install/uninstall.ps1` removes this key and this file at its end. A normal user may write the key. */
const appKey = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Eva";
export const uninstallScriptName = "uninstall.ps1";
const registryTimeoutMs = 30_000;

/** The facts of this process that the entry needs. */
export interface InstalledAppHost {
  readonly platform: NodeJS.Platform;
  /** True for the single executable, false for a source checkout. */
  readonly standalone: boolean;
  readonly execPath: string;
  readonly environment: EnvironmentMap;
  readonly runner: ProcessRunner;
}

/** The path as Windows compares it, with no short names such as `EXAMPL~1`. Null when nothing is there. */
function comparable(path: string): string | null {
  try {
    return realpathSync.native(path).toLowerCase();
  } catch {
    return null;
  }
}

/** The program that `install/install.ps1` puts in place, or null when this process is another one. */
function installedProgram(host: InstalledAppHost): string | null {
  const localAppData = host.environment["LOCALAPPDATA"];
  if (host.platform !== "win32" || !host.standalone || localAppData === undefined) return null;
  const program = join(localAppData, "Programs", "Eva", "eva.exe");
  const place = comparable(program);
  return place !== null && place === comparable(host.execPath) ? program : null;
}

/** The values of the entry. Windows shows an entry only when it has a name, so the name comes last. */
function entryValues(program: string, script: string, systemRoot: string): (readonly [string, string | number])[] {
  const powershell = `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
  return [
    ["UninstallString", `"${powershell}" -NoProfile -ExecutionPolicy Bypass -File "${script}"`],
    ["DisplayIcon", program],
    ["DisplayVersion", evaVersion],
    ["Publisher", "guplem"],
    ["InstallLocation", dirname(program)],
    // In kilobytes.
    ["EstimatedSize", Math.ceil(statSync(program).size / 1024)],
    ["NoModify", 1],
    ["NoRepair", 1],
    ["DisplayName", "Eva"],
  ];
}

/**
 * Puts Eva in the Installed apps, with her uninstall script beside the program. Does nothing for any
 * Eva but an installed release. Returns why it failed, or null. It never throws: Eva starts anyway.
 */
export async function listInstalledApp(host: InstalledAppHost): Promise<string | null> {
  try {
    const program = installedProgram(host);
    if (program === null) return null;
    const folder = dirname(program);
    const script = join(folder, uninstallScriptName);
    if (readTextTolerant(script) !== uninstallScript) writeFileAtomic(script, uninstallScript);
    const environment = buildChildEnvironment(host.environment, baseEnvironmentAllowlist);
    const systemRoot = environment["SystemRoot"] ?? environment["SYSTEMROOT"] ?? "C:\\Windows";
    for (const [name, value] of entryValues(program, script, systemRoot)) {
      const type = typeof value === "number" ? "REG_DWORD" : "REG_SZ";
      const command = ["reg", "add", appKey, "/v", name, "/t", type, "/d", String(value), "/f"];
      const result = await host.runner.run(command, { cwd: folder, environment, timeoutMs: registryTimeoutMs });
      if (result.exitCode !== 0) return failureReason(result, "reg");
    }
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
