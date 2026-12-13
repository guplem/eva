import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pagePlaces, recentPlaceCount } from "../../../../src/core/pages/page-places.ts";
import { savePage } from "../../../../src/core/pages/saved-pages.ts";

let folder: string;
let vault: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-page-places-"));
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

const page = "<!doctype html><p>Hi</p>";
const project = "Projects/2026-01-02-0304-example-app";

/** Saves a new page in a folder at a minute of the day, so the order of the saves is known. */
function saveIn(name: string, target: string, minute: number): void {
  mkdirSync(join(vault, target), { recursive: true });
  write(`.eva/scratch/${name}.html`, page);
  savePage(vault, `.eva/scratch/${name}.html`, target, new Date(Date.UTC(2026, 9, 14, 10, minute)));
}

describe("pagePlaces", () => {
  test("a vault with no saves suggests only the folders that it is given", () => {
    write(".eva/scratch/chart.html", page);
    mkdirSync(join(vault, project), { recursive: true });
    mkdirSync(join(vault, "Notes"));
    expect(
      pagePlaces(vault, ".eva/scratch/chart.html", { path: project, title: "Example app" }, [{ path: "Notes" }]),
    ).toEqual({
      current: null,
      project: { path: project, title: "Example app" },
      recent: [],
      favorites: [{ path: "Notes" }],
    });
  });

  test("the recent folders are the folders of the last saves, newest first, each once", () => {
    saveIn("first", "Notes", 1);
    saveIn("second", "Health/Charts", 2);
    saveIn("third", "Notes", 3);
    write(".eva/scratch/chart.html", page);
    expect(pagePlaces(vault, ".eva/scratch/chart.html", null, []).recent).toEqual(["Notes", "Health/Charts"]);
  });

  test("the current folder is the folder of the older version of the page", () => {
    saveIn("chart", "Notes", 1);
    write(".eva/scratch/chart.html", "<p>new</p>");
    expect(pagePlaces(vault, ".eva/scratch/chart.html", null, []).current).toBe("Notes");
    expect(pagePlaces(vault, ".eva/scratch/other.html", null, []).current).toBeNull();
    expect(pagePlaces(vault, "Notes/chart.html", null, []).current).toBeNull();
  });

  test("a page that the person moved away has no current folder", () => {
    saveIn("chart", "Notes", 1);
    mkdirSync(join(vault, "Archive"));
    renameSync(join(vault, "Notes", "chart.html"), join(vault, "Archive", "chart.html"));
    write(".eva/scratch/chart.html", "<p>new</p>");
    expect(pagePlaces(vault, ".eva/scratch/chart.html", null, []).current).toBeNull();
  });

  test("a page that changed since its save has no current folder: Save would refuse it there", () => {
    saveIn("chart", "Notes", 1);
    write("Notes/chart.html", "<p>my own edit</p>");
    write(".eva/scratch/chart.html", "<p>new</p>");
    expect(pagePlaces(vault, ".eva/scratch/chart.html", null, []).current).toBeNull();
  });

  test("a record with no time that Eva can read comes after the records with a time", () => {
    mkdirSync(join(vault, "Old"));
    write(".eva/pages/a.html.json", JSON.stringify({ version: 1, path: "Old/a.html", savedAt: "last week" }));
    saveIn("b", "Notes", 1);
    expect(pagePlaces(vault, ".eva/scratch/chart.html", null, []).recent).toEqual(["Notes", "Old"]);
  });

  test("reads a bounded part of a pages folder that an agent filled", () => {
    saveIn("kept", "Notes", 1);
    // Deeper than Eva goes: a record there is not read.
    const deep = `.eva/pages/${"d/".repeat(9)}`;
    mkdirSync(join(vault, "Deep"));
    write(`${deep}x.html.json`, JSON.stringify({ version: 1, path: "Deep/x.html", savedAt: "2027-01-01T00:00:00Z" }));
    expect(pagePlaces(vault, ".eva/scratch/chart.html", null, []).recent).toEqual(["Notes"]);
    // More entries than Eva reads: she stops in the folder, so she may not reach the record.
    for (let index = 0; index < 2001; index += 1)
      writeFileSync(join(vault, ".eva", "pages", `a${String(index)}.txt`), "");
    const { recent } = pagePlaces(vault, ".eva/scratch/chart.html", null, []);
    expect(recent.every((place) => place === "Notes")).toBe(true);
  });

  test.skipIf(process.platform === "win32")("never follows a link in place of the pages folder", () => {
    mkdirSync(join(vault, "Notes"));
    write("Elsewhere/a.html.json", JSON.stringify({ version: 1, path: "Notes/a.html", savedAt: "" }));
    mkdirSync(join(vault, ".eva"));
    symlinkSync(join(vault, "Elsewhere"), join(vault, ".eva", "pages"));
    expect(pagePlaces(vault, ".eva/scratch/chart.html", null, []).recent).toEqual([]);
  });

  test("shows at most 5 recent folders", () => {
    for (let index = 0; index < recentPlaceCount + 2; index += 1)
      saveIn(`p${String(index)}`, `F${String(index)}`, index);
    expect(pagePlaces(vault, ".eva/scratch/chart.html", null, []).recent).toEqual(["F6", "F5", "F4", "F3", "F2"]);
  });

  test("drops each folder that Save would refuse now: a folder that is gone, a clone, Eva's folder and a file", () => {
    saveIn("gone", "Old", 1);
    rmSync(join(vault, "Old"), { recursive: true });
    write("Notes/plan.md", "# Plan");
    mkdirSync(join(vault, project, "repos", "clone-1", "app"), { recursive: true });
    // A record that an agent wrote: its folder is Eva's own.
    write(".eva/pages/bad.html.json", JSON.stringify({ version: 1, path: ".eva/skills/bad.html", savedAt: "" }));
    write(".eva/pages/broken.json", "{");
    const places = pagePlaces(vault, ".eva/scratch/chart.html", { path: `${project}/repos/clone-1/app` }, [
      { path: "Notes/plan.md" },
      { path: ".eva/skills" },
      { path: "Missing" },
      { path: "Notes" },
    ]);
    expect(places).toEqual({ current: null, project: null, recent: [], favorites: [{ path: "Notes" }] });
  });

  test("a vault that is gone suggests nothing, and never throws", () => {
    expect(pagePlaces(join(folder, "none"), ".eva/scratch/chart.html", { path: project }, [])).toEqual({
      current: null,
      project: null,
      recent: [],
      favorites: [],
    });
  });
});
