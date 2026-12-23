import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { systemProcessRunner, type ProcessRunner } from "../../src/shared/process-runner.ts";
import {
  galleryOf,
  pictureArguments,
  showPicture,
  smallPicture,
  withGallery,
  withPicture,
  type Machine,
} from "../../scripts/pr-pictures.ts";
import { createGitSandbox, gitHookTimeoutMs, type GitSandbox } from "../support/git-sandbox.ts";

const url = (file: string): string => `https://example.com/${file}`;

const pullPath = "repos/{owner}/{repo}/pulls/";

/** The real git with a local remote, and a `gh` that keeps the descriptions in memory. */
class FakeRepository {
  readonly sandbox: GitSandbox = createGitSandbox();
  readonly bodies = new Map<number, string>();
  readonly machine: Machine;
  /** Runs before a command, so that a test can put another run at an exact moment. */
  before: (command: readonly string[]) => Promise<void> = () => Promise.resolve();

  constructor(...pulls: number[]) {
    for (const pull of pulls) this.bodies.set(pull, `Closes #${String(pull)}`);
    const runner: ProcessRunner = {
      run: async (command, options) => {
        await this.before(command);
        if (command[0] === "git") return systemProcessRunner.run(command, options);
        return this.gh(command, options.stdin);
      },
    };
    const own = Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"));
    const environment = { ...(Object.fromEntries(own) as Record<string, string>), GIT_CONFIG_NOSYSTEM: "1" };
    this.machine = { runner, environment, checkout: this.sandbox.clone("checkout"), wait: () => Promise.resolve() };
  }

  /** The names of the files on the branch. */
  files(): string[] {
    return this.sandbox.git(this.sandbox.remote, "ls-tree", "-r", "--name-only", "captures").split("\n");
  }

  pictures(): string[] {
    return this.files().filter((file) => file.endsWith(".webp"));
  }

  /** What the description shows: the alternative text of each picture, and the text of the file behind its link. */
  shown(pull: number): [string, string][] {
    const links = (this.bodies.get(pull) ?? "").matchAll(
      /!\[([^\]]*)\]\(https:\/\/github\.com\/example\/app\/blob\/([^/]+)\/([^?]+)\?raw=true\)/g,
    );
    return [...links].map(([, name = "", commit = "", path = ""]) => [
      name,
      this.sandbox.git(this.sandbox.remote, "show", `${commit}:${path}`),
    ]);
  }

  private gh(command: readonly string[], stdin?: string): { exitCode: number; stdout: string; stderr: string } {
    const pull = Number(command.find((word) => word.startsWith(pullPath))?.slice(pullPath.length));
    if (!this.bodies.has(pull)) return { exitCode: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)" };
    if (command.includes("PATCH")) {
      expect(command).toEqual(["gh", "api", "-X", "PATCH", `${pullPath}${String(pull)}`, "--input", "-"]);
      this.bodies.set(pull, (JSON.parse(stdin ?? "") as { body: string }).body);
    }
    const answer = { body: this.bodies.get(pull), base: { repo: { full_name: "example/app" } } };
    return { exitCode: 0, stdout: JSON.stringify(answer), stderr: "" };
  }
}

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

  test("a gallery that lost its end mark never takes other text with it", () => {
    const [start = "", end = ""] = withGallery("", "ONE").split(/\n\n## Pictures\n\nONE\n\n/);
    const broken = `${start}\n\nOLD\n\nKeep me.`;
    const next = withGallery(broken, "TWO");
    expect(end).toStartWith("<!--");
    expect(withGallery(next, "THREE")).toBe(next.replace("TWO", "THREE"));
    expect(withGallery(next, "THREE")).toContain("Keep me.");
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
  let repository: FakeRepository;
  beforeEach(() => {
    repository = new FakeRepository(7, 8);
  }, gitHookTimeoutMs);
  afterEach(() => {
    repository.sandbox.dispose();
  }, gitHookTimeoutMs);

  test("adds a before and an after picture, and keeps the rest of the description", async () => {
    const files = { now: Buffer.from("new"), before: Buffer.from("old") };
    await showPicture(repository.machine, 7, "The door", files);
    // A long file name breaks the link in a cloud session.
    for (const file of repository.pictures()) expect(file).toMatch(/^pr-7\/[0-9a-f]{8}(-before)?\.webp$/);
    expect(repository.bodies.get(7)).toStartWith("Closes #7\n\n");
    expect(repository.shown(7)).toEqual([
      ["The door, before", "old"],
      ["The door, after", "new"],
    ]);
    expect(repository.files()).toHaveLength(3);
    // No new branch for each change.
    const { sandbox } = repository;
    const branches = sandbox.git(sandbox.remote, "for-each-ref", "--format=%(refname:short)").split("\n");
    expect(branches).toEqual(["captures", "main"]);
  });

  test("changes nothing in the person's copy, and signs with its identity", async () => {
    const { sandbox, machine } = repository;
    const state = (): string[] => [
      sandbox.git(machine.checkout, "for-each-ref"),
      sandbox.git(machine.checkout, "status", "--porcelain"),
      sandbox.git(machine.checkout, "count-objects"),
    ];
    const old = state();
    await showPicture(machine, 7, "The door", now("new"));
    expect(state()).toEqual(old);
    const author = sandbox.git(sandbox.remote, "log", "-1", "--format=%an <%ae> %s", "captures");
    expect(author).toBe("Eva Test <eva-test@example.invalid> docs: show pictures of pull request 7");
  });

  test("the same caption replaces the pictures, and the branch drops the old files", async () => {
    const { machine, bodies } = repository;
    await showPicture(machine, 7, "The door", { now: Buffer.from("1"), before: Buffer.from("0") });
    await showPicture(machine, 7, "The oven", now("oven"));
    bodies.set(7, `Edited. ${bodies.get(7) ?? ""}`);
    await showPicture(machine, 7, "The door", now("2"));
    expect(repository.shown(7)).toEqual([
      ["The door", "2"],
      ["The oven", "oven"],
    ]);
    expect(bodies.get(7)).toStartWith("Edited. Closes #7\n\n");
    expect(repository.pictures()).toHaveLength(2);
  });

  test.each([[false], [true]])(
    "keeps the pictures of both pull requests when another run pushes first (branch exists: %p)",
    async (exists) => {
      const { machine } = repository;
      if (exists) await showPicture(machine, 8, "Old", now("old"));
      let pushes = 0;
      repository.before = async (command) => {
        if (command[1] !== "push") return;
        pushes += 1;
        if (pushes === 1) await showPicture(machine, 8, "Same", now("8"));
      };
      await showPicture(machine, 7, "Same", now("7"));
      // The first push, the push of the other run, and the second try.
      expect(pushes).toBe(3);
      expect(repository.shown(7)).toEqual([["Same", "7"]]);
      expect(repository.shown(8).at(-1)).toEqual(["Same", "8"]);
      expect(repository.pictures()).toHaveLength(exists ? 3 : 2);
    },
  );

  test("runs at the same time for one pull request show both pictures", async () => {
    const { machine } = repository;
    // The second run does all its work just before the first run writes its description.
    let isFirst = true;
    repository.before = async (command) => {
      if (!command.includes("PATCH") || !isFirst) return;
      isFirst = false;
      await showPicture(machine, 7, "B", now("b"));
    };
    await showPicture(machine, 7, "A", now("a"));
    expect(repository.shown(7)).toEqual([
      ["A", "a"],
      ["B", "b"],
    ]);
  });

  test("reads and writes the branch at the push address of the remote, when it has its own", async () => {
    const { machine, sandbox } = repository;
    // The fetch address does not work, so the branch must come from the push address too.
    sandbox.git(machine.checkout, "remote", "set-url", "--push", "origin", sandbox.remote);
    sandbox.git(machine.checkout, "remote", "set-url", "origin", join(sandbox.root, "missing.git"));
    await showPicture(machine, 7, "A", now("a"));
    expect(repository.shown(7)).toEqual([["A", "a"]]);
  });

  test("a pull request that does not exist leaves the branch alone", async () => {
    const problem = await showPicture(repository.machine, 9, "A", now("a")).catch((error: unknown) => error);
    expect(String(problem)).toContain("HTTP 404");
    expect(repository.sandbox.git(repository.sandbox.remote, "branch", "--list", "captures")).toBe("");
  });

  test("a push that the remote refuses for another reason stops the command", async () => {
    const { machine, sandbox } = repository;
    sandbox.git(sandbox.remote, "config", "receive.maxInputSize", "1");
    let pushes = 0;
    repository.before = (command) => {
      if (command[1] === "push") pushes += 1;
      return Promise.resolve();
    };
    const problem = await showPicture(machine, 7, "A", now("a")).catch((error: unknown) => error);
    expect(String(problem)).toContain("git push");
    expect(pushes).toBe(1);
    expect(repository.bodies.get(7)).toBe("Closes #7");
  });
});

describe("smallPicture", () => {
  // A white PNG of 2000 x 10 points.
  const wide = new Bun.Image(Buffer.concat([Buffer.from("BM"), header(2000, 10), Buffer.alloc(2000 * 3 * 10, 255)]));

  test("writes WebP, and makes a wide picture smaller", async () => {
    const small = await smallPicture(await wide.png().bytes());
    expect(await new Bun.Image(small).metadata()).toEqual({ width: 1600, height: 8, format: "webp" });
  });

  test("refuses a GIF, because only its first frame would stay", async () => {
    const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
    const problem = await smallPicture(gif).catch((error: unknown) => error);
    expect(String(problem)).toContain("gif");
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
