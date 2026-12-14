import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { resolveShownPage } from "../../../../src/core/pages/chat-pages.ts";
import { maxPageBytes } from "../../../../src/core/pages/page-entries.ts";
import { removeSavedPage, savePage, writeProblem } from "../../../../src/core/pages/saved-pages.ts";
import { EvaError } from "../../../../src/shared/errors.ts";

let folder: string;
let vault: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-saved-pages-"));
  vault = join(folder, "vault");
  mkdirSync(vault, { recursive: true });
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function write(path: string, text: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), text);
}

const page = "<!doctype html><title>Chart</title><p>Hi</p>";

function codeOf(action: () => unknown): string | null {
  try {
    action();
    return null;
  } catch (error) {
    return error instanceof EvaError ? error.code : "other";
  }
}

describe("savePage", () => {
  test("moves a scratch page to .eva/pages, and the old marker shows the saved file", () => {
    write(".eva/scratch/chart.html", page);
    expect(savePage(vault, ".eva/scratch/chart.html")).toBe(".eva/pages/chart.html");
    expect(readFileSync(join(vault, ".eva", "pages", "chart.html"), "utf8")).toBe(page);
    expect(existsSync(join(vault, ".eva", "scratch", "chart.html"))).toBe(false);
    expect(resolveShownPage(vault, ".eva/scratch/chart.html")).toMatchObject({
      state: "ready",
      relativePath: ".eva/pages/chart.html",
      kept: "saved",
    });
  });

  test("does nothing more for a page that is already saved or kept in the notes", () => {
    write(".eva/pages/chart.html", page);
    write("Notes/plan.html", page);
    expect(savePage(vault, ".eva/scratch/chart.html")).toBe(".eva/pages/chart.html");
    expect(savePage(vault, ".eva/pages/chart.html")).toBe(".eva/pages/chart.html");
    expect(savePage(vault, "Notes/plan.html")).toBe("Notes/plan.html");
    expect(existsSync(join(vault, ".eva", "pages", "plan.html"))).toBe(false);
  });

  test("refuses a page that is gone, and one that holds a secret, which the sync would leave out", () => {
    expect(codeOf(() => savePage(vault, ".eva/scratch/old.html"))).toBe("file_not_found");
    write(".eva/scratch/keys.html", "<p>ghp_abcdefghijklmnopqrstuvwxyz0123456789</p>");
    let reason = "";
    try {
      savePage(vault, ".eva/scratch/keys.html");
    } catch (error) {
      reason = error instanceof Error ? error.message : "";
    }
    expect(reason).toContain("holds a secret");
    expect(existsSync(join(vault, ".eva", "pages", "keys.html"))).toBe(false);
  });

  test.skipIf(process.platform === "win32")("refuses a pages folder that is a link to another folder", () => {
    write(".eva/scratch/chart.html", page);
    mkdirSync(join(vault, "Notes"), { recursive: true });
    symlinkSync(join(vault, "Notes"), join(vault, ".eva", "pages"));
    expect(codeOf(() => savePage(vault, ".eva/scratch/chart.html"))).toBe("file_not_writable");
    expect(existsSync(join(vault, "Notes", "chart.html"))).toBe(false);
    expect(existsSync(join(vault, ".eva", "scratch", "chart.html"))).toBe(true);
  });
});

/** Every entry under the test folder, with its kind and the bytes of a file, so a test sees that a refusal changed nothing. */
function snapshot(): string[] {
  const entries: string[] = [];
  const walk = (path: string): void => {
    const stats = lstatSync(path);
    const shown = relative(folder, path);
    if (stats.isSymbolicLink()) entries.push(`${shown} -> ${readlinkSync(path)}`);
    else if (stats.isDirectory()) {
      entries.push(`${shown}/`);
      for (const name of readdirSync(path).sort()) walk(join(path, name));
    } else entries.push(`${shown} = ${readFileSync(path, "utf8")}`);
  };
  walk(folder);
  return entries;
}

/** The code of the refusal, after a check that the refusal changed nothing on disk. */
function refusalOf(action: () => unknown): string | null {
  const before = snapshot();
  const code = codeOf(action);
  expect(snapshot()).toEqual(before);
  return code;
}

describe("savePage never reaches a note through a link (#1130)", () => {
  test.skipIf(process.platform === "win32")(
    "a scratch folder that is a link to a notes folder: the saved marker shows no page, and Save changes nothing",
    () => {
      write("Notes/important.html", page);
      mkdirSync(join(vault, ".eva", "scratch"), { recursive: true });
      symlinkSync(join(vault, "Notes"), join(vault, ".eva", "scratch", "sub"));
      expect(resolveShownPage(vault, ".eva/pages/sub/important.html").state).toBe("gone");
      expect(refusalOf(() => savePage(vault, ".eva/pages/sub/important.html"))).toBe("file_not_found");
      expect(existsSync(join(vault, "Notes", "important.html"))).toBe(true);
    },
  );

  test.skipIf(process.platform === "win32")(
    "a scratch file that is a link to a note: the saved marker shows no page, and Save changes nothing",
    () => {
      write("Notes/b.html", page);
      mkdirSync(join(vault, ".eva", "scratch"), { recursive: true });
      symlinkSync(join(vault, "Notes", "b.html"), join(vault, ".eva", "scratch", "x.html"));
      expect(resolveShownPage(vault, ".eva/pages/x.html").state).toBe("gone");
      expect(refusalOf(() => savePage(vault, ".eva/pages/x.html"))).toBe("file_not_found");
      expect(existsSync(join(vault, "Notes", "b.html"))).toBe(true);
    },
  );

  test.skipIf(process.platform === "win32")(
    "a saved file that is a link is no saved page, and Remove takes the link only",
    () => {
      write("Notes/b.html", page);
      mkdirSync(join(vault, ".eva", "pages"), { recursive: true });
      symlinkSync(join(vault, "Notes", "b.html"), join(vault, ".eva", "pages", "x.html"));
      expect(resolveShownPage(vault, ".eva/scratch/x.html")).toMatchObject({
        state: "refused",
        saved: ".eva/pages/x.html",
      });
      expect(removeSavedPage(vault, ".eva/scratch/x.html")).toBe(".eva/pages/x.html");
      expect(existsSync(join(vault, "Notes", "b.html"))).toBe(true);
    },
  );
});

describe("the old Scratch folder and .eva/scratch share one name space", () => {
  test("a page of one replaces the saved page of the same name from the other: a name is one page", () => {
    write("Scratch/chart.html", "<p>old folder</p>");
    expect(savePage(vault, "Scratch/chart.html")).toBe(".eva/pages/chart.html");
    write(".eva/scratch/chart.html", "<p>new folder</p>");
    expect(savePage(vault, ".eva/scratch/chart.html")).toBe(".eva/pages/chart.html");
    expect(readFileSync(join(vault, ".eva", "pages", "chart.html"), "utf8")).toBe("<p>new folder</p>");
    expect(resolveShownPage(vault, "Scratch/chart.html")).toMatchObject({ relativePath: ".eva/pages/chart.html" });
  });
});

describe("savePage and names", () => {
  test("names the saved file by the real path of the page, also through `..` parts, and the marker finds it", () => {
    write(".eva/scratch/sub/x.html", page);
    write(".eva/scratch/chart.html", page);
    write("Notes/plan.md", "# Plan");
    expect(savePage(vault, ".eva/scratch/sub/../chart.html")).toBe(".eva/pages/chart.html");
    expect(resolveShownPage(vault, ".eva/scratch/sub/../chart.html")).toMatchObject({ kept: "saved" });
    expect(savePage(vault, "Notes/../.eva/scratch//sub/./x.html")).toBe(".eva/pages/sub/x.html");
    expect(resolveShownPage(vault, ".eva/scratch/sub/x.html")).toMatchObject({ kept: "saved" });
    expect(removeSavedPage(vault, "Notes/../.eva/scratch/sub/x.html")).toBe(".eva/pages/sub/x.html");
  });

  test.skipIf(process.platform === "win32")(
    "refuses a scratch entry that is a link, so it never deletes another page, and changes nothing",
    () => {
      write(".eva/scratch/b.html", page);
      write("Notes/plan.md", "# Plan");
      symlinkSync(join(vault, ".eva", "scratch", "b.html"), join(vault, ".eva", "scratch", "a.html"));
      symlinkSync(join(vault, ".eva", "scratch", "b.html"), join(vault, "Notes", "into.html"));
      expect(refusalOf(() => savePage(vault, ".eva/scratch/a.html"))).toBe("file_not_writable");
      expect(refusalOf(() => savePage(vault, "Notes/into.html"))).toBe("file_not_writable");
    },
  );

  test.skipIf(process.platform === "win32")("saves through a folder link into scratch by the real name", () => {
    write(".eva/scratch/sub/x.html", page);
    mkdirSync(join(vault, "Notes"), { recursive: true });
    symlinkSync(join(vault, ".eva", "scratch", "sub"), join(vault, "Notes", "door"));
    expect(savePage(vault, "Notes/door/x.html")).toBe(".eva/pages/sub/x.html");
    expect(resolveShownPage(vault, "Notes/door/x.html")).toMatchObject({ relativePath: ".eva/pages/sub/x.html" });
  });

  test.skipIf(process.platform === "win32")(
    "checks each folder before it makes one: a link in .eva/pages, or .eva/pages as a link, makes nothing outside",
    () => {
      write(".eva/scratch/a/sub/x.html", page);
      mkdirSync(join(folder, "outside"), { recursive: true });
      mkdirSync(join(vault, ".eva", "pages"), { recursive: true });
      symlinkSync(join(folder, "outside"), join(vault, ".eva", "pages", "a"));
      expect(refusalOf(() => savePage(vault, ".eva/scratch/a/sub/x.html"))).toBe("file_not_writable");
      expect(existsSync(join(folder, "outside", "sub"))).toBe(false);
      rmSync(join(vault, ".eva", "pages"), { recursive: true });
      symlinkSync(join(folder, "outside"), join(vault, ".eva", "pages"));
      expect(refusalOf(() => savePage(vault, ".eva/scratch/a/sub/x.html"))).toBe("file_not_writable");
      expect(refusalOf(() => removeSavedPage(vault, ".eva/scratch/a/sub/x.html"))).toBe("file_not_writable");
    },
  );

  test.skipIf(process.platform !== "win32")(
    "takes the case on disk on Windows, where a folder of another case is the same folder",
    () => {
      write(".eva/scratch/report/x.html", page);
      mkdirSync(join(vault, ".eva", "pages", "Report"), { recursive: true });
      expect(savePage(vault, ".EVA/Scratch/Report/X.html")).toBe(".eva/pages/report/x.html");
      expect(resolveShownPage(vault, ".eva/scratch/REPORT/x.html")).toMatchObject({ kept: "saved" });
      expect(removeSavedPage(vault, ".eva/scratch/Report/x.html")).toBe(".eva/pages/report/x.html");
    },
  );

  test("keeps a page of a scratch subfolder in the same subfolder of .eva/pages", () => {
    write(".eva/scratch/a/chart.html", page);
    write(".eva/scratch/b/chart.html", "<p>b</p>");
    expect(savePage(vault, ".eva/scratch/a/chart.html")).toBe(".eva/pages/a/chart.html");
    expect(resolveShownPage(vault, ".eva/scratch/b/chart.html")).toMatchObject({ kept: "temporary" });
    expect(savePage(vault, ".eva/scratch/b/chart.html")).toBe(".eva/pages/b/chart.html");
    expect(readFileSync(join(vault, ".eva", "pages", "a", "chart.html"), "utf8")).toBe(page);
    expect(readFileSync(join(vault, ".eva", "pages", "b", "chart.html"), "utf8")).toBe("<p>b</p>");
  });

  test("replaces an older saved page of the same name: the new page is the newest version", () => {
    write(".eva/pages/sales.html", "<p>old</p>");
    write(".eva/scratch/sales.html", "<p>new</p>");
    expect(resolveShownPage(vault, ".eva/scratch/sales.html")).toMatchObject({ kept: "temporary" });
    expect(savePage(vault, ".eva/scratch/sales.html")).toBe(".eva/pages/sales.html");
    expect(readFileSync(join(vault, ".eva", "pages", "sales.html"), "utf8")).toBe("<p>new</p>");
    expect(existsSync(join(vault, ".eva", "scratch", "sales.html"))).toBe(false);
  });

  test.skipIf(process.platform === "win32")("never writes over a link or a folder in .eva/pages", () => {
    write(".eva/scratch/chart.html", page);
    write(".eva/scratch/plan.html", page);
    mkdirSync(join(vault, ".eva", "pages", "plan.html"), { recursive: true });
    // A link that leads out of Eva's folder: Save must not write through it.
    symlinkSync(join(vault, "outside.html"), join(vault, ".eva", "pages", "chart.html"));
    expect(codeOf(() => savePage(vault, ".eva/scratch/chart.html"))).toBe("file_not_writable");
    expect(codeOf(() => savePage(vault, ".eva/scratch/plan.html"))).toBe("file_not_writable");
    expect(existsSync(join(vault, ".eva", "scratch", "chart.html"))).toBe(true);
    expect(existsSync(join(vault, "outside.html"))).toBe(false);
  });

  test.skipIf(process.platform === "win32")("refuses a subfolder of .eva/pages that is a link", () => {
    write(".eva/scratch/a/chart.html", page);
    mkdirSync(join(vault, "Notes"), { recursive: true });
    mkdirSync(join(vault, ".eva", "pages"), { recursive: true });
    symlinkSync(join(vault, "Notes"), join(vault, ".eva", "pages", "a"));
    expect(codeOf(() => savePage(vault, ".eva/scratch/a/chart.html"))).toBe("file_not_writable");
    expect(existsSync(join(vault, "Notes", "chart.html"))).toBe(false);
  });

  test("refuses a file in the place of the pages folder", () => {
    write(".eva/scratch/chart.html", page);
    write(".eva/pages", "not a folder");
    expect(codeOf(() => savePage(vault, ".eva/scratch/chart.html"))).toBe("file_not_writable");
    expect(existsSync(join(vault, ".eva", "scratch", "chart.html"))).toBe(true);
  });
});

describe("writeProblem", () => {
  test("names the cause of a failed write, so a full disk is not a missing permission", () => {
    const failure = (code: string): Error => Object.assign(new Error(code), { code });
    expect(writeProblem(failure("EACCES"))).toBe("Eva has no permission to write there");
    expect(writeProblem(failure("ENOSPC"))).toBe("the disk is full");
    expect(writeProblem(failure("EROFS"))).toBe("the disk takes no writes");
    expect(writeProblem(failure("ENOTSUP"))).toBe("the file system answered ENOTSUP");
    expect(writeProblem("odd")).toBe("the file system answered unknown");
  });
});

describe("removeSavedPage", () => {
  test("deletes a saved page, and the old marker then finds no page", () => {
    write(".eva/pages/chart.html", page);
    expect(removeSavedPage(vault, ".eva/scratch/chart.html")).toBe(".eva/pages/chart.html");
    expect(existsSync(join(vault, ".eva", "pages", "chart.html"))).toBe(false);
    expect(resolveShownPage(vault, ".eva/scratch/chart.html").state).toBe("gone");
  });

  test("removes a saved page that Eva does not show any more, such as one with a secret or above 2 MB", () => {
    write(".eva/pages/keys.html", "<p>ghp_abcdefghijklmnopqrstuvwxyz0123456789</p>");
    write(".eva/pages/big.html", "x".repeat(maxPageBytes + 1));
    expect(removeSavedPage(vault, ".eva/scratch/keys.html")).toBe(".eva/pages/keys.html");
    expect(removeSavedPage(vault, ".eva/pages/big.html")).toBe(".eva/pages/big.html");
    expect(existsSync(join(vault, ".eva", "pages", "keys.html"))).toBe(false);
    expect(existsSync(join(vault, ".eva", "pages", "big.html"))).toBe(false);
  });

  test("removes only a saved page, never a scratch page or a note", () => {
    write(".eva/scratch/chart.html", page);
    write("Notes/plan.html", page);
    write(".eva/pages/folder/inside.html", page);
    expect(codeOf(() => removeSavedPage(vault, ".eva/scratch/chart.html"))).toBe("file_not_found");
    expect(existsSync(join(vault, ".eva", "scratch", "chart.html"))).toBe(true);
    expect(codeOf(() => removeSavedPage(vault, "Notes/plan.html"))).toBe("file_not_writable");
    expect(existsSync(join(vault, "Notes", "plan.html"))).toBe(true);
    expect(codeOf(() => removeSavedPage(vault, ".eva/pages/folder"))).toBe("file_not_writable");
    expect(codeOf(() => removeSavedPage(vault, ".eva/pages/none.html"))).toBe("file_not_found");
  });

  test.skipIf(process.platform === "win32")("removes a link in .eva/pages, never the file that it names", () => {
    write("Notes/plan.html", page);
    mkdirSync(join(vault, ".eva", "pages"), { recursive: true });
    symlinkSync(join(vault, "Notes", "plan.html"), join(vault, ".eva", "pages", "plan.html"));
    expect(removeSavedPage(vault, ".eva/pages/plan.html")).toBe(".eva/pages/plan.html");
    expect(existsSync(join(vault, "Notes", "plan.html"))).toBe(true);
  });
});

const savedAt = new Date("2026-10-14T10:30:00Z");

function recordOf(name: string): unknown {
  return JSON.parse(readFileSync(join(vault, ".eva", "pages", `${name}.json`), "utf8"));
}

describe("savePage in a folder that the person chose (#1379)", () => {
  test("writes the page there, keeps a record, and each old marker shows the file as a note", () => {
    write(".eva/scratch/charts/q3.html", page);
    mkdirSync(join(vault, "Projects", "2026-01-02-0304-example-app"), { recursive: true });
    const folder = "Projects/2026-01-02-0304-example-app";
    expect(savePage(vault, ".eva/scratch/charts/q3.html", folder, savedAt)).toBe(`${folder}/q3.html`);
    expect(readFileSync(join(vault, folder, "q3.html"), "utf8")).toBe(page);
    expect(existsSync(join(vault, ".eva", "scratch", "charts", "q3.html"))).toBe(false);
    expect(recordOf("charts/q3.html")).toEqual({
      version: 1,
      path: `${folder}/q3.html`,
      savedAt: "2026-10-14T10:30:00.000Z",
      sha256: createHash("sha256").update(page).digest("hex"),
    });
    expect(resolveShownPage(vault, ".eva/scratch/charts/q3.html")).toMatchObject({
      state: "ready",
      relativePath: `${folder}/q3.html`,
      kept: "note",
    });
  });

  test("the folder .eva/pages saves as before, and takes the record of an older place away", () => {
    write(".eva/scratch/chart.html", page);
    mkdirSync(join(vault, "Notes"));
    savePage(vault, ".eva/scratch/chart.html", "Notes", savedAt);
    write(".eva/scratch/chart.html", "<p>new</p>");
    expect(savePage(vault, ".eva/scratch/chart.html", ".eva/pages", savedAt)).toBe(".eva/pages/chart.html");
    expect(existsSync(join(vault, ".eva", "pages", "chart.html.json"))).toBe(false);
    // Save never deletes in a folder of the person.
    expect(readFileSync(join(vault, "Notes", "chart.html"), "utf8")).toBe(page);
    expect(resolveShownPage(vault, ".eva/scratch/chart.html")).toMatchObject({ kept: "saved" });
  });

  test("a new version replaces the older version in the chosen folder, also with no folder, as Pin saves", () => {
    mkdirSync(join(vault, "Notes"));
    write(".eva/scratch/chart.html", page);
    savePage(vault, ".eva/scratch/chart.html", "Notes", savedAt);
    write(".eva/scratch/chart.html", "<p>second</p>");
    expect(resolveShownPage(vault, ".eva/scratch/chart.html")).toMatchObject({ kept: "temporary" });
    expect(savePage(vault, ".eva/scratch/chart.html", "Notes", savedAt)).toBe("Notes/chart.html");
    write(".eva/scratch/chart.html", "<p>third</p>");
    expect(savePage(vault, ".eva/scratch/chart.html", undefined, savedAt)).toBe("Notes/chart.html");
    expect(readFileSync(join(vault, "Notes", "chart.html"), "utf8")).toBe("<p>third</p>");
    expect(existsSync(join(vault, ".eva", "pages", "chart.html"))).toBe(false);
  });

  test("a save to a chosen folder takes the older copy in .eva/pages away, so the name has one place", () => {
    mkdirSync(join(vault, "Notes"));
    write(".eva/pages/chart.html", "<p>old</p>");
    write(".eva/scratch/chart.html", page);
    expect(savePage(vault, ".eva/scratch/chart.html", "Notes", savedAt)).toBe("Notes/chart.html");
    expect(existsSync(join(vault, ".eva", "pages", "chart.html"))).toBe(false);
    expect(resolveShownPage(vault, ".eva/scratch/chart.html")).toMatchObject({ relativePath: "Notes/chart.html" });
  });

  test("never writes over another file of the person, and the refusal changes nothing", () => {
    write(".eva/scratch/chart.html", page);
    write("Notes/chart.html", "<p>my own note</p>");
    expect(refusalOf(() => savePage(vault, ".eva/scratch/chart.html", "Notes", savedAt))).toBe("file_not_writable");
    // A record alone gives no right to replace the file: with no hash, and with the hash of other bytes.
    const record = { version: 1, path: "Notes/chart.html", savedAt: "" };
    write(".eva/pages/chart.html.json", JSON.stringify(record));
    expect(refusalOf(() => savePage(vault, ".eva/scratch/chart.html", "Notes", savedAt))).toBe("file_not_writable");
    write(".eva/pages/chart.html.json", JSON.stringify({ ...record, sha256: "0".repeat(64) }));
    expect(refusalOf(() => savePage(vault, ".eva/scratch/chart.html", "Notes", savedAt))).toBe("file_not_writable");
  });

  test("a record that outlived its page never leads Save or Pin over a new file of the person", () => {
    mkdirSync(join(vault, "Notes"));
    write(".eva/scratch/chart.html", page);
    savePage(vault, ".eva/scratch/chart.html", "Notes", savedAt);
    // The person moves the page away, and writes a file of their own with its name.
    rmSync(join(vault, "Notes", "chart.html"));
    write("Notes/chart.html", "<p>my own note</p>");
    write(".eva/scratch/chart.html", "<p>second</p>");
    expect(refusalOf(() => savePage(vault, ".eva/scratch/chart.html", "Notes", savedAt))).toBe("file_not_writable");
    // Pin saves with no folder: the page goes to Eva's own folder, and the note stays.
    expect(savePage(vault, ".eva/scratch/chart.html", undefined, savedAt)).toBe(".eva/pages/chart.html");
    expect(readFileSync(join(vault, "Notes", "chart.html"), "utf8")).toBe("<p>my own note</p>");
    expect(existsSync(join(vault, ".eva", "pages", "chart.html.json"))).toBe(false);
  });

  test("a page that changed in its folder since the save is not Save's to replace", () => {
    mkdirSync(join(vault, "Notes"));
    write(".eva/scratch/chart.html", page);
    savePage(vault, ".eva/scratch/chart.html", "Notes", savedAt);
    write("Notes/chart.html", "<p>edited in place</p>");
    write(".eva/scratch/chart.html", "<p>second</p>");
    expect(refusalOf(() => savePage(vault, ".eva/scratch/chart.html", "Notes", savedAt))).toBe("file_not_writable");
  });

  test("stops before the first write when the saved side of the name is no page", () => {
    mkdirSync(join(vault, "Notes"));
    write(".eva/scratch/chart.html", page);
    mkdirSync(join(vault, ".eva", "pages", "chart.html"), { recursive: true });
    expect(refusalOf(() => savePage(vault, ".eva/scratch/chart.html", "Notes", savedAt))).toBe("file_not_writable");
    write(".eva/scratch/steps.html", page);
    mkdirSync(join(vault, ".eva", "pages", "steps.html.json"));
    expect(refusalOf(() => savePage(vault, ".eva/scratch/steps.html", "Notes", savedAt))).toBe("file_not_writable");
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a folder that takes no write gives a refusal that names the cause",
    () => {
      mkdirSync(join(vault, "Locked"), { mode: 0o500 });
      write(".eva/scratch/chart.html", page);
      let reason = "";
      try {
        savePage(vault, ".eva/scratch/chart.html", "Locked", savedAt);
      } catch (error) {
        reason = error instanceof Error ? error.message : "";
      }
      chmodSync(join(vault, "Locked"), 0o700);
      expect(reason).toContain("Eva has no permission to write there");
      expect(existsSync(join(vault, ".eva", "scratch", "chart.html"))).toBe(true);
    },
  );

  test("Remove of a saved page takes a record beside it away, so the page does not come back", () => {
    write("Notes/chart.html", page);
    write(".eva/pages/chart.html", page);
    write(".eva/pages/chart.html.json", JSON.stringify({ version: 1, path: "Notes/chart.html", savedAt: "" }));
    expect(removeSavedPage(vault, ".eva/scratch/chart.html")).toBe(".eva/pages/chart.html");
    expect(resolveShownPage(vault, ".eva/scratch/chart.html").state).toBe("gone");
    expect(existsSync(join(vault, "Notes", "chart.html"))).toBe(true);
  });

  test("refuses a folder that the Files page cannot write in, and a folder that is gone", () => {
    write(".eva/scratch/chart.html", page);
    mkdirSync(join(vault, "Projects", "2026-01-02-0304-example-app", "repos", "clone-1", "app"), { recursive: true });
    mkdirSync(join(vault, ".eva", "skills"), { recursive: true });
    mkdirSync(join(vault, "Scratch"));
    mkdirSync(join(vault, ".git"));
    const clone = "Projects/2026-01-02-0304-example-app/repos/clone-1/app";
    for (const refused of [clone, ".eva/skills", ".eva/scratch", "Scratch", ".eva", ""])
      expect(refusalOf(() => savePage(vault, ".eva/scratch/chart.html", refused, savedAt))).toBe("file_not_writable");
    for (const missing of ["Nowhere", ".git", "../outside"])
      expect(refusalOf(() => savePage(vault, ".eva/scratch/chart.html", missing, savedAt))).toBe("file_not_found");
  });

  test("refuses a page with a secret for each folder", () => {
    mkdirSync(join(vault, "Notes"));
    write(".eva/scratch/keys.html", "<p>ghp_abcdefghijklmnopqrstuvwxyz0123456789</p>");
    expect(refusalOf(() => savePage(vault, ".eva/scratch/keys.html", "Notes", savedAt))).toBe("file_not_writable");
  });

  test.skipIf(process.platform === "win32")("a folder that is a link saves in the real folder", () => {
    write(".eva/scratch/chart.html", page);
    mkdirSync(join(vault, "Notes"));
    symlinkSync(join(vault, "Notes"), join(vault, "Shortcut"));
    expect(savePage(vault, ".eva/scratch/chart.html", "Shortcut", savedAt)).toBe("Notes/chart.html");
    symlinkSync(join(vault, ".eva"), join(vault, "Inside"));
    write(".eva/scratch/steps.html", page);
    expect(refusalOf(() => savePage(vault, ".eva/scratch/steps.html", "Inside/skills", savedAt))).not.toBeNull();
  });
});

describe("the record of a page in a chosen folder is never trusted (#1379)", () => {
  function record(name: string, value: unknown): void {
    write(`.eva/pages/${name}.json`, typeof value === "string" ? value : JSON.stringify(value));
  }

  test("a bad record shows the page as gone, and never throws", () => {
    write("Notes/chart.html", page);
    write("Notes/plan.md", "# Plan");
    write(".eva/skills/chart.html", page);
    const bad: unknown[] = [
      "{ not json",
      [],
      { version: 2, path: "Notes/chart.html" },
      { version: 1, path: 7 },
      { version: 1, path: "/Notes/chart.html" },
      { version: 1, path: "Notes/../Notes/chart.html" },
      { version: 1, path: "Notes\\chart.html" },
      { version: 1, path: ".eva/skills/chart.html" },
      { version: 1, path: "Notes/plan.md" },
      { version: 1, path: "Notes/missing/chart.html" },
      // A record holds one path, so a large file is no record.
      { version: 1, path: "Notes/chart.html", note: "x".repeat(5000) },
    ];
    for (const value of bad) {
      record("chart.html", value);
      expect(resolveShownPage(vault, ".eva/scratch/chart.html").state).toBe("gone");
    }
    record("chart.html", { version: 1, path: "Notes/chart.html" });
    expect(resolveShownPage(vault, ".eva/scratch/chart.html")).toMatchObject({ state: "ready", kept: "note" });
  });

  test("a record names only a file with the name of its page", () => {
    write("Notes/diary.html", page);
    record("chart.html", { version: 1, path: "Notes/diary.html" });
    expect(resolveShownPage(vault, ".eva/scratch/chart.html").state).toBe("gone");
  });

  test("the file in .eva/pages answers before a record, and a file that the person moved shows as gone", () => {
    mkdirSync(join(vault, "Notes"));
    write(".eva/scratch/chart.html", page);
    savePage(vault, ".eva/scratch/chart.html", "Notes", savedAt);
    rmSync(join(vault, "Notes", "chart.html"));
    expect(resolveShownPage(vault, ".eva/scratch/chart.html").state).toBe("gone");
    write(".eva/pages/chart.html", page);
    expect(resolveShownPage(vault, ".eva/scratch/chart.html")).toMatchObject({ kept: "saved" });
  });

  test.skipIf(process.platform === "win32")("a record never leads through a link", () => {
    write("Private/chart.html", page);
    symlinkSync(join(vault, "Private"), join(vault, "Notes"));
    record("chart.html", { version: 1, path: "Notes/chart.html" });
    expect(resolveShownPage(vault, ".eva/scratch/chart.html").state).toBe("gone");
  });
});
