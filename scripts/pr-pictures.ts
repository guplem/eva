/**
 * The pictures of a pull request: where the files live, and how the description shows them (#1497).
 *
 * GitHub cannot attach a file to a description through its API. So the files go to one lasting
 * branch, `captures`, in one folder for each pull request. That branch never merges.
 *
 * The files go up with git, not with the REST API: a cloud session may not write files through that API.
 * A temporary repository builds the commit. So the command changes nothing in the person's copy. The
 * push hook of that copy checks its code, so it has nothing to check here, and it does not run.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { failureReason, type ProcessRunner } from "../src/shared/process-runner.ts";

/** One entry of a gallery. The names are files in the folder of the pull request. */
interface Picture {
  readonly caption: string;
  readonly now: string;
  readonly before?: string;
}

/** The newest commit of the branch, with the gallery of one pull request. No commit: no branch exists yet. */
interface Tip {
  readonly commit: string | undefined;
  readonly pictures: readonly Picture[];
}

/** What the command needs from the machine. */
export interface Machine {
  readonly runner: ProcessRunner;
  readonly environment: Readonly<Record<string, string>>;
  /** The person's copy of the repository. Its remote `origin` is the repository of the pull request. */
  readonly checkout: string;
  readonly wait: (milliseconds: number) => Promise<void>;
}

/** Runs a program with these arguments, and gives its output. */
type Run = (arguments_: readonly string[], stdin?: string) => Promise<string>;

const branch = "captures";
const largestWidth = 1600;
/** WebP allows no larger side. */
const largestHeight = 16_383;
/** Other agents can move the branch at the same time. Each try that fails means that another one worked. */
const tries = 10;
const commandTimeoutMs = 120_000;

const galleryStart = "<!-- pictures: `bun run pr-picture` writes this part -->";
const galleryEnd = "<!-- end of the pictures -->";
const attribution = "🤖 Generated with";

/** The arguments of `bun run pr-picture`, or undefined when they are wrong. */
export function pictureArguments(
  words: readonly string[],
): { pull: number; caption: string; now: string; before?: string } | undefined {
  let parsed;
  try {
    parsed = parseArgs({ args: [...words], options: { before: { type: "string" } }, allowPositionals: true });
  } catch {
    return undefined;
  }
  const [pull = "", rawCaption = "", now = "", ...more] = parsed.positionals;
  const { before } = parsed.values;
  // These signs would break the table, the link or the comment marks around the gallery.
  const caption = rawCaption.replace(/[|[\]<>*`\\\s]+/g, " ").trim();
  if (!/^\d+$/.test(pull) || caption === "" || now === "" || before === "" || more.length > 0) return undefined;
  return { pull: Number(pull), caption, now, ...(before === undefined ? {} : { before }) };
}

export function galleryOf(pictures: readonly Picture[], url: (file: string) => string): string {
  return pictures
    .map(({ caption, now, before }) => {
      const shown =
        before === undefined
          ? `![${caption}](${url(now)})`
          : `| Before | After |\n| --- | --- |\n| ![${caption}, before](${url(before)}) | ![${caption}, after](${url(now)}) |`;
      return `**${caption}**\n\n${shown}`;
    })
    .join("\n\n");
}

/** Puts the gallery into a description, in the place of the old one. */
export function withGallery(body: string, gallery: string): string {
  const part = `${galleryStart}\n\n## Pictures\n\n${gallery}\n\n${galleryEnd}`;
  // The start mark that is nearest to the end mark: a person can delete the end mark of an older gallery.
  const to = body.lastIndexOf(galleryEnd);
  const from = to < 0 ? -1 : body.lastIndexOf(galleryStart, to);
  if (from >= 0) return body.slice(0, from) + part + body.slice(to + galleryEnd.length);
  const last = body.lastIndexOf(attribution);
  if (last < 0) return `${body.trimEnd()}\n\n${part}\n`.trimStart();
  return `${body.slice(0, last).trimEnd()}\n\n${part}\n\n${body.slice(last)}`.trimStart();
}

/** The same caption means the same picture, so a better one takes its place. */
export function withPicture(pictures: readonly Picture[], added: Picture): Picture[] {
  const isOld = pictures.some((item) => item.caption === added.caption);
  return isOld ? pictures.map((item) => (item.caption === added.caption ? added : item)) : [...pictures, added];
}

/** The picture as a WebP file that a browser loads fast. */
export async function smallPicture(bytes: Uint8Array): Promise<Uint8Array> {
  const { format } = await new Bun.Image(bytes).metadata();
  // Bun reads only the first frame of a GIF, so the movement would go missing silently.
  if (!["png", "jpeg", "webp"].includes(format)) throw new Error(`The format is ${format}.`);
  return new Bun.Image(bytes)
    .resize(largestWidth, largestHeight, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 85 })
    .bytes();
}

/** Adds the picture to the branch, and shows the whole gallery in the description. */
export async function showPicture(
  machine: Machine,
  pull: number,
  caption: string,
  files: { readonly now: Uint8Array; readonly before?: Uint8Array },
): Promise<void> {
  // `gh` finds the repository in the git remote, and puts it in the place of `{owner}/{repo}`.
  const gh = runIn(machine, machine.checkout, "gh");
  const path = `repos/{owner}/{repo}/pulls/${String(pull)}`;
  const readPull = async (): Promise<{ body: string | null; base: { repo: { full_name: string } } }> =>
    JSON.parse(await gh(["api", path])) as { body: string | null; base: { repo: { full_name: string } } };

  // This request fails for a wrong number, before anything reaches the branch.
  const { base } = await readPull();
  const folder = mkdtempSync(join(tmpdir(), "eva-pictures-"));
  try {
    const git = await startRepository(machine, folder);
    let tip = await addToBranch(git, machine, folder, pull, caption, files);
    // GitHub has no "write only if unchanged" for a description. Another run for this pull request can
    // write an older gallery after this one. So each run looks at the branch again after it writes, and
    // the last run to write always leaves the newest gallery.
    for (;;) {
      const { commit, pictures } = tip;
      const url = (file: string): string =>
        `https://github.com/${base.repo.full_name}/blob/${commit ?? branch}/${folderOf(pull)}/${file}?raw=true`;
      const { body } = await readPull();
      const newBody = withGallery(body ?? "", galleryOf(pictures, url));
      await gh(["api", "-X", "PATCH", path, "--input", "-"], JSON.stringify({ body: newBody }));
      tip = await readTip(git, pull);
      if (JSON.stringify(tip.pictures) === JSON.stringify(pictures)) return;
    }
  } finally {
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // A file that Windows still holds stays. The result of the command matters more.
    }
  }
}

/** An empty repository with the addresses of the remote and the commit identity of the person's copy. */
async function startRepository(machine: Machine, folder: string): Promise<Run> {
  const checkoutGit = runIn(machine, machine.checkout, "git");
  const git = runIn(machine, folder, "git");
  await git(["init", "--quiet"]);
  await git(["remote", "add", "origin", (await checkoutGit(["remote", "get-url", "origin"])).trim()]);
  const pushAddress = (await checkoutGit(["remote", "get-url", "--push", "origin"])).trim();
  await git(["remote", "set-url", "--push", "origin", pushAddress]);
  for (const key of ["user.name", "user.email"]) {
    const value = (await checkoutGit(["config", "--default", "", "--get", key])).trim();
    if (value !== "") await git(["config", key, value]);
  }
  return git;
}

async function addToBranch(
  git: Run,
  machine: Machine,
  folder: string,
  pull: number,
  caption: string,
  files: { readonly now: Uint8Array; readonly before?: Uint8Array },
): Promise<Tip> {
  // A short name, without the caption: the GitHub proxy of a cloud session breaks an image link with a long one.
  const name = crypto.randomUUID().slice(0, 8);
  const added: Picture = {
    caption,
    now: `${name}.webp`,
    ...(files.before === undefined ? {} : { before: `${name}-before.webp` }),
  };
  const store = async (file: string, content: string | Uint8Array): Promise<string> => {
    writeFileSync(join(folder, "content"), content);
    const id = (await git(["hash-object", "-w", "--no-filters", "content"])).trim();
    return `100644 ${id}\t${folderOf(pull)}/${file}\n`;
  };
  const newFiles = [await store(added.now, files.now)];
  if (added.before !== undefined && files.before !== undefined) newFiles.push(await store(added.before, files.before));

  let tip = await readTip(git, pull);
  for (let attempt = 1; ; attempt += 1) {
    const pictures = withPicture(tip.pictures, added);
    const replaced = tip.pictures.filter((item) => item.caption === caption);
    const oldFiles = replaced.flatMap((item) => (item.before === undefined ? [item.now] : [item.now, item.before]));
    await git(["read-tree", tip.commit ?? "--empty"]);
    // Mode 0 removes a file from the index.
    const removals = oldFiles.map((file) => `0 ${"0".repeat(40)}\t${folderOf(pull)}/${file}\n`);
    const list = await store("pictures.json", `${JSON.stringify(pictures, null, 2)}\n`);
    await git(["update-index", "--index-info"], [...removals, ...newFiles, list].join(""));
    // The fetch leaves out the content of each file, so git must not look for it.
    const tree = (await git(["write-tree", "--missing-ok"])).trim();
    const parent = tip.commit === undefined ? [] : ["-p", tip.commit];
    const message = `docs: show pictures of pull request ${String(pull)}`;
    const commit = (await git(["commit-tree", tree, ...parent, "-m", message])).trim();
    try {
      // Without force, git refuses this push when the branch moved.
      await git(["push", "--quiet", "origin", `${commit}:refs/heads/${branch}`]);
      return { commit, pictures };
    } catch (problem) {
      // A branch that moved means that another run was faster. Anything else is a real refusal.
      const newTip = await readTip(git, pull);
      if (newTip.commit === tip.commit || attempt === tries) throw problem;
      tip = newTip;
      await machine.wait(Math.random() * 1000 * attempt);
    }
  }
}

function folderOf(pull: number): string {
  return `pr-${String(pull)}`;
}

/** The branch as it is on GitHub now, with the gallery of this pull request. */
async function readTip(git: Run, pull: number): Promise<Tip> {
  const ref = `refs/heads/${branch}`;
  if ((await git(["ls-remote", "origin", ref])).trim() === "") return { commit: undefined, pictures: [] };
  await git(["fetch", "--quiet", "--depth=1", "--filter=blob:none", "origin", ref]);
  const commit = (await git(["rev-parse", "FETCH_HEAD"])).trim();
  const path = `${folderOf(pull)}/pictures.json`;
  if ((await git(["ls-tree", commit, path])).trim() === "") return { commit, pictures: [] };
  return { commit, pictures: JSON.parse(await git(["show", `${commit}:${path}`])) as Picture[] };
}

function runIn(machine: Machine, cwd: string, program: "git" | "gh"): Run {
  return async (arguments_, stdin) => {
    const result = await machine.runner.run([program, ...arguments_], {
      cwd,
      environment: machine.environment,
      timeoutMs: commandTimeoutMs,
      ...(stdin === undefined ? {} : { stdin }),
    });
    if (result.exitCode === 0) return result.stdout;
    throw new Error(`${program} ${arguments_.slice(0, 4).join(" ")} failed: ${failureReason(result, program)}`);
  };
}
