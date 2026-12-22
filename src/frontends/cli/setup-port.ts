/** The local port that `eva setup` gives this Eva. */
import { dirname } from "node:path";
import {
  homePaths,
  instanceHome,
  instanceNameOf,
  listInstances,
  loadConfig,
  type HomePaths,
} from "../../core/settings/home.ts";
import { EvaError } from "../../shared/errors.ts";
import type { SetupQuestion } from "./setup-questions.ts";

export async function readPort(
  ask: (key: SetupQuestion, question: string) => Promise<string>,
  current: number,
): Promise<number> {
  const port = await ask("port", `Local port [${String(current)}]: `);
  if (port === "") return current;
  const value = Number(port);
  if (Number.isInteger(value) && value >= 1024 && value <= 65535) return value;
  throw new EvaError("config_invalid", "The port must be a whole number from 1024 to 65535.");
}

/**
 * The first port from `start` up that nothing listens on and that is not `taken`, so each
 * instance on one machine gets its own port. A running instance's own port counts as taken
 * too, so the caller skips this check for the home whose Eva runs now.
 */
export async function firstFreePort(start: number, taken: ReadonlySet<number> = new Set()): Promise<number> {
  for (let port = start; port < Math.min(start + 50, 65_536); port += 1) {
    if (!taken.has(port) && (await isPortFree(port))) return port;
  }
  return start;
}

/** The ports of the other Evas on this computer. A stopped Eva listens on no port, but she takes hers at her start. */
export function otherInstancePorts(paths: HomePaths): Set<number> {
  const folder = dirname(paths.root);
  const ports = new Set<number>();
  for (const name of listInstances(folder)) {
    if (name === instanceNameOf(paths)) continue;
    try {
      ports.add(loadConfig(homePaths(instanceHome(folder, name))).port);
    } catch {
      // A broken config of another Eva is hers to fix; this setup goes on.
    }
  }
  return ports;
}

async function isPortFree(port: number): Promise<boolean> {
  try {
    const probe = Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response() });
    await probe.stop(true);
    return true;
  } catch {
    return false;
  }
}
