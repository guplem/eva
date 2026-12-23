import { describe, expect, test } from "bun:test";
import {
  galleryOf,
  GitHubError,
  pictureArguments,
  showPicture,
  smallPicture,
  withGallery,
  withPicture,
  type GitHub,
} from "../../scripts/pr-pictures.ts";

const url = (file: string): string => `https://example.com/${file}`;

interface TreeEntry {
  readonly path: string;
  readonly sha?: string | null;
  readonly content?: string;
}

/** GitHub in memory. A branch update that is not a fast-forward fails, as on GitHub. */
class FakeGitHub {
  readonly bodies = new Map<number, string>();
  readonly refs = new Map<string, string>();
  readonly forced: unknown[] = [];
  refusedUpdates = 0;
  /** Runs before a request, so that a test can move the branch at an exact moment. */
  before: (method: string, path: string) => Promise<void> = () => Promise.resolve();
  private readonly blobs = new Map<string, Buffer>();
  private readonly trees = new Map<string, ReadonlyMap<string, string>>();
  private readonly commits = new Map<string, { tree: string; parents: readonly string[] }>();
  private count = 0;

  readonly api: GitHub = async (method, path, data) => {
    await this.before(method, path);
    await Promise.resolve();
    return this.answer(method, path, (data ?? {}) as Record<string, unknown>);
  };

  /** The files of the branch, with their bytes. */
  files(branch = "captures"): Map<string, Buffer> {
    const tree = this.trees.get(this.commits.get(this.refs.get(branch) ?? "")?.tree ?? "") ?? new Map<string, string>();
    return new Map([...tree].map(([path, sha]) => [path, this.blobs.get(sha) ?? Buffer.alloc(0)]));
  }

  fileAt(commit: string, path: string): Buffer | undefined {
    return this.blobs.get(this.trees.get(this.commits.get(commit)?.tree ?? "")?.get(path) ?? "");
  }

  private id(prefix: string): string {
    this.count += 1;
    return `${prefix}${String(this.count)}`;
  }

  private isBehind(commit: string, tip: string): boolean {
    if (commit === tip) return true;
    return (this.commits.get(commit)?.parents ?? []).some((parent) => this.isBehind(parent, tip));
  }

  private answer(method: string, path: string, data: Record<string, unknown>): unknown {
    const request = `${method} ${path}`;
    if (request === "POST git/blobs") {
      const sha = this.id("blob");
      this.blobs.set(sha, Buffer.from(data["content"] as string, "base64"));
      return { sha };
    }
    if (request === "POST git/trees") {
      const base = data["base_tree"] as string | undefined;
      const files = new Map(this.trees.get(this.commits.get(base ?? "")?.tree ?? "") ?? []);
      for (const entry of data["tree"] as TreeEntry[]) {
        if (entry.sha === null) {
          if (!files.delete(entry.path)) throw new GitHubError(422, `No ${entry.path} to delete`);
        } else if (entry.sha !== undefined) files.set(entry.path, entry.sha);
        else {
          const sha = this.id("blob");
          this.blobs.set(sha, Buffer.from(entry.content ?? ""));
          files.set(entry.path, sha);
        }
      }
      const sha = this.id("tree");
      this.trees.set(sha, files);
      return { sha };
    }
    if (request === "POST git/commits") {
      const sha = this.id("commit");
      this.commits.set(sha, { tree: data["tree"] as string, parents: data["parents"] as string[] });
      return { sha };
    }
    if (request === "POST git/refs") {
      const branch = (data["ref"] as string).replace("refs/heads/", "");
      if (this.refs.has(branch)) return this.refuse();
      this.refs.set(branch, data["sha"] as string);
      return {};
    }
    const branch = /^git\/refs?\/heads\/(.+)$/.exec(path)?.[1];
    if (branch !== undefined) {
      const tip = this.refs.get(branch);
      if (tip === undefined) throw new GitHubError(404, "Not Found");
      if (method === "GET") return { object: { sha: tip } };
      this.forced.push(data["force"]);
      if (!this.isBehind(data["sha"] as string, tip)) return this.refuse();
      this.refs.set(branch, data["sha"] as string);
      return {};
    }
    const content = /^contents\/(.+)\?ref=(.+)$/.exec(path);
    if (content !== null) {
      const file = this.fileAt(content[2] ?? "", content[1] ?? "");
      if (file === undefined) throw new GitHubError(404, "Not Found");
      return { content: file.toString("base64") };
    }
    const pull = Number(/^pulls\/(\d+)$/.exec(path)?.[1]);
    const body = this.bodies.get(pull);
    if (body === undefined) throw new GitHubError(404, "Not Found");
    if (method === "PATCH") this.bodies.set(pull, data["body"] as string);
    return { body: this.bodies.get(pull), base: { repo: { full_name: "example/app" } } };
  }

  private refuse(): never {
    this.refusedUpdates += 1;
    throw new GitHubError(422, "Refused");
  }
}

function gitHubWith(...pulls: number[]): FakeGitHub {
  const github = new FakeGitHub();
  for (const pull of pulls) github.bodies.set(pull, `Closes #${String(pull)}`);
  return github;
}

/** What the description shows: the alternative text of each picture, and the bytes behind its link. */
function shown(github: FakeGitHub, pull: number): [string, string | undefined][] {
  const links = (github.bodies.get(pull) ?? "").matchAll(
    /!\[([^\]]*)\]\(https:\/\/github\.com\/example\/app\/blob\/([^/]+)\/([^?]+)\?raw=true\)/g,
  );
  return [...links].map((link) => [link[1] ?? "", github.fileAt(link[2] ?? "", link[3] ?? "")?.toString()]);
}

const noWait = (): Promise<void> => Promise.resolve();
const now = (text: string): { now: Uint8Array } => ({ now: Buffer.from(text) });

describe("the gallery in a description", () => {
  test("a change shows before and after side by side, and a new thing has the whole width", () => {
    const gallery = galleryOf(
      [
        { caption: "The door", now: "door.webp", before: "door-before.webp" },
        { caption: "A new oven", now: "oven.webp" },
      ],
      url,
    );
    expect(gallery).toBe(
      "**The door**\n\n| Before | After |\n| --- | --- |\n" +
        "| ![The door, before](https://example.com/door-before.webp) | ![The door, after](https://example.com/door.webp) |\n\n" +
        "**A new oven**\n\n![A new oven](https://example.com/oven.webp)",
    );
  });

  test("the gallery goes before the attribution line, and a second time it replaces the first one", () => {
    const body = "Closes #7\n\nText.\n\n🤖 Generated with X";
    const once = withGallery(body, "ONE");
    expect(once.indexOf("ONE")).toBeGreaterThan(once.indexOf("Text."));
    expect(once.indexOf("ONE")).toBeLessThan(once.indexOf("🤖"));
    expect(withGallery(once, "TWO $& $1")).toBe(once.replace("ONE", () => "TWO $& $1"));
  });

  test("a description with no attribution line gets the gallery at its end", () => {
    expect(withGallery("Text.", "ONE")).toStartWith("Text.\n\n");
    expect(withGallery("", "ONE")).toContain("ONE");
  });

  test("the same caption replaces its picture and keeps its place", () => {
    const list = [
      { caption: "A", now: "a.webp" },
      { caption: "B", now: "b.webp" },
    ];
    expect(withPicture(list, { caption: "A", now: "new.webp" }).map((item) => item.now)).toEqual([
      "new.webp",
      "b.webp",
    ]);
    expect(withPicture(list, { caption: "C", now: "c.webp" })).toHaveLength(3);
  });
});

describe("pictureArguments", () => {
  test("reads the pull request, the caption, the picture and the picture before", () => {
    expect(pictureArguments(["42", "The door", "a.png", "--before=b.png"])).toEqual({
      pull: 42,
      caption: "The door",
      now: "a.png",
      before: "b.png",
    });
    expect(pictureArguments(["42", "The door", "a.png"])).toEqual({ pull: 42, caption: "The door", now: "a.png" });
  });

  test("signs of Markdown in a caption cannot break the table or hide the text", () => {
    expect(pictureArguments(["42", " a | b [c]\n<!-- d ", "a.png"])?.caption).toBe("a b c !-- d");
  });

  test.each([
    [[]],
    [["42", "The door"]],
    [["door", "The door", "a.png"]],
    [["42", " | ", "a.png"]],
    [["42", "The door", "a.png", "b.png"]],
    [["42", "The door", "a.png", "--after=b.png"]],
    [["42", "The door", "a.png", "--before="]],
  ])("refuses %j", (words) => {
    expect(pictureArguments(words)).toBeUndefined();
  });
});

describe("showPicture", () => {
  test("adds a before and an after picture, and keeps the rest of the description", async () => {
    const github = gitHubWith(7);
    await showPicture(github.api, 7, "The door", { now: Buffer.from("new"), before: Buffer.from("old") }, noWait);
    expect(github.bodies.get(7)).toStartWith("Closes #7\n\n");
    expect(shown(github, 7)).toEqual([
      ["The door, before", "old"],
      ["The door, after", "new"],
    ]);
    expect([...github.refs.keys()]).toEqual(["captures"]);
  });

  test("the same caption replaces the pictures, and the branch drops the old files", async () => {
    const github = gitHubWith(7);
    await showPicture(github.api, 7, "The door", { now: Buffer.from("1"), before: Buffer.from("0") }, noWait);
    await showPicture(github.api, 7, "The oven", now("oven"), noWait);
    github.bodies.set(7, `Edited. ${github.bodies.get(7) ?? ""}`);
    await showPicture(github.api, 7, "The door", now("2"), noWait);
    expect(shown(github, 7)).toEqual([
      ["The door", "2"],
      ["The oven", "oven"],
    ]);
    expect(github.bodies.get(7)).toStartWith("Edited. Closes #7\n\n");
    expect([...github.files().keys()].filter((path) => path.endsWith(".webp"))).toHaveLength(2);
    expect(github.forced).toEqual([false, false]);
  });

  test("runs at the same time for several pull requests keep every picture", async () => {
    const pulls = [1, 2, 3, 4];
    const github = gitHubWith(...pulls);
    await Promise.all(pulls.map((pull) => showPicture(github.api, pull, "Same", now(`p${String(pull)}`), noWait)));
    expect(github.refusedUpdates).toBeGreaterThan(0);
    for (const pull of pulls) expect(shown(github, pull)).toEqual([["Same", `p${String(pull)}`]]);
    expect([...github.files().keys()].filter((path) => path.endsWith(".webp"))).toHaveLength(pulls.length);
  });

  test("runs at the same time for one pull request show both pictures", async () => {
    const github = gitHubWith(7);
    // The second run does all its work just before the first run writes its description.
    let isFirst = true;
    github.before = async (method, path) => {
      if (method !== "PATCH" || path !== "pulls/7" || !isFirst) return;
      isFirst = false;
      await showPicture(github.api, 7, "B", now("b"), noWait);
    };
    await showPicture(github.api, 7, "A", now("a"), noWait);
    expect(shown(github, 7)).toEqual([
      ["A", "a"],
      ["B", "b"],
    ]);
  });

  test("a pull request that does not exist leaves the branch alone", async () => {
    const github = gitHubWith();
    const problem = await showPicture(github.api, 7, "A", now("a"), noWait).catch((error: unknown) => error);
    expect(problem).toMatchObject({ status: 404 });
    expect(github.refs.size).toBe(0);
  });

  test("an update that GitHub refuses for another reason stops the command", async () => {
    const github = gitHubWith(7);
    await showPicture(github.api, 7, "A", now("a"), noWait);
    let tries = 0;
    github.before = (method, path) => {
      if (method !== "PATCH" || !path.startsWith("git/")) return Promise.resolve();
      tries += 1;
      return Promise.reject(new GitHubError(403, "Forbidden"));
    };
    const problem = await showPicture(github.api, 7, "B", now("b"), noWait).catch((error: unknown) => error);
    expect(problem).toMatchObject({ status: 403 });
    expect(tries).toBe(1);
  });
});

describe("smallPicture", () => {
  // A white PNG of 2000 x 10 points.
  const wide = new Bun.Image(Buffer.concat([Buffer.from("BM"), header(2000, 10), Buffer.alloc(2000 * 3 * 10, 255)]));

  test("writes WebP, and makes a wide picture smaller", async () => {
    const small = await smallPicture(await wide.png().bytes());
    expect(await new Bun.Image(small).metadata()).toEqual({ width: 1600, height: 8, format: "webp" });
  });

  test("refuses a file that is not a picture", async () => {
    const problem = await smallPicture(Buffer.from("not a picture")).catch((error: unknown) => error);
    expect(problem).toMatchObject({ code: "ERR_IMAGE_UNKNOWN_FORMAT" });
  });
});

/** The rest of a BMP header, after its first two letters. */
function header(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(52);
  const size = width * height * 3;
  bytes.writeUInt32LE(54 + size, 0);
  bytes.writeUInt32LE(54, 8);
  bytes.writeUInt32LE(40, 12);
  bytes.writeInt32LE(width, 16);
  bytes.writeInt32LE(height, 20);
  bytes.writeUInt16LE(1, 24);
  bytes.writeUInt16LE(24, 26);
  bytes.writeUInt32LE(size, 32);
  return bytes;
}
