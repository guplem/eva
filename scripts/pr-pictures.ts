/**
 * The pictures of a pull request: where the files live, and how the description shows them (#1497).
 * The code started as a copy from Terra Imperii, a game of the same owner.
 *
 * GitHub cannot attach a file to a description through its API. So the files go to one lasting
 * branch, `captures`, in one folder for each pull request. That branch never merges.
 */
import { parseArgs } from "node:util";

/** One request to the REST API of GitHub, with a path inside the repository, such as `pulls/42`. */
export type GitHub = (method: "GET" | "POST" | "PATCH", path: string, data?: unknown) => Promise<unknown>;

export class GitHubError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** One entry of a gallery. The names are files in the folder of the pull request. */
interface Picture {
  readonly caption: string;
  readonly now: string;
  readonly before?: string;
}

/** A commit of the branch, with the gallery of one pull request. No commit: the branch does not exist yet. */
interface Tip {
  readonly commit: string | undefined;
  readonly pictures: readonly Picture[];
}

const branch = "captures";
const largestWidth = 1600;
/** WebP allows no larger side. */
const largestHeight = 16_383;
/** Other agents can move the branch at the same time. Each try that fails means that another one worked. */
const tries = 10;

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
  const from = body.indexOf(galleryStart);
  const to = body.indexOf(galleryEnd, from);
  if (from >= 0 && to >= 0) return body.slice(0, from) + part + body.slice(to + galleryEnd.length);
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
export function smallPicture(bytes: Uint8Array): Promise<Uint8Array> {
  return new Bun.Image(bytes)
    .resize(largestWidth, largestHeight, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 85 })
    .bytes();
}

/** Adds the picture to the branch, and shows the whole gallery in the description. */
export async function showPicture(
  github: GitHub,
  pull: number,
  caption: string,
  files: { readonly now: Uint8Array; readonly before?: Uint8Array },
  wait: (milliseconds: number) => Promise<void> = (milliseconds) => Bun.sleep(milliseconds),
): Promise<void> {
  // This request fails for a wrong number, before anything reaches the branch.
  const { base } = (await github("GET", `pulls/${String(pull)}`)) as { base: { repo: { full_name: string } } };

  // GitHub has no "write only if unchanged" for a description. Another run for this pull request can
  // write an older gallery after this one. So each run looks at the branch again after it writes, and
  // the last run to write always leaves the newest gallery.
  let tip = await addToBranch(github, pull, caption, files, wait);
  for (;;) {
    const { commit, pictures } = tip;
    const { body } = (await github("GET", `pulls/${String(pull)}`)) as { body: string | null };
    const url = (file: string): string =>
      `https://github.com/${base.repo.full_name}/blob/${commit ?? branch}/${folderOf(pull)}/${file}?raw=true`;
    await github("PATCH", `pulls/${String(pull)}`, { body: withGallery(body ?? "", galleryOf(pictures, url)) });
    tip = await readTip(github, pull);
    if (JSON.stringify(tip.pictures) === JSON.stringify(pictures)) return;
  }
}

async function addToBranch(
  github: GitHub,
  pull: number,
  caption: string,
  files: { readonly now: Uint8Array; readonly before?: Uint8Array },
  wait: (milliseconds: number) => Promise<void>,
): Promise<Tip> {
  const name = `${caption
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)}-${crypto.randomUUID().slice(0, 8)}`;
  const added: Picture = {
    caption,
    now: `${name}.webp`,
    ...(files.before === undefined ? {} : { before: `${name}-before.webp` }),
  };
  const entry = (file: string, rest: { sha: string | null } | { content: string }): object => ({
    path: `${folderOf(pull)}/${file}`,
    mode: "100644",
    type: "blob",
    ...rest,
  });
  const newFiles = [entry(added.now, { sha: await upload(github, files.now) })];
  if (added.before !== undefined && files.before !== undefined) {
    newFiles.push(entry(added.before, { sha: await upload(github, files.before) }));
  }

  for (let attempt = 1; ; attempt += 1) {
    const { commit: tip, pictures } = await readTip(github, pull);
    const replaced = pictures.filter((item) => item.caption === caption);
    const oldFiles = replaced.flatMap((item) => (item.before === undefined ? [item.now] : [item.now, item.before]));
    const newPictures = withPicture(pictures, added);
    const tree = await create(github, "git/trees", {
      ...(tip === undefined ? {} : { base_tree: tip }),
      tree: [
        ...newFiles,
        ...oldFiles.map((file) => entry(file, { sha: null })),
        entry("pictures.json", { content: `${JSON.stringify(newPictures, null, 2)}\n` }),
      ],
    });
    const commit = await create(github, "git/commits", {
      message: `docs: show pictures of pull request ${String(pull)}`,
      tree,
      parents: tip === undefined ? [] : [tip],
    });
    try {
      if (tip === undefined) await github("POST", "git/refs", { ref: `refs/heads/${branch}`, sha: commit });
      else await github("PATCH", `git/refs/heads/${branch}`, { sha: commit, force: false });
      return { commit, pictures: newPictures };
    } catch (problem) {
      // A branch that moved means that another run was faster. Anything else is a real refusal.
      const hasMoved = (await readCommit(github)) !== tip;
      if (!hasMoved || attempt === tries) throw problem;
      await wait(Math.random() * 1000 * attempt);
    }
  }
}

function folderOf(pull: number): string {
  return `pr-${String(pull)}`;
}

async function upload(github: GitHub, bytes: Uint8Array): Promise<string> {
  return create(github, "git/blobs", { content: Buffer.from(bytes).toString("base64"), encoding: "base64" });
}

async function create(github: GitHub, path: string, data: unknown): Promise<string> {
  return ((await github("POST", path, data)) as { sha: string }).sha;
}

/** The newest commit of the branch, or undefined before the first picture of the repository. */
async function readCommit(github: GitHub): Promise<string | undefined> {
  const ref = (await readIfThere(github, `git/ref/heads/${branch}`)) as { object: { sha: string } } | undefined;
  return ref?.object.sha;
}

/** The branch as it is now, with the gallery of this pull request. */
async function readTip(github: GitHub, pull: number): Promise<Tip> {
  const commit = await readCommit(github);
  if (commit === undefined) return { commit, pictures: [] };
  const path = `contents/${folderOf(pull)}/pictures.json?ref=${commit}`;
  const list = (await readIfThere(github, path)) as { content: string } | undefined;
  if (list === undefined) return { commit, pictures: [] };
  return { commit, pictures: JSON.parse(Buffer.from(list.content, "base64").toString()) as Picture[] };
}

async function readIfThere(github: GitHub, path: string): Promise<unknown> {
  try {
    return await github("GET", path);
  } catch (problem) {
    if (problem instanceof GitHubError && problem.status === 404) return undefined;
    throw problem;
  }
}
