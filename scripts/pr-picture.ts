/**
 * Shows a picture in the description of a pull request (#1497).
 *
 * Usage: bun run pr-picture <pull request> "<caption>" <picture> [--before=<picture>]
 *   Call it once for each picture. The same caption replaces its picture.
 *   A picture is a PNG, JPEG or WebP file. The command makes it a small WebP file.
 *   This repository is public, so show example data only.
 *
 * It uses only the REST API of GitHub, through `gh`: a cloud session has no other part. It pushes
 * nothing with git, so no hook runs, and it changes no file or branch of your copy.
 */
import { readFileSync } from "node:fs";
import { GitHubError, pictureArguments, showPicture, smallPicture, type GitHub } from "./pr-pictures.ts";

const requestTimeoutMs = 60_000;

/** `gh` finds the repository in the git remote, and puts it in the place of `{owner}/{repo}`. */
const github: GitHub = async (method, path, data) => {
  const child = Bun.spawn(
    ["gh", "api", "-X", method, `repos/{owner}/{repo}/${path}`, ...(data === undefined ? [] : ["--input", "-"])],
    {
      stdin: data === undefined ? "ignore" : Buffer.from(JSON.stringify(data)),
      stdout: "pipe",
      stderr: "pipe",
      timeout: requestTimeoutMs,
    },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) {
    // gh ends the error of a refused request with its status, such as `(HTTP 404)`.
    const status = Number(/\(HTTP (\d+)\)/.exec(stderr)?.[1] ?? 0);
    throw new GitHubError(status, `GitHub refused ${method} ${path}: ${stderr.trim() || "no answer in time"}`);
  }
  return JSON.parse(stdout) as unknown;
};

async function read(file: string): Promise<Uint8Array> {
  try {
    return await smallPicture(readFileSync(file));
  } catch (problem) {
    const reason = problem instanceof Error ? problem.message : String(problem);
    throw new Error(`Cannot read ${file} as a PNG, JPEG or WebP picture: ${reason}`, { cause: problem });
  }
}

const asked = pictureArguments(process.argv.slice(2));
if (asked === undefined) {
  process.stderr.write('Usage: bun run pr-picture <pull request> "<caption>" <picture> [--before=<picture>]\n');
  process.exit(2);
}
try {
  const now = await read(asked.now);
  const files = asked.before === undefined ? { now } : { now, before: await read(asked.before) };
  await showPicture(github, asked.pull, asked.caption, files);
  process.stdout.write(`The description of pull request ${String(asked.pull)} shows "${asked.caption}".\n`);
} catch (problem) {
  process.stderr.write(`${problem instanceof Error ? problem.message : String(problem)}\n`);
  process.exit(1);
}
