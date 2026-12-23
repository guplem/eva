/**
 * Shows a picture in the description of a pull request (#1497).
 *
 * Usage: bun run pr-picture <PR number> "<caption>" <picture> [--before=<picture>]
 *   Call it once for each picture. The same caption replaces its picture.
 *   A picture is a PNG, JPEG or WebP file. The command makes it a small WebP file.
 *   This repository is public, so show example data only.
 *
 * It needs `git` and `gh`, and the right to push the branch `captures`. It changes nothing in your copy.
 */
import { readFileSync } from "node:fs";
import {
  baseEnvironmentAllowlist,
  buildChildEnvironment,
  proxyEnvironmentAllowlist,
} from "../src/shared/environment.ts";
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

/** The variables that hold a login, an identity or a setting of git and `gh`. None points git at another repository. */
const loginVariables =
  /^(GH_|GITHUB_TOKEN$|SSH_AUTH_SOCK$|SSH_ASKPASS$|GIT_(CONFIG|SSH|SSL|ASKPASS|AUTHOR|COMMITTER)|VSCODE_GIT_|GCM_|GNUPGHOME$|XDG_CACHE_HOME$)/;

function ownEnvironment(): Record<string, string> {
  const logins = Object.keys(process.env).filter((name) => loginVariables.test(name));
  const allowed = [...baseEnvironmentAllowlist, ...proxyEnvironmentAllowlist, ...logins];
  return buildChildEnvironment(process.env, allowed, { GIT_TERMINAL_PROMPT: "0" });
}

const asked = pictureArguments(process.argv.slice(2));
if (asked === undefined) {
  process.stderr.write('Usage: bun run pr-picture <PR number> "<caption>" <picture> [--before=<picture>]\n');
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
