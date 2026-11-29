import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
  checkMentions,
  clearFolderMentions,
  copyGivenFiles,
  copyVaultFileToClone,
  mentionsFolderName,
  removeFolderMentions,
  saveInClone,
  withCloneMentions,
  withFolderMentions,
} from "../../../../src/core/projects/clone-files.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";

let folder: string;
let vault: string;
let clone: string;

function write(path: string, text: string | Uint8Array): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

function errorOf(action: () => unknown): string | null {
  try {
    action();
    return null;
  } catch (error) {
    return isEvaError(error) ? error.code : String(error);
  }
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-clone-files-"));
  vault = join(folder, "vault");
  clone = join(vault, "Projects", "2026-01-01-0000-example-app", "repos", "clone-0");
  mkdirSync(join(clone, "example-app"), { recursive: true });
  write(join(vault, "Projects", "2026-01-01-0000-example-app", "Meeting.md"), "We chose the blue button.");
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("copyVaultFileToClone", () => {
  test("copies the file into the clone's mention folder, named by its content", () => {
    const copy = copyVaultFileToClone(vault, clone, "Projects/2026-01-01-0000-example-app/Meeting.md");
    expect(copy).toMatch(/^\.mentions\/Meeting-[0-9a-f]{12}\.md$/);
    expect(readFileSync(join(clone, copy), "utf8")).toBe("We chose the blue button.");
  });

  test("gives the same bytes the same name, so a second mention adds no copy", () => {
    const first = copyVaultFileToClone(vault, clone, "Projects/2026-01-01-0000-example-app/Meeting.md");
    const second = copyVaultFileToClone(vault, clone, "Projects/2026-01-01-0000-example-app/Meeting.md");
    expect(second).toBe(first);
    expect(readdirSync(join(clone, mentionsFolderName))).toHaveLength(1);
  });

  test("never keeps the name of an instruction file, so the harness never loads a copy (lesson 2)", () => {
    write(join(vault, "AGENTS.md"), "Vault map.");
    const copy = copyVaultFileToClone(vault, clone, "AGENTS.md");
    expect(copy.toLowerCase().endsWith("/agents.md")).toBe(false);
  });

  test("copies an image as its bytes", () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);
    write(join(vault, "Designs", "logo.png"), bytes);
    const copy = copyVaultFileToClone(vault, clone, "Designs/logo.png");
    expect(new Uint8Array(readFileSync(join(clone, copy)))).toEqual(bytes);
  });

  test("refuses a path out of the vault, a folder, a secret file and a file of a clone", () => {
    write(join(folder, "outside.md"), "Not in the vault.");
    write(join(vault, "Projects", "2026-01-01-0000-example-app", ".env.local"), "TOKEN=1");
    write(join(clone, "example-app", "README.md"), "Code.");
    expect(errorOf(() => copyVaultFileToClone(vault, clone, "../outside.md"))).toBe("file_not_downloadable");
    expect(errorOf(() => copyVaultFileToClone(vault, clone, "Projects"))).toBe("file_not_downloadable");
    expect(errorOf(() => copyVaultFileToClone(vault, clone, "Projects/2026-01-01-0000-example-app/.env.local"))).toBe(
      "file_not_downloadable",
    );
    expect(
      errorOf(() =>
        copyVaultFileToClone(vault, clone, "Projects/2026-01-01-0000-example-app/repos/clone-0/example-app/README.md"),
      ),
    ).toBe("file_not_downloadable");
    expect(existsSync(join(clone, mentionsFolderName))).toBe(false);
  });

  test("refuses a file that is gone", () => {
    expect(errorOf(() => copyVaultFileToClone(vault, clone, "Gone.md"))).toBe("file_not_found");
  });

  test("checks the real path, so `..`, `./` and a link cannot reach a clone (review of #716)", () => {
    write(join(clone, "example-app", "work.txt"), "Another chat's work.");
    const inClone = "Projects/2026-01-01-0000-example-app/repos/clone-0/example-app/work.txt";
    expect(errorOf(() => copyVaultFileToClone(vault, clone, `Notes/../${inClone}`))).toBe("file_not_downloadable");
    expect(errorOf(() => copyVaultFileToClone(vault, clone, `./${inClone}`))).toBe("file_not_downloadable");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    // A junction needs no admin rights on Windows.
    symlinkSync(
      join(vault, "Projects", "2026-01-01-0000-example-app", "repos"),
      join(vault, "Notes", "link"),
      process.platform === "win32" ? "junction" : "dir",
    );
    expect(errorOf(() => copyVaultFileToClone(vault, clone, "Notes/link/clone-0/example-app/work.txt"))).toBe(
      "file_not_downloadable",
    );
    expect(existsSync(join(clone, mentionsFolderName))).toBe(false);
  });

  test("refuses a file larger than 25 MB, and a secret past the first 2 MB (review of #716)", () => {
    write(join(vault, "Notes", "big.bin"), new Uint8Array(26 * 1024 * 1024));
    expect(errorOf(() => copyVaultFileToClone(vault, clone, "Notes/big.bin"))).toBe("file_not_downloadable");
    // The check before the copy scans 2 MB at most, so the copy scans the bytes that it writes.
    write(join(vault, "Notes", "log.txt"), `${"x".repeat(3 * 1024 * 1024)} ghp_0123456789abcdefghijklmnopqrstuvwxyzAB`);
    expect(errorOf(() => copyVaultFileToClone(vault, clone, "Notes/log.txt"))).toBe("file_not_downloadable");
  });

  test("refuses a file whose text holds a secret, as Telegram does when it sends a file", () => {
    write(join(vault, "Notes", "keys.txt"), "The key is ghp_0123456789abcdefghijklmnopqrstuvwxyzAB.");
    expect(errorOf(() => copyVaultFileToClone(vault, clone, "Notes/keys.txt"))).toBe("file_not_downloadable");
  });
});

describe("saveInClone", () => {
  test("saves a received file into the clone's mention folder, named by its content", () => {
    const saved = saveInClone(clone, "photo.jpg", new Uint8Array([1, 2, 3]));
    expect(saved).toMatch(/^\.mentions\/photo-[0-9a-f]{12}\.jpg$/);
    expect(new Uint8Array(readFileSync(join(clone, saved)))).toEqual(new Uint8Array([1, 2, 3]));
  });

  test("a failed write names only the file, since a system error holds the whole path", () => {
    // A file where the mention folder must go makes the folder fail.
    writeFileSync(join(clone, mentionsFolderName), "not a folder");
    let message = "";
    try {
      saveInClone(clone, "photo.jpg", new Uint8Array([1]));
    } catch (error) {
      message = isEvaError(error, "file_not_writable") ? error.message : String(error);
    }
    expect(message).toBe("Eva could not save photo.jpg for the chat.");
  });
});

describe("withCloneMentions", () => {
  test("puts the copy's name in place of the vault path, and adds a note with no vault path", () => {
    const text = withCloneMentions("Read @file:Projects/2026-01-01-0000-example-app/Meeting.md please.", vault, clone);
    expect(text).not.toContain("Projects/");
    expect(text).toMatch(
      /^Read @file:Meeting-[0-9a-f]{12}\.md please\.\n\n\[@file:Meeting-[0-9a-f]{12}\.md is the file \.mentions\/Meeting-[0-9a-f]{12}\.md\]$/,
    );
  });

  test("a file that is gone or refused gets its base name and a note that says why", () => {
    const text = withCloneMentions("Read @file:Notes/Gone.md", vault, clone);
    expect(text).toBe(
      "Read @file:Gone.md\n\n[@file:Gone.md: Eva could not give this file to the chat. Gone.md does not exist.]",
    );
  });

  test("two mentions with the same base name each keep their own note (review of #716)", () => {
    write(join(vault, "A", "x.md"), "Shared.");
    write(join(vault, "B", "x.md"), "ghp_0123456789abcdefghijklmnopqrstuvwxyzAB");
    const text = withCloneMentions("See @file:A/x.md and @file:B/x.md", vault, clone);
    expect(text).toMatch(/is the file \.mentions\/x-[0-9a-f]{12}\.md\]/);
    expect(text).toContain("[@file:x.md: Eva could not give this file to the chat. x.md holds a secret");
  });

  test("leaves a text with no file mention as it is, and drops a project note's vault folder", () => {
    expect(withCloneMentions("Plain text.", vault, clone)).toBe("Plain text.");
    // A project mention would name a vault folder, so the chat gets the bare token only.
    expect(withCloneMentions("See @project:example-app", vault, clone)).toBe("See @project:example-app");
  });
});

describe("checkMentions", () => {
  test("passes a text whose files can be copied, and names the first one that cannot", () => {
    expect(() => checkMentions(vault, "Read @file:Projects/2026-01-01-0000-example-app/Meeting.md")).not.toThrow();
    expect(errorOf(() => checkMentions(vault, "Read @file:Notes/Gone.md"))).toBe("file_not_found");
  });
});

describe("withFolderMentions (#753)", () => {
  const coach = (): string => join(vault, "Projects", "2026-01-02-0000-coach");

  beforeEach(() => {
    write(join(coach(), "AGENTS.md"), "# Coach");
    write(join(coach(), "log.md"), "Ran 5 km.");
    write(join(vault, "Notes", "plan.md"), "Run three times a week.");
  });

  test("copies a file from outside the project folder into the chat's own mention folder", () => {
    const text = withFolderMentions("Use @file:Notes/plan.md today.", vault, coach(), "s1");
    expect(text).not.toContain("Notes/");
    expect(text).toMatch(
      /^Use @file:plan-[0-9a-f]{12}\.md today\.\n\n\[@file:plan-[0-9a-f]{12}\.md is the file \.mentions\/s1\/plan-[0-9a-f]{12}\.md\]$/,
    );
    const [copy] = readdirSync(join(coach(), mentionsFolderName, "s1"));
    expect(readFileSync(join(coach(), mentionsFolderName, "s1", copy!), "utf8")).toBe("Run three times a week.");
  });

  test("names a file inside the project folder by its path from the folder, with no copy", () => {
    const text = withFolderMentions("Read @file:Projects/2026-01-02-0000-coach/log.md", vault, coach(), "s1");
    expect(text).toBe("Read @file:log.md");
    expect(existsSync(join(coach(), mentionsFolderName))).toBe(false);
  });

  test("a secret file gets no copy, and a note that says why with no vault path", () => {
    write(join(vault, "Notes", "keys.txt"), "The key is ghp_0123456789abcdefghijklmnopqrstuvwxyzAB.");
    const text = withFolderMentions("Use @file:Notes/keys.txt", vault, coach(), "s1");
    expect(text).toBe(
      "Use @file:keys.txt\n\n[@file:keys.txt: Eva could not give this file to the chat. keys.txt holds a secret, so Eva does not send it.]",
    );
    expect(existsSync(join(coach(), mentionsFolderName))).toBe(false);
  });

  test("removeFolderMentions removes the chat's copies, and the mention folder once it is empty", () => {
    withFolderMentions("Use @file:Notes/plan.md", vault, coach(), "s1");
    withFolderMentions("Use @file:Notes/plan.md", vault, coach(), "s2");
    removeFolderMentions(coach(), "s1");
    expect(readdirSync(join(coach(), mentionsFolderName))).toEqual(["s2"]);
    removeFolderMentions(coach(), "s2");
    expect(existsSync(join(coach(), mentionsFolderName))).toBe(false);
    // A chat with no copies changes nothing.
    expect(() => removeFolderMentions(coach(), "s3")).not.toThrow();
    // A removal that fails never throws: the turn must still save the vault.
    write(join(coach(), mentionsFolderName), "A note of the person's, named like the folder.");
    expect(() => removeFolderMentions(coach(), "s1")).not.toThrow();
  });
});

describe("a mention folder that is not a plain folder (#1150)", () => {
  const coach = (): string => join(vault, "Projects", "2026-01-02-0000-coach");
  const outside = (): string => join(vault, "Notes", "kept");

  /** A link that a system without the right cannot make, such as Windows with no developer mode, skips its test. */
  function link(target: string, path: string, kind: "junction" | "file" = "junction"): boolean {
    try {
      symlinkSync(target, path, kind);
      return true;
    } catch {
      return false;
    }
  }

  beforeEach(() => {
    write(join(coach(), "AGENTS.md"), "# Coach");
    write(join(vault, "Notes", "plan.md"), "Run three times a week.");
    write(join(outside(), "s1", "own.md"), "The person's note.");
  });

  const outsideFiles = (): string[] => readdirSync(outside(), { recursive: true }).map(String).sort();

  test("a clone chat writes nothing through a link at the mention folder", () => {
    if (!link(outside(), join(clone, mentionsFolderName))) return;
    const text = withCloneMentions("Read @file:Notes/plan.md", vault, clone);
    expect(text).toContain("Eva could not give this file to the chat.");
    expect(text).not.toContain(vault);
    expect(errorOf(() => saveInClone(clone, "photo.jpg", new Uint8Array([1])))).toBe("file_not_writable");
    expect(outsideFiles()).toEqual(["s1", join("s1", "own.md")]);
  });

  test("a clone chat writes nothing through a link at the copy's own name", () => {
    const name = basename(saveInClone(clone, "photo.jpg", new Uint8Array([1])));
    const target = join(outside(), "s1", "own.md");
    rmSync(join(clone, mentionsFolderName, name));
    if (!link(target, join(clone, mentionsFolderName, name), "file")) return;
    saveInClone(clone, "photo.jpg", new Uint8Array([1]));
    expect(readFileSync(target, "utf8")).toBe("The person's note.");
    expect(new Uint8Array(readFileSync(join(clone, mentionsFolderName, name)))).toEqual(new Uint8Array([1]));
  });

  test("a project-folder chat writes and removes nothing through a link at the mention folder", () => {
    if (!link(outside(), join(coach(), mentionsFolderName))) return;
    const text = withFolderMentions("Use @file:Notes/plan.md", vault, coach(), "s2");
    expect(text).toContain("Eva could not give this file to the chat.");
    removeFolderMentions(coach(), "s1");
    clearFolderMentions(coach());
    expect(outsideFiles()).toEqual(["s1", join("s1", "own.md")]);
  });

  test("a project-folder chat writes and removes nothing through a link at its own subfolder", () => {
    mkdirSync(join(coach(), mentionsFolderName));
    if (!link(join(outside(), "s1"), join(coach(), mentionsFolderName, "s1"))) return;
    const text = withFolderMentions("Use @file:Notes/plan.md", vault, coach(), "s1");
    expect(text).toContain("Eva could not give this file to the chat.");
    removeFolderMentions(coach(), "s1");
    clearFolderMentions(coach());
    expect(outsideFiles()).toEqual(["s1", join("s1", "own.md")]);
  });

  test("the removals do not follow a link inside the chat's subfolder", () => {
    mkdirSync(join(coach(), mentionsFolderName, "s1"), { recursive: true });
    if (!link(outside(), join(coach(), mentionsFolderName, "s1", "link"))) return;
    removeFolderMentions(coach(), "s1");
    mkdirSync(join(coach(), mentionsFolderName, "s1"), { recursive: true });
    if (!link(outside(), join(coach(), mentionsFolderName, "s1", "link"))) return;
    clearFolderMentions(coach());
    expect(outsideFiles()).toEqual(["s1", join("s1", "own.md")]);
  });

  test("a file at the chat's subfolder gets no copy", () => {
    write(join(coach(), mentionsFolderName, "s1"), "A file, not a folder.");
    const text = withFolderMentions("Use @file:Notes/plan.md", vault, coach(), "s1");
    expect(text).toContain("Eva could not give this file to the chat.");
    expect(readFileSync(join(coach(), mentionsFolderName, "s1"), "utf8")).toBe("A file, not a folder.");
  });

  test("a copy into another clone writes nothing through a link at its mention folder", () => {
    saveInClone(clone, "photo.jpg", new Uint8Array([1]));
    const other = join(folder, "clone-1");
    mkdirSync(other);
    if (!link(outside(), join(other, mentionsFolderName))) return;
    copyGivenFiles(clone, other);
    expect(outsideFiles()).toEqual(["s1", join("s1", "own.md")]);
  });
});
