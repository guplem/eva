import { afterEach, describe, expect, test } from "bun:test";
import type { ProjectWorkOptions } from "../../../../src/core/projects/project-work.ts";
import { ProjectFileEdits } from "../../../../src/core/projects/project-file-edits.ts";
import { RepositorySetupWork } from "../../../../src/core/projects/repository-setup-work.ts";
import type { RepositoryTypeName } from "../../../../src/core/projects/repository-types.ts";
import { fakeGithub } from "../../../support/fake-github.ts";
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
