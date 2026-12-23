/**
 * Shows a picture in the description of a pull request (#1497).
 *
 * Usage: bun run pr-picture <pull request> "<caption>" <picture> [--before=<picture>]
 *   Call it once for each picture. The same caption replaces its picture.
 *   A picture is a PNG, JPEG or WebP file. The command makes it a small WebP file.
 *   This repository is public, so show example data only.
 *
 * It needs `git` and `gh`, and the right to push the branch `captures`. It changes nothing in your copy.
 */
import { readFileSync } from "node:fs";
import { systemProcessRunner } from "../src/shared/process-runner.ts";
import { pictureArguments, showPicture, smallPicture } from "./pr-pictures.ts";

async function read(file: string): Promise<Uint8Array> {
  try {
    return await smallPicture(readFileSync(file));
  } catch (problem) {
    const reason = problem instanceof Error ? problem.message : String(problem);
    throw new Error(`Cannot read ${file} as a PNG, JPEG or WebP picture: ${reason}`, { cause: problem });
  }
}

/** The person's own environment: git and gh need their logins. No variable points git at another repository. */
function ownEnvironment(): Record<string, string> {
  const environment: Record<string, string> = { GIT_TERMINAL_PROMPT: "0" };
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|COMMON_DIR|PREFIX)$/.test(name)) {
      environment[name] = value;
    }
  }
  return environment;
}

const asked = pictureArguments(process.argv.slice(2));
if (asked === undefined) {
  process.stderr.write('Usage: bun run pr-picture <pull request> "<caption>" <picture> [--before=<picture>]\n');
  process.exit(2);
}
try {
  const now = await read(asked.now);
  const files = asked.before === undefined ? { now } : { now, before: await read(asked.before) };
  const machine = {
    runner: systemProcessRunner,
    environment: ownEnvironment(),
    checkout: process.cwd(),
    wait: (milliseconds: number) => Bun.sleep(milliseconds),
  };
  await showPicture(machine, asked.pull, asked.caption, files);
  process.stdout.write(`The description of pull request ${String(asked.pull)} shows "${asked.caption}".\n`);
} catch (problem) {
  process.stderr.write(`${problem instanceof Error ? problem.message : String(problem)}\n`);
  process.exit(1);
}
