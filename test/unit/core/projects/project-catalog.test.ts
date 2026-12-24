import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  discoverProjects,
  findProject,
  noClones,
  type Project,
  parseFrontMatter,
  parseProjectQuery,
  projectTitleOf,
  searchProjects,
  noClonesWarning,
  outsideWarning,
  repoLinkWarning,
  reposWarning,
  cloneUrls,
  titleHeading,
} from "../../../../src/core/projects/project-catalog.ts";

let vault: string;

function addProject(id: string, frontMatter: string, body = "\n# Project\n"): void {
  const folder = join(vault, "Projects", id);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "AGENTS.md"), `---\n${frontMatter}\n---\n${body}`);
}

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-projects-"));
  mkdirSync(join(vault, ".eva"));
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

describe("parseFrontMatter", () => {
  test("reads the known fields and keeps unknown keys", () => {
    const result = parseFrontMatter(
      '---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - https://github.com/owner/app\ntags: [work, tool]\naliases: [the planner]\nlegacy_id: P93\ncustom: kept\nsummary: "Plan:  phase 1"\npinned: false\n---\n# Body\n',
    );
    expect(result.frontMatter).toEqual({
      created: "2025-03-02T10:15",
      status: "active",
      inUse: false,
      closed: null,
      repos: ["https://github.com/owner/app"],
      tags: ["work", "tool"],
      aliases: ["the planner"],
      legacyId: "P93",
      repoTypes: {},
      type: "software",
      // The summary reads in one line; the pinned value stays text (#769).
      summary: "Plan: phase 1",
      pinned: "false",
      result: null,
      extra: { custom: "kept" },
    });
    expect(result.warnings).toEqual([]);
  });

  test("reads the project type: no type is general, or software with repos, and an unknown type warns (#768)", () => {
    const front = "created: 2025-03-02T10:15\nstatus: active";
    const repos = "repos:\n  - https://github.com/owner/app";
    expect(parseFrontMatter(`---\n${front}\ntype: specialist\n---\n`).frontMatter?.type).toBe("specialist");
    expect(parseFrontMatter(`---\n${front}\ntype: general\n${repos}\n---\n`).frontMatter?.type).toBe("general");
    expect(parseFrontMatter(`---\n${front}\ntype: software\n---\n`).frontMatter?.type).toBe("software");
    expect(parseFrontMatter(`---\n${front}\ntype: software\n---\n`).frontMatter?.extra).toEqual({});
    expect(parseFrontMatter(`---\n${front}\n---\n`).frontMatter?.type).toBe("general");
    expect(parseFrontMatter(`---\n${front}\n${repos}\n---\n`).frontMatter?.type).toBe("software");
    const unknown = parseFrontMatter(`---\n${front}\ntype: robot\n---\n`);
    expect(unknown.frontMatter?.type).toBe("general");
    expect(unknown.warnings).toEqual(["type must be general, software or specialist"]);
  });

  test("accepts Windows line endings", () => {
    expect(parseFrontMatter("---\r\ncreated: 2025-03-02T10:15\r\nstatus: paused\r\n---\r\n").frontMatter?.status).toBe(
      "paused",
    );
  });

  test("turns a bad field into a warning, never an exception (lesson 54)", () => {
    const result = parseFrontMatter("---\ncreated: 2025-03-02T10:15\nstatus: dreaming\nrepos: nope\n---\n");
    expect(result.frontMatter?.status).toBeNull();
    expect(result.frontMatter?.repos).toEqual([]);
    expect(result.warnings).toEqual(["status must be active, paused or closed", "repos must be a list of URLs"]);
  });

  test("reads in-use: true, a project that the person uses now, apart from its status (#859)", () => {
    const result = parseFrontMatter("---\ncreated: 2025-03-02T10:15\nstatus: active\nin-use: true\n---\n");
    expect(result.frontMatter?.status).toBe("active");
    expect(result.frontMatter?.inUse).toBe(true);
    expect(result.frontMatter?.extra).toEqual({});
    expect(result.warnings).toEqual([]);
    expect(
      parseFrontMatter("---\ncreated: 2025-03-02T10:15\nstatus: closed\nin-use: false\n---\n").frontMatter?.inUse,
    ).toBe(false);
    const bad = parseFrontMatter("---\ncreated: 2025-03-02T10:15\nstatus: closed\nin-use: often\n---\n");
    expect(bad.frontMatter?.inUse).toBe(false);
    expect(bad.warnings).toEqual(["in-use must be true or false"]);
  });

  test("reads the statuses of an older vault: idea as paused, in-use as closed and in use (#859)", () => {
    const idea = parseFrontMatter("---\ncreated: 2025-03-02T10:15\nstatus: idea\n---\n");
    expect(idea.frontMatter?.status).toBe("paused");
    expect(idea.frontMatter?.inUse).toBe(false);
    expect(idea.warnings).toEqual([]);
    const used = parseFrontMatter("---\ncreated: 2025-03-02T10:15\nstatus: in-use\n---\n");
    expect(used.frontMatter?.status).toBe("closed");
    expect(used.frontMatter?.inUse).toBe(true);
    expect(used.warnings).toEqual([]);
  });

  test("reports a file with no front matter, or broken YAML", () => {
    expect(parseFrontMatter("# Just text\n")).toEqual({ frontMatter: null, warnings: ["no front matter"] });
    expect(parseFrontMatter("---\ncreated: [unclosed\n---\n").warnings[0]).toContain("invalid YAML");
  });

  test("reads the type of each repository, and warns about a type list that is not a map", () => {
    const typed = parseFrontMatter(
      "---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - https://github.com/owner/app\nrepo_types:\n  https://github.com/owner/app: vibe-coded\n---\n",
    );
    expect(typed.frontMatter?.repoTypes).toEqual({ "https://github.com/owner/app": "vibe-coded" });
    expect(typed.frontMatter?.extra).toEqual({});
    expect(typed.warnings).toEqual([]);
    const broken = parseFrontMatter("---\ncreated: 2025-03-02T10:15\nstatus: active\nrepo_types: [a, b]\n---\n");
    expect(broken.frontMatter?.repoTypes).toEqual({});
    expect(broken.warnings).toEqual(["repo_types must map each repository to its type"]);
  });

  test("reads a YAML date value as text", () => {
    expect(parseFrontMatter("---\ncreated: 2025-03-02\nstatus: closed\n---\n").frontMatter?.created).toBe("2025-03-02");
  });

  test("reads result as one http or https URL, and warns about any other value", () => {
    const front = "created: 2025-03-02T10:15\nstatus: active";
    const read = (result: string): ReturnType<typeof parseFrontMatter> =>
      parseFrontMatter(`---\n${front}\nresult: ${result}\n---\n`);
    expect(read("https://example.com/app").frontMatter?.result).toBe("https://example.com/app");
    expect(read("http://example.com").frontMatter?.result).toBe("http://example.com");
    expect(read("https://example.com/app").warnings).toEqual([]);
    for (const bad of ["the website", "ftp://example.com/app", "[a, b]", "javascript:alert(1)"]) {
      expect(read(bad).frontMatter?.result).toBeNull();
      expect(read(bad).frontMatter?.extra).toEqual({});
      expect(read(bad).warnings).toEqual(["result must be one http or https URL"]);
    }
    expect(parseFrontMatter(`---\n${front}\n---\n`).frontMatter?.result).toBeNull();
    expect(parseFrontMatter(`---\n${front}\nresult:\n---\n`).warnings).toEqual([]);
  });

  test("warns about a repos entry that is a web link into a branch, a folder or a file", () => {
    const tree = "https://github.com/owner/site/tree/main/apps/example-app";
    const blob = "https://gitlab.com/owner/site/-/blob/main/README.md";
    const result = parseFrontMatter(
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - https://github.com/owner/app\n  - ${tree}\n  - ${blob}\n---\n`,
    );
    // The entry stays, so a save of the details form never drops what the person wrote.
    expect(result.frontMatter?.repos).toEqual(["https://github.com/owner/app", tree, blob]);
    expect(result.warnings).toEqual([repoLinkWarning(tree), repoLinkWarning(blob)]);
    expect(repoLinkWarning(tree)).toBe(`repos has ${tree}, a link into a folder or a file, so Eva does not clone it`);
  });
});

describe("discoverProjects", () => {
  test("finds every project folder with front matter, and skips other entries", () => {
    addProject("2025-03-02-1015-example-app", "created: 2025-03-02T10:15\nstatus: active");
    addProject("2019-03-old-tool", "created: 2019-03\ncreated_precision: month\nstatus: closed");
    mkdirSync(join(vault, "Projects", "not-a-project"));
    writeFileSync(join(vault, "Projects", "_inventory.csv"), "id\n");
    mkdirSync(join(vault, "Projects", "2025-04-01-0900-no-agents-file"));

    const projects = discoverProjects({ vaultPath: vault, extraRoots: [] });
    expect(projects.map((project) => project.id).sort()).toEqual(["2019-03-old-tool", "2025-03-02-1015-example-app"]);
    expect(projects.find((project) => project.id === "2019-03-old-tool")?.parsedId.created).toEqual({
      year: 2019,
      month: 3,
    });
  });

  test("an entry that Eva cannot read is skipped, and the other projects still show (lesson 54)", () => {
    addProject("2025-03-02-1015-example-app", "created: 2025-03-02T10:15\nstatus: active");
    // A folder named AGENTS.md, and an extra root that is a file: both throw on read, even for root.
    mkdirSync(join(vault, "Projects", "2025-04-01-0900-broken", "AGENTS.md"), { recursive: true });
    const fileRoot = join(vault, "not-a-folder");
    writeFileSync(fileRoot, "text\n");

    const projects = discoverProjects({ vaultPath: vault, extraRoots: [fileRoot] });
    expect(projects.map((project) => project.id)).toEqual(["2025-03-02-1015-example-app"]);
  });

  test("a fence closes only on the same marker, at least as long", () => {
    for (const body of [
      "```\n~~~\n# in\n```\n# real\n",
      "~~~\n```\n# a\n~~~\n# real\n",
      "````\n```\n# in\n````\n# real\n",
    ]) {
      expect(titleHeading(body)?.title).toBe("real");
    }
    expect(titleHeading("    ```\n# real\n")?.title).toBe("real");
    // A backtick in the info string makes inline code, not a fence.
    expect(titleHeading("```js``` inline\n# real\n")?.title).toBe("real");
  });

  test("the title is the first heading outside a code fence", () => {
    addProject("2025-03-02-1015-example-app", "status: active", "\n```\n# a comment in code\n```\n\n# Real title\n");
    expect(discoverProjects({ vaultPath: vault, extraRoots: [] })[0]?.title).toBe("Real title");
  });

  test("the description is the first paragraph after the title, in one line", () => {
    addProject(
      "2025-03-02-1015-example-app",
      "status: active",
      "\n# Example app\n\nA web app for the\nclient portal.\n\nMore text.\n",
    );
    addProject("2025-03-03-1015-list-first", "status: active", "\n# List first\n\n- not a description\n");
    addProject("2025-03-04-1015-no-body", "status: active");
    addProject("2025-03-05-1015-no-title", "status: active", "\nJust a line.\n");
    const projects = discoverProjects({ vaultPath: vault, extraRoots: [] });
    const description = (id: string): string | null | undefined =>
      projects.find((project) => project.id === id)?.description;
    expect(description("2025-03-02-1015-example-app")).toBe("A web app for the client portal.");
    expect(description("2025-03-03-1015-list-first")).toBeNull();
    expect(description("2025-03-04-1015-no-body")).toBeNull();
    expect(description("2025-03-05-1015-no-title")).toBe("Just a line.");
  });

  test("the description is plain text: it drops inline Markdown, ends at a block, and stays short", () => {
    addProject(
      "2025-03-02-1015-marked",
      "status: active",
      "\n# Marked\n\nA **bold** app with `code`, a [link](https://example.com) and ![a logo](logo.png).\n## Rules\n- a\n",
    );
    addProject(
      "2025-03-03-1015-badges",
      "status: active",
      "\n# Badges\n\n[![CI](https://ci.example)](https://ci.example)\n",
    );
    addProject("2025-03-04-1015-long", "status: active", `\n# Long\n\n${"word ".repeat(100)}\n`);
    const projects = discoverProjects({ vaultPath: vault, extraRoots: [] });
    const description = (id: string): string | null | undefined =>
      projects.find((project) => project.id === id)?.description;
    expect(description("2025-03-02-1015-marked")).toBe("A bold app with code, a link and .");
    expect(description("2025-03-03-1015-badges")).toBeNull();
    const long = description("2025-03-04-1015-long") ?? "";
    expect(long.length).toBeLessThanOrEqual(300);
    expect(long.endsWith("…")).toBe(true);
  });

  test("the description is the summary when the project has one, cut to 300 characters (#769)", () => {
    addProject("2025-03-02-1015-example-app", 'status: active\nsummary: "Plan: phase 1"', "\n# App\n\nThe body.\n");
    addProject("2025-03-03-1015-long", `status: active\nsummary: ${"word ".repeat(100)}`, "\n# Long\n");
    const projects = discoverProjects({ vaultPath: vault, extraRoots: [] });
    const description = (id: string): string | null | undefined =>
      projects.find((project) => project.id === id)?.description;
    expect(description("2025-03-02-1015-example-app")).toBe("Plan: phase 1");
    expect((description("2025-03-03-1015-long") ?? "").length).toBe(300);
  });

  test("names the clone folders of each project", () => {
    addProject("2025-03-02-1015-example-app", "status: active");
    mkdirSync(join(vault, "Projects", "2025-03-02-1015-example-app", "repos", "clone-0"), { recursive: true });
    mkdirSync(join(vault, "Projects", "2025-03-02-1015-example-app", "repos", "clone-1"), { recursive: true });
    mkdirSync(join(vault, "Projects", "2025-03-02-1015-example-app", "repos", "notes"), { recursive: true });
    addProject("2025-03-03-1015-empty", "status: idea");
    const projects = discoverProjects({ vaultPath: vault, extraRoots: [] });
    expect(projects.find((project) => project.id === "2025-03-02-1015-example-app")?.clones).toEqual([
      "clone-0",
      "clone-1",
    ]);
    expect(projects.find((project) => project.id === "2025-03-03-1015-empty")?.clones).toEqual([]);
  });

  test("warns when the front matter time does not match the folder name", () => {
    addProject("2025-03-02-1015-example-app", "created: 2025-03-03T10:15\nstatus: active");
    expect(discoverProjects({ vaultPath: vault, extraRoots: [] })[0]?.warnings).toEqual([
      "created 2025-03-03T10:15 does not match the folder name",
    ]);
  });

  test("a created time with its UTC offset matches the folder name, which holds only the wall clock", () => {
    addProject("2026-01-31-0915-winter", "created: 2026-01-31T09:15+01:00\nstatus: active");
    addProject("2026-07-31-0915-summer", "created: 2026-07-31T09:15-05:00\nstatus: active");
    addProject("2026-02-01-0915-utc", "created: 2026-02-01T09:15+00:00\nstatus: active");
    addProject("2026-02-02-0915-wrong", "created: 2026-02-02T10:15+01:00\nstatus: active");
    const warnings = Object.fromEntries(
      discoverProjects({ vaultPath: vault, extraRoots: [] }).map((project) => [project.id, project.warnings]),
    );
    expect(warnings).toEqual({
      "2026-01-31-0915-winter": [],
      "2026-07-31-0915-summer": [],
      "2026-02-01-0915-utc": [],
      "2026-02-02-0915-wrong": ["created 2026-02-02T10:15+01:00 does not match the folder name"],
    });
  });

  test("a created day matches a folder named to the day", () => {
    addProject("2013-07-31-old-site", "created: 2013-07-31\nstatus: closed");
    addProject("2013-08-01-other-site", "created: 2013-08-02\nstatus: closed");
    const warnings = Object.fromEntries(
      discoverProjects({ vaultPath: vault, extraRoots: [] }).map((project) => [project.id, project.warnings]),
    );
    expect(warnings).toEqual({
      "2013-07-31-old-site": [],
      "2013-08-01-other-site": ["created 2013-08-02 does not match the folder name"],
    });
  });

  test("also reads extra project roots", () => {
    const extra = join(vault, "elsewhere");
    mkdirSync(join(extra, "2026-01-01-0000-outside"), { recursive: true });
    writeFileSync(
      join(extra, "2026-01-01-0000-outside", "AGENTS.md"),
      "---\ncreated: 2026-01-01T00:00\nstatus: idea\n---\n",
    );
    expect(discoverProjects({ vaultPath: vault, extraRoots: [extra] }).map((project) => project.id)).toEqual([
      "2026-01-01-0000-outside",
    ]);
  });

  test("gives the vault folder of a vault project only, so the Files page can open it", () => {
    addProject("2025-03-02-1015-example-app", "status: active");
    const extra = join(vault, "elsewhere");
    mkdirSync(join(extra, "2026-01-01-0000-outside"), { recursive: true });
    writeFileSync(join(extra, "2026-01-01-0000-outside", "AGENTS.md"), "---\nstatus: idea\n---\n");
    const folders = discoverProjects({ vaultPath: vault, extraRoots: [extra] }).map((project) => [
      project.id,
      project.vaultFolder,
    ]);
    expect(folders).toEqual([
      ["2025-03-02-1015-example-app", "Projects/2025-03-02-1015-example-app"],
      ["2026-01-01-0000-outside", null],
    ]);
  });

  test("a specialist or general project with repositories, or outside the vault, warns (#703, #768)", () => {
    addProject("2025-03-02-1015-coach", "created: 2025-03-02T10:15\nstatus: active\ntype: specialist");
    addProject(
      "2025-03-03-1015-trainer",
      "created: 2025-03-03T10:15\nstatus: active\ntype: specialist\nrepos:\n  - https://github.com/owner/app",
    );
    addProject(
      "2025-03-04-1015-house",
      "created: 2025-03-04T10:15\nstatus: active\ntype: general\nrepos:\n  - https://github.com/owner/app",
    );
    const extra = join(vault, "elsewhere");
    mkdirSync(join(extra, "2026-01-01-0000-outside"), { recursive: true });
    writeFileSync(
      join(extra, "2026-01-01-0000-outside", "AGENTS.md"),
      "---\ncreated: 2026-01-01T00:00\nstatus: idea\ntype: specialist\n---\n",
    );
    const warnings = Object.fromEntries(
      discoverProjects({ vaultPath: vault, extraRoots: [extra] }).map((project) => [project.id, project.warnings]),
    );
    expect(warnings).toEqual({
      "2025-03-02-1015-coach": [],
      "2025-03-03-1015-trainer": [reposWarning("specialist")],
      "2025-03-04-1015-house": [reposWarning("general")],
      "2026-01-01-0000-outside": [outsideWarning("specialist")],
    });
  });

  test("a specialist with a clone on this machine warns, as another machine can change the type (#703)", () => {
    addProject("2025-03-02-1015-coach", "created: 2025-03-02T10:15\nstatus: active\ntype: specialist");
    mkdirSync(join(vault, "Projects", "2025-03-02-1015-coach", "repos", "clone-0"), { recursive: true });
    expect(discoverProjects({ vaultPath: vault, extraRoots: [] })[0]?.warnings).toEqual([
      noClonesWarning("specialist"),
    ]);
  });

  test("a vault with no Projects folder has no projects", () => {
    expect(discoverProjects({ vaultPath: vault, extraRoots: [join(vault, "missing")] })).toEqual([]);
  });

  test("reads a project file that starts with a byte order mark, as Windows Notepad writes it (#1068)", () => {
    const folder = join(vault, "Projects", "2025-03-02-1015-example-app");
    mkdirSync(folder, { recursive: true });
    const text = "---\ncreated: 2025-03-02T10:15\nstatus: active\n---\n\n# Example app\n\nA demo app.\n";
    writeFileSync(join(folder, "AGENTS.md"), `\uFEFF${text}`);

    const [project] = discoverProjects({ vaultPath: vault, extraRoots: [] });
    expect(project?.title).toBe("Example app");
    expect(project?.description).toBe("A demo app.");
    expect(project?.warnings).toEqual([]);
  });
});

describe("projectTitleOf", () => {
  test("reads the title of a project file, with or without a byte order mark (#1068)", () => {
    const text = "---\nstatus: active\n---\n\n# Example app\n";
    expect(projectTitleOf(text, "2025-03-02-1015-example-app")).toBe("Example app");
    expect(projectTitleOf(`\uFEFF${text}`, "2025-03-02-1015-example-app")).toBe("Example app");
    expect(projectTitleOf(text, "not-a-project")).toBeNull();
  });
});

describe("cloneUrls", () => {
  test("keeps each repos entry that git can clone, and drops a link into a folder or a file", () => {
    expect(
      cloneUrls([
        "https://github.com/owner/app",
        "https://github.com/owner/site/tree/main/apps/example-app",
        "https://github.com/owner/site/blob/main/README.md",
        "https://gitlab.com/group/site/-/tree/main/docs",
        "git@github.com:owner/other.git",
        "/srv/git/example-app.git",
        "https://example.com/git/tree.git",
      ]),
    ).toEqual([
      "https://github.com/owner/app",
      "git@github.com:owner/other.git",
      "/srv/git/example-app.git",
      "https://example.com/git/tree.git",
    ]);
  });
});

describe("searchProjects", () => {
  test("filters by words, status and tag, most recent first", () => {
    addProject(
      "2024-01-01-0900-photo-sorter",
      "created: 2024-01-01T09:00\nstatus: closed\ntags: [hobby]",
      "\n# Photo sorter\n",
    );
    addProject(
      "2026-05-01-0900-photo-booth",
      "created: 2026-05-01T09:00\nstatus: active\ntags: [hobby]",
      "\n# Booth\n",
    );
    addProject("2025-02-01-0900-tax-report", "created: 2025-02-01T09:00\nstatus: active\ntags: [life]", "\n# Taxes\n");
    const projects = discoverProjects({ vaultPath: vault, extraRoots: [] });

    expect(searchProjects(projects, {}).map((project) => project.id)).toEqual([
      "2026-05-01-0900-photo-booth",
      "2025-02-01-0900-tax-report",
      "2024-01-01-0900-photo-sorter",
    ]);
    expect(searchProjects(projects, { text: "PHOTO" }).map((project) => project.id)).toEqual([
      "2026-05-01-0900-photo-booth",
      "2024-01-01-0900-photo-sorter",
    ]);
    expect(searchProjects(projects, { status: "active", tag: "hobby" }).map((project) => project.id)).toEqual([
      "2026-05-01-0900-photo-booth",
    ]);
  });

  test("the current filter shows the projects that the person develops or uses (#690, #859)", () => {
    addProject("2024-01-01-0900-photo-sorter", "created: 2024-01-01T09:00\nstatus: closed");
    addProject("2025-02-01-0900-recipes", "created: 2025-02-01T09:00\nstatus: closed\nin-use: true");
    addProject("2026-05-01-0900-website", "created: 2026-05-01T09:00\nstatus: active");
    addProject("2026-06-01-0900-someday", "created: 2026-06-01T09:00\nstatus: paused");
    addProject("2026-07-01-0900-old-menus", "created: 2026-07-01T09:00\nstatus: in-use");
    const projects = discoverProjects({ vaultPath: vault, extraRoots: [] });

    expect(searchProjects(projects, { status: "current" }).map((project) => project.id)).toEqual([
      "2026-07-01-0900-old-menus",
      "2026-05-01-0900-website",
      "2025-02-01-0900-recipes",
    ]);
    // In use is a flag, so the in-use filter shows a project of any status that has it.
    expect(searchProjects(projects, { status: "in-use" }).map((project) => project.id)).toEqual([
      "2026-07-01-0900-old-menus",
      "2025-02-01-0900-recipes",
    ]);
    expect(searchProjects(projects, { status: "closed" }).map((project) => project.id)).toEqual([
      "2026-07-01-0900-old-menus",
      "2025-02-01-0900-recipes",
      "2024-01-01-0900-photo-sorter",
    ]);
  });

  test("the words also match the tags, and the tag filter ignores case", () => {
    addProject("2025-02-01-0900-tax-report", "created: 2025-02-01T09:00\nstatus: active\ntags: [Life]", "\n# Taxes\n");
    addProject("2026-05-01-0900-photo-booth", "created: 2026-05-01T09:00\nstatus: active\ntags: [hobby]");
    const projects = discoverProjects({ vaultPath: vault, extraRoots: [] });

    expect(searchProjects(projects, { text: "life" }).map((project) => project.id)).toEqual([
      "2025-02-01-0900-tax-report",
    ]);
    expect(searchProjects(projects, { tag: "LIFE" }).map((project) => project.id)).toEqual([
      "2025-02-01-0900-tax-report",
    ]);
  });

  test("the words also match the other names of a project", () => {
    addProject(
      "2025-02-01-0900-tax-report",
      "created: 2025-02-01T09:00\nstatus: active\naliases: [The Paperwork]",
      "\n# Taxes\n",
    );
    addProject("2026-05-01-0900-photo-booth", "created: 2026-05-01T09:00\nstatus: active");
    const projects = discoverProjects({ vaultPath: vault, extraRoots: [] });

    expect(searchProjects(projects, { text: "paperwork" }).map((project) => project.id)).toEqual([
      "2025-02-01-0900-tax-report",
    ]);
  });
});

describe("parseProjectQuery", () => {
  test("reads the status and tag words, and keeps the rest as text", () => {
    expect(parseProjectQuery("photo status:Active #hobby booth")).toEqual({
      text: "photo booth",
      status: "active",
      tag: "hobby",
    });
    expect(parseProjectQuery("tag:life")).toEqual({ text: "", tag: "life" });
    // One tag filters. A second tag word still searches, because the words also match the tags.
    expect(parseProjectQuery("#life #money")).toEqual({ text: "money", tag: "life" });
    expect(parseProjectQuery("tag: #")).toEqual({ text: "tag: #" });
  });

  test("status:any removes the status filter, and an unknown status stays a search word", () => {
    expect(parseProjectQuery("status:any taxes")).toEqual({ text: "taxes" });
    expect(parseProjectQuery("status:dreaming")).toEqual({ text: "status:dreaming" });
    expect(parseProjectQuery("status:In-Use menus")).toEqual({ text: "menus", status: "in-use" });
    expect(parseProjectQuery("status:current")).toEqual({ text: "", status: "current" });
    expect(parseProjectQuery("  ")).toEqual({ text: "" });
  });
});

test("a project is found by its id, and a missing one has its own error", () => {
  const project = { id: "one" } as Project;
  expect(findProject(() => [project], "one")).toBe(project);
  expect(() => findProject(() => [project], "two")).toThrow("No project two in the vault.");
});

test("the refusal names the type when Eva knows it", () => {
  expect(noClones("specialist").message).toStartWith("A specialist has no clones");
  expect(noClones(null).message).toStartWith("This project has no clones");
  expect(noClones("general").code).toBe("project_invalid");
});
