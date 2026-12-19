import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  groupOfPath,
  maxThingFiles,
  nameOfPath,
  scanThings,
  type ThingScan,
} from "../../../../src/core/things/thing-scan.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-thing-scan-"));
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function put(path: string, text = ""): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), text);
}

const scan = (owner: "person" | "eva" = "person"): ThingScan =>
  scanThings({ vaultPath: vault, owner, zone: "Europe/Madrid", caseFolders: ["Life/Cases"] });

describe("the scan of the Thing files", () => {
  test("it finds the person's Things in the whole vault, in the order of their paths", () => {
    put("Life/Things/Water the plants.thing.md", "---\nid: a\n---\n");
    put("Projects/2026-01-01-0000-garden/Buy soil.thing.md");
    put("Projects/2026-01-01-0000-garden/notes/Plan beds.thing.md");
    put("Life/Cases/2026-05-15-phone-repair/Call the shop.thing.md");
    put("Inbox/Read this.thing.md");
    put("Root thing.thing.md");
    put("Life/Things/Needs.md", "- **At home**");
    const result = scan();
    expect(result.broken).toEqual([]);
    expect(result.entries.map(({ path, thing }) => [path, thing.groupId, thing.name])).toEqual([
      ["Inbox/Read this.thing.md", "Inbox", "Read this"],
      [
        "Life/Cases/2026-05-15-phone-repair/Call the shop.thing.md",
        "Life/Cases/2026-05-15-phone-repair",
        "Call the shop",
      ],
      ["Life/Things/Water the plants.thing.md", "Life/Things", "Water the plants"],
      ["Projects/2026-01-01-0000-garden/Buy soil.thing.md", "Projects/2026-01-01-0000-garden", "Buy soil"],
      ["Projects/2026-01-01-0000-garden/notes/Plan beds.thing.md", "Projects/2026-01-01-0000-garden", "Plan beds"],
      ["Root thing.thing.md", "", "Root thing"],
    ]);
    expect(result.entries.map(({ storedId, thing }) => [storedId, thing.id])).toContainEqual([true, "a"]);
    expect(result.entries[0]?.thing.id).toBe("path:Inbox/Read this.thing.md");
  });

  test("it skips Eva's folder, git, the clones, installed packages and links", () => {
    put(".eva/Things/Eva work.thing.md");
    put(".git/x.thing.md");
    put(".obsidian/x.thing.md");
    put("Projects/2026-01-01-0000-app/repos/clone-1/app/x.thing.md");
    put("Projects/2026-01-01-0000-app/node_modules/x.thing.md");
    put("Outside/Real.thing.md");
    symlinkSync(join(vault, "Outside"), join(vault, "Linked"));
    expect(scan().entries.map(({ path }) => path)).toEqual(["Outside/Real.thing.md"]);
  });

  test("Eva's Things are only in .eva/Things", () => {
    put(".eva/Things/Morning briefing.thing.md");
    put(".eva/Other/x.thing.md");
    put("Life/Things/Mine.thing.md");
    const result = scan("eva");
    expect(result.entries.map(({ path, thing }) => [path, thing.groupId])).toEqual([
      [".eva/Things/Morning briefing.thing.md", ".eva/Things"],
    ]);
  });

  test("a broken file is listed with its reason, and never hides the others", () => {
    put("Life/Things/Good.thing.md", "---\nimportance: critical\n---\n");
    put("Life/Things/Bad.thing.md", "---\ndurationMax: 15\n---\n");
    put("Life/Things/Huge.thing.md", `---\n---\n${"x".repeat(70 * 1024)}`);
    const result = scan();
    expect(result.entries.map(({ path }) => path)).toEqual(["Life/Things/Good.thing.md"]);
    expect(result.broken).toEqual([
      { path: "Life/Things/Bad.thing.md", reason: "15 is not a duration such as 45m or 1h 30m" },
      { path: "Life/Things/Huge.thing.md", reason: "the file is larger than 64 KiB" },
    ]);
  });

  test("two files with one id: the shorter path keeps it, and the copy gets a provisional id", () => {
    put("Life/Things/Task (2).thing.md", "---\nid: same\n---\n");
    put("Life/Things/Task.thing.md", "---\nid: same\n---\n");
    const ids = scan().entries.map(({ path, thing, storedId }) => [path, thing.id, storedId]);
    expect(ids).toEqual([
      ["Life/Things/Task (2).thing.md", "path:Life/Things/Task (2).thing.md", false],
      ["Life/Things/Task.thing.md", "same", true],
    ]);
  });

  test("a dependency finds the group of the Thing that it names by id", () => {
    put("Projects/2026-01-01-0000-garden/Buy soil.thing.md", "---\nid: soil\n---\n");
    put("Life/Things/Plant.thing.md", "---\ndependencies: [soil]\n---\n");
    const plant = scan().entries.find(({ path }) => path.endsWith("Plant.thing.md"));
    expect(plant?.thing.dependencies[0]?.groupId).toBe("Projects/2026-01-01-0000-garden");
  });
});

describe("paths", () => {
  test("the group is the project or case folder above the file, else its folder", () => {
    expect(groupOfPath("Projects/p/a/b/x.thing.md", ["Life/Cases"])).toBe("Projects/p");
    expect(groupOfPath("Cases/c/x.thing.md", ["Cases/"])).toBe("Cases/c");
    expect(groupOfPath("Life/Cases/x.thing.md", ["Life/Cases"])).toBe("Life/Cases");
    expect(groupOfPath("Projects/x.thing.md", [])).toBe("Projects");
  });

  test("the name is the file name without .thing.md", () => {
    expect(nameOfPath("Life/Things/Pay rent.thing.md")).toBe("Pay rent");
  });
});

test("past the most files that the scan reads, the first file left out is reported", () => {
  for (let index = 0; index <= maxThingFiles; index++) put(`Life/Things/T${String(index).padStart(5, "0")}.thing.md`);
  const result = scan();
  expect(result.entries).toHaveLength(maxThingFiles);
  expect(result.broken.map(({ path }) => path)).toEqual([
    `Life/Things/T${String(maxThingFiles).padStart(5, "0")}.thing.md`,
  ]);
  expect(result.broken[0]?.reason).toContain("Eva reads at most 5,000 Thing files");
});
