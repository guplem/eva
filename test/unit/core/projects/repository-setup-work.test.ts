import { afterEach, describe, expect, test } from "bun:test";
import type { ProjectWorkOptions } from "../../../../src/core/projects/project-work.ts";
import { ProjectFileEdits } from "../../../../src/core/projects/project-file-edits.ts";
import { RepositorySetupWork } from "../../../../src/core/projects/repository-setup-work.ts";
import type { RepositoryTypeName } from "../../../../src/core/projects/repository-types.ts";
import type { GithubRequest } from "../../../../src/core/projects/repository-facts.ts";
import type { GithubWrite } from "../../../../src/core/projects/repository-fixes.ts";
import { EvaError } from "../../../../src/shared/errors.ts";
import { fakeGithub, fakeGithubWrite } from "../../../support/fake-github.ts";
import { folderId, projectParts, softwareId, type ProjectParts } from "../../../support/project-parts.ts";
import { failureOf } from "../../../support/session-parts.ts";

const url = "https://github.com/you/example-app";
const unsafe = {
  files: { "README.md": "# Example App\n" },
  labels: [],
  security: { hasVulnerabilityAlertsEnabled: false, isSecurityPolicyEnabled: false },
};
let parts: ProjectParts | undefined;
let writes: string[];
let started: string[];
function start(
  options: Partial<ProjectWorkOptions> = {},
  repos = [url],
  type?: RepositoryTypeName,
): RepositorySetupWork {
  writes = [];
  started = [];
  const given = projectParts(repos, {
    options: {
      githubRequest: fakeGithub({ "you/example-app": unsafe }),
      githubWrite: (method, path) => {
        writes.push(`${method} ${path}`);
        return Promise.resolve({ status: 204, body: "" });
      },
      ...options,
    },
  });
  parts = given;
  if (type !== undefined) new ProjectFileEdits(given.options).setRepositoryType(softwareId, url, type);
  return new RepositorySetupWork(given.options, (projectId, request) => {
    started.push(request);
    return Promise.resolve(
      given.sessions.createSession({ mode: "project", engine: "pi", source: "cli", projectId, startFolder: "/x" }),
    );
  });
}
afterEach(() => parts?.dispose());

describe("the report", () => {
  test("a repository with a type gets its items, and the address of the project file", async () => {
    const [report] = await start({}, [url], "standard").repositorySetup(softwareId);
    expect(report).toMatchObject({ slug: "you/example-app", type: "standard", problem: null, repositoryUrl: url });
  });

  test("a repository with no type proposes one from its files, and another host has no report", async () => {
    const githubRequest = fakeGithub({ "you/example-app": { files: { "eva-widget.json": "{}" }, labels: [] } });
    const reports = await start({ githubRequest }, [url, "https://git.example.com/you/app"]).repositorySetup(
      softwareId,
    );
    expect(reports[0]).toMatchObject({ type: null, proposedType: "widget" });
    expect(reports[1]?.problem).toBe("Only a repository on GitHub has a setup report.");
  });

  test("a repository that Eva cannot read, and an archived one, say why", async () => {
    const [unread] = await start({ githubRequest: fakeGithub({}) }, [url], "standard").repositorySetup(softwareId);
    expect(unread?.problem).not.toBeNull();
    parts?.dispose();
    const archived = fakeGithub({ "you/example-app": { ...unsafe, repository: { archived: true } } });
    const [old] = await start({ githubRequest: archived }, [url], "standard").repositorySetup(softwareId);
    expect(old?.problem).toContain("is archived");
  });

  test("a project with no clones has none", async () => {
    const work = start();
    expect(await failureOf(work.repositorySetup(folderId))).toContain("has no clones");
    expect(await failureOf(work.fixRepository(folderId, url, null))).toContain("has no clones");
    expect(await failureOf(work.setUpRepository(folderId, url))).toContain("has no clones");
  });
});

describe("the fixes", () => {
  test("run the direct ones at once, and give a refused one to the chat", async () => {
    const fixed = await start({}, [url], "standard").fixRepository(softwareId, url, null);
    expect(writes).toEqual(["PUT repos/you/example-app/vulnerability-alerts"]);
    expect(fixed).toMatchObject({ problems: [], chatRequest: null });
    expect(fixed.fixed).toHaveLength(1);
    parts?.dispose();
    const githubWrite = (): Promise<{ status: number; body: string }> =>
      Promise.resolve({ status: 403, body: '{"message":"Must have admin rights"}' });
    const refused = await start({ githubWrite }, [url], "standard").fixRepository(softwareId, url, null);
    expect(refused.problems).toHaveLength(1);
    expect(refused.chatRequest).toContain("GitHub refused them");
  });

  test("need a repository of the project, with a type", async () => {
    const work = start();
    expect(await failureOf(work.fixRepository(softwareId, "https://github.com/you/other", null))).toContain(
      "does not list",
    );
    expect(await failureOf(work.fixRepository(softwareId, url, []))).toContain("Pick the type");
  });
});

test("the setup of a new repository opens a chat only when something is left", async () => {
  expect(await start({}, [url], "standard").setUpRepository(softwareId, url)).toEqual({
    sessionId: null,
    problems: [],
  });
  expect(started).toEqual([]);
  parts?.dispose();
  const githubWrite = (): Promise<{ status: number; body: string }> => Promise.resolve({ status: 403, body: "{}" });
  const left = await start({ githubWrite }, [url], "standard").setUpRepository(softwareId, url);
  expect(left.sessionId).toBe("id-1");
  expect(left.problems).toHaveLength(1);
  expect(started).toHaveLength(1);
});

/** Eva's own repository, as the reference of the vibe-coded and the widget reports. */
const reference = {
  files: { "AGENTS.md": "# Rules\n", ".claude/settings.json": '{"permissions":{"allow":["Read"]}}' },
  labels: ["auto-developing"],
};
const setupUrl = "https://github.com/you/example-tool";
const target = { files: { "README.md": "# Example\n" }, labels: ["bug"] };

describe("a report that needs Eva's own repository", () => {
  test("reads it once for two repositories", async () => {
    const answer = fakeGithub({ "guplem/eva": reference, "you/example-app": target, "you/example-tool": target });
    const paths: string[] = [];
    const githubRequest: GithubRequest = (path, ...rest) => {
      paths.push(path);
      return answer(path, ...rest);
    };
    const work = start({ githubRequest }, [url, setupUrl], "vibe-coded");
    if (parts !== undefined) new ProjectFileEdits(parts.options).setRepositoryType(softwareId, setupUrl, "vibe-coded");
    const reports = await work.repositorySetup(softwareId);
    expect(reports.map((report) => [report.slug, report.problem])).toEqual([
      ["you/example-app", null],
      ["you/example-tool", null],
    ]);
    expect(paths.filter((path) => path === "repos/guplem/eva")).toHaveLength(1);
  });

  test("with a gap in it says so, and shows no false green", async () => {
    const githubRequest = fakeGithub({
      "guplem/eva": { files: { "AGENTS.md": "# Rules\n" }, labels: [] },
      "you/example-app": target,
    });
    const [report] = await start({ githubRequest }, [url], "vibe-coded").repositorySetup(softwareId);
    expect(report).toMatchObject({ type: "vibe-coded", sections: [] });
    expect(report?.problem).toBe("Eva could not read all of her reference repository, guplem/eva. Try again later.");
  });
});

describe("when GitHub does not answer", () => {
  const down: GithubRequest = () => Promise.reject(new EvaError("github_failed", "gh could not reach GitHub"));
  const broken: GithubRequest = () => Promise.reject(new Error("a bug of Eva"));

  test("a repository with no type has no proposal, and one with a type shows the reason", async () => {
    const [untyped] = await start({ githubRequest: down }).repositorySetup(softwareId);
    expect(untyped).toMatchObject({ type: null, problem: null });
    expect(untyped).not.toHaveProperty("proposedType");
    parts?.dispose();
    const work = start({ githubRequest: down }, [url], "standard");
    expect((await work.repositorySetup(softwareId))[0]?.problem).toBe("gh could not reach GitHub");
    expect(await failureOf(work.fixRepository(softwareId, url, null))).toBe("gh could not reach GitHub");
  });

  test("any other error is not hidden", async () => {
    expect(await failureOf(start({ githubRequest: broken }).repositorySetup(softwareId))).toBe("a bug of Eva");
    parts?.dispose();
    const work = start({ githubRequest: broken }, [url], "standard");
    expect(await failureOf(work.repositorySetup(softwareId))).toBe("a bug of Eva");
  });
});

test("only the named items are fixed", async () => {
  const work = start({}, [url], "standard");
  expect((await work.fixRepository(softwareId, url, ["No such item"])).fixed).toEqual([]);
  expect(writes).toEqual([]);
  const [report] = await work.repositorySetup(softwareId);
  const item = report?.sections.flatMap((section) => section.items).find((entry) => entry.directFix !== undefined);
  const label = item?.label ?? "";
  expect((await work.fixRepository(softwareId, url, [label])).fixed).toEqual([label]);
  expect(writes).toHaveLength(1);
});

test("a fix that waits in a pull request is named to the person and to the chat", async () => {
  const skill = ".agents/skills/write-commit/SKILL.md";
  const githubRequest = fakeGithub({
    "guplem/eva": { ...reference, files: { ...reference.files, [skill]: "# Commits\n" } },
    "you/example-app": target,
  });
  const work = start({ githubRequest, githubWrite: fakeGithubWrite({ requiredChecks: true }) }, [url], "vibe-coded");
  const { notes, chatRequest } = await work.fixRepository(softwareId, url, null);
  expect(notes).toHaveLength(1);
  expect(notes[0]).toContain("https://github.com/you/example-app/pull/1");
  expect(chatRequest).toContain(
    `Eva already opened these pull requests. Leave their files as they are:\n\n- ${notes[0]}`,
  );
});

describe("the setup of a new repository", () => {
  const github = fakeGithub({ "guplem/eva": reference, "you/example-app": target });
  /** GitHub takes each write but the ones on `path`. */
  const refusing = (path: string): GithubWrite => {
    const take = fakeGithubWrite();
    return (method, given, body) => {
      writes.push(`${method} ${given}`);
      return given === path
        ? Promise.resolve({ status: 403, body: '{"message":"Not allowed"}' })
        : take(method, given, body);
    };
  };

  test("with files to change asks the chat to merge its own pull request", async () => {
    const work = start({ githubRequest: github, githubWrite: fakeGithubWrite() }, [url], "vibe-coded");
    expect(await work.setUpRepository(softwareId, url)).toEqual({ sessionId: "id-1", problems: [] });
    expect(started[0]).toStartWith("In you/example-app, make each change below.");
    expect(started[0]).toEndWith("Fix each check that fails.");
  });

  test("of a widget pushes the template first, and opens the chat about the widget with the rest at its end", async () => {
    const work = start({ githubRequest: github, githubWrite: refusing("none") }, [url], "widget");
    expect((await work.setUpRepository(softwareId, url)).problems).toEqual([]);
    const tree = writes.indexOf("POST repos/you/example-app/git/trees");
    const deploy = writes.indexOf("POST repos/you/example-app/actions/workflows/pages.yml/dispatches");
    expect(tree).toBeGreaterThanOrEqual(0);
    expect(deploy).toBeGreaterThan(tree);
    expect(started).toHaveLength(1);
    expect(started[0]).toStartWith("This project is a new widget");
    expect(started[0]).toContain("\n\nThe setup also left these items:\n\nIn you/example-app, make each change below.");
  });

  test("of a widget with no template stops before the fixes and the chat", async () => {
    const work = start({ githubRequest: github, githubWrite: refusing("repos/you/example-app") }, [url], "widget");
    expect(await failureOf(work.setUpRepository(softwareId, url))).toStartWith("Eva could not push the first files: ");
    expect(writes).toEqual(["GET repos/you/example-app"]);
    expect(started).toEqual([]);
  });

  test("of a widget whose deploy fails still opens the chat, and says so", async () => {
    const deploy = "repos/you/example-app/actions/workflows/pages.yml/dispatches";
    const work = start({ githubRequest: github, githubWrite: refusing(deploy) }, [url], "widget");
    const { sessionId, problems } = await work.setUpRepository(softwareId, url);
    expect(sessionId).toBe("id-1");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toStartWith("Eva could not finish the last setup step: ");
  });

  test("that GitHub shows only in part tells the person to press Fix all later", async () => {
    const all = fakeGithub({ "guplem/eva": reference, "you/example-app": target });
    const late: GithubRequest = (path, ...rest) =>
      path.startsWith("repos/you/example-app/labels")
        ? Promise.resolve({ status: 404, body: '{"message":"Not Found"}' })
        : all(path, ...rest);
    const work = start({ githubRequest: late, githubWrite: fakeGithubWrite() }, [url], "vibe-coded");
    const { problems } = await work.setUpRepository(softwareId, url);
    expect(problems).toEqual([
      "GitHub did not show all of the new repository yet. Open Repository setup later, and press Fix all.",
    ]);
  });
});
