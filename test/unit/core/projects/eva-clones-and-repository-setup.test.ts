import { describe, expect, test } from "bun:test";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import type { ProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import { fakeGithub, fakeGithubWrite } from "../../../support/fake-github.ts";
import type { GithubRequest } from "../../../../src/core/projects/repository-facts.ts";
import type { SetupReport } from "../../../../src/core/projects/setup-report.ts";
import { gitEnvironment } from "../../../support/git-sandbox.ts";
import { sandbox, vault, home, eva, useEvaWithExampleProject } from "../../../support/eva-example-project.ts";

useEvaWithExampleProject();

describe("clones of a project", () => {
  test("each repository of a clone shows its branch, and no pull request when gh finds none", async () => {
    await eva.projectWork.newClone("2025-03-02-1015-example-app");
    const clones = await eva.projectWork.clones("2025-03-02-1015-example-app");
    expect(clones).toHaveLength(1);
    expect(clones[0]?.name).toBe("clone-0");
    expect(clones[0]?.repositories).toMatchObject([{ name: "remote", branch: "main", pullRequest: null }]);
  });
});

describe("repository setup", () => {
  const referenceFiles = { "AGENTS.md": "rules", ".claude/settings.json": '{"permissions":{"allow":["Read"]}}' };

  test("each repository of a project gets a report; one that is not on GitHub gets a reason", async () => {
    sandbox.write(
      vault,
      "Projects/2025-04-01-0900-other-app/AGENTS.md",
      `---\ncreated: 2025-04-01T09:00\nstatus: active\nrepos:\n  - https://github.com/owner/other-app.git\n  - ${sandbox.remote}\nrepo_types:\n  https://github.com/owner/other-app.git: vibe-coded\n---\n`,
    );
    const asked: string[] = [];
    const github = fakeGithub({
      "guplem/eva": { files: referenceFiles, labels: ["bug"] },
      "owner/other-app": { files: {}, labels: [] },
    });
    const withGithub = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {},
      engines: [new FakeEngine()],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      githubRequest: (path, raw, fields) => {
        asked.push(path);
        return github(path, raw, fields);
      },
    });
    const reports = await withGithub.projectWork.repositorySetup("2025-04-01-0900-other-app");
    withGithub.stop();
    expect(reports.map((report) => report.slug)).toEqual(["owner/other-app", null]);
    // The report keeps the address of the project file, so a Fix finds the repository again.
    expect(reports[0]?.repositoryUrl).toBe("https://github.com/owner/other-app.git");
    expect(reports[0]?.sections.map((section) => section.title)).toContain("Security");
    const security = reports[0]?.sections.find((section) => section.title === "Security")?.items ?? [];
    expect(security.find((entry) => entry.label === "Dependabot alerts")?.light).toBe("green");
    expect(reports[1]?.problem).toBe("Only a repository on GitHub has a setup report.");
    expect(asked).toContain("repos/guplem/eva");
    expect(String(await withGithub.projectWork.repositorySetup("missing").catch((error: unknown) => error))).toContain(
      "No project",
    );
  });

  test("a reference with an unreadable part, or an archived repository, gives a reason, never false lights", async () => {
    sandbox.write(
      vault,
      "Projects/2025-04-01-0900-other-app/AGENTS.md",
      "---\ncreated: 2025-04-01T09:00\nstatus: active\nrepos:\n  - https://github.com/owner/other-app\nrepo_types:\n  https://github.com/owner/other-app: vibe-coded\n---\n",
    );
    const reportFor = async (github: GithubRequest): Promise<SetupReport | undefined> => {
      const instance = new Eva({
        paths: homePaths(home),
        config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
        secrets: {},
        engines: [new FakeEngine()],
        runner: fakeGh(systemProcessRunner),
        processEnvironment: gitEnvironment,
        now: () => new Date(),
        basePrompt: "Base.",
        githubRequest: github,
      });
      const reports = await instance.projectWork.repositorySetup("2025-04-01-0900-other-app");
      instance.stop();
      return reports[0];
    };
    const target = { files: {}, labels: [] };
    const complete = fakeGithub({
      "guplem/eva": { files: referenceFiles, labels: ["bug"] },
      "owner/other-app": target,
    });
    const noLabels: GithubRequest = (path, raw, fields) =>
      path.startsWith("repos/guplem/eva/labels")
        ? Promise.resolve({ status: 500, body: "" })
        : complete(path, raw, fields);
    expect((await reportFor(noLabels))?.problem).toContain("could not read all of her reference repository");

    const archived = fakeGithub({
      "guplem/eva": { files: referenceFiles, labels: ["bug"] },
      "owner/other-app": { ...target, repository: { archived: true } },
    });
    expect((await reportFor(archived))?.problem).toBe("This repository is archived, so it takes no changes.");
  });

  test("a repository with no known type has no report until the person picks one; standard needs no reference", async () => {
    const projectId = "2025-04-01-0900-other-app";
    const url = "https://github.com/owner/other-app";
    sandbox.write(
      vault,
      `Projects/${projectId}/AGENTS.md`,
      `---\ncreated: 2025-04-01T09:00\nstatus: active\nrepos:\n  - ${url}\nrepo_types:\n  ${url}: retired-type\n---\n`,
    );
    const asked: string[] = [];
    const github = fakeGithub({ "owner/other-app": { files: {}, labels: [] } });
    const instance = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {},
      engines: [new FakeEngine()],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      githubRequest: (path, raw, fields) => {
        asked.push(path);
        return github(path, raw, fields);
      },
    });
    try {
      expect(await instance.projectWork.repositorySetup(projectId)).toEqual([
        { repositoryUrl: url, slug: "owner/other-app", type: null, sections: [], allFixes: null, problem: null },
      ]);
      // Only a look for a widget manifest, so Eva can propose a type.
      expect(asked).toEqual(["repos/owner/other-app/contents/eva-widget.json"]);

      instance.projectWork.setRepositoryType(projectId, url, "standard");
      expect(instance.projects.list().find((project) => project.id === projectId)?.frontMatter.repoTypes).toEqual({
        [url]: "standard",
      });
      const [report] = await instance.projectWork.repositorySetup(projectId);
      expect(report?.type).toBe("standard");
      expect(report?.sections.map((section) => section.title)).toEqual(["Security"]);
      expect(asked).not.toContain("repos/guplem/eva");
    } finally {
      instance.stop();
    }
  });

  test("a repository with no type and an eva-widget.json gets the type widget as a proposal", async () => {
    const projectId = "2025-04-01-0900-other-app";
    const url = "https://github.com/owner/other-app";
    sandbox.write(
      vault,
      `Projects/${projectId}/AGENTS.md`,
      `---\ncreated: 2025-04-01T09:00\nstatus: active\nrepos:\n  - ${url}\n---\n`,
    );
    const instance = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {},
      engines: [new FakeEngine()],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      githubRequest: fakeGithub({ "owner/other-app": { files: { "eva-widget.json": "{}" }, labels: [] } }),
    });
    try {
      const [report] = await instance.projectWork.repositorySetup(projectId);
      expect(report).toMatchObject({ type: null, proposedType: "widget", sections: [] });
    } finally {
      instance.stop();
    }
  });

  test("Fix runs the direct fixes; the rest and the failed fixes go into one chat request", async () => {
    const projectId = "2025-04-01-0900-other-app";
    const url = "https://github.com/owner/other-app";
    const write = (type: string): void =>
      sandbox.write(
        vault,
        `Projects/${projectId}/AGENTS.md`,
        `---\ncreated: 2025-04-01T09:00\nstatus: active\nrepos:\n  - ${url}\nrepo_types:\n  ${url}: ${type}\n---\n`,
      );
    const calls: string[] = [];
    const instance = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {},
      engines: [new FakeEngine()],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      githubRequest: fakeGithub({
        "guplem/eva": { files: referenceFiles, labels: ["bug"] },
        "owner/other-app": {
          files: {},
          labels: [],
          repository: { allow_auto_merge: false },
          security: { hasVulnerabilityAlertsEnabled: false, isSecurityPolicyEnabled: true },
        },
      }),
      githubWrite: (method, path) => {
        calls.push(`${method} ${path}`);
        const refused = method === "PATCH" && path === "repos/owner/other-app";
        return Promise.resolve(refused ? { status: 403, body: '{"message":"No"}' } : { status: 204, body: "" });
      },
    });
    try {
      write("standard");
      expect(await instance.projectWork.fixRepository(projectId, url, null)).toEqual({
        fixed: ["Dependabot alerts"],
        problems: [],
        notes: [],
        chatRequest: null,
      });
      expect(calls).toEqual(["PUT repos/owner/other-app/vulnerability-alerts"]);

      write("vibe-coded");
      calls.length = 0;
      const single = await instance.projectWork.fixRepository(projectId, url, ["Auto-merge"]);
      expect(single.problems).toEqual(["Auto-merge: GitHub refused it (HTTP 403): No"]);
      expect(single.chatRequest).toContain("allow_auto_merge=true");
      expect(single.chatRequest).toContain("GitHub refused them:\n\n- Auto-merge: GitHub refused it (HTTP 403): No");
      const all = await instance.projectWork.fixRepository(projectId, url, null);
      expect(all.fixed).toContain("Dependabot alerts");
      expect(all.chatRequest).toContain("AGENTS.md");
      const unknown = await instance.projectWork.fixRepository(projectId, "https://github.com/owner/none", null).then(
        () => "",
        (error: unknown) => (error instanceof Error ? error.message : ""),
      );
      expect(unknown).toContain("does not list");
    } finally {
      instance.stop();
    }
  });

  test("a chat after Fix all names the pull request that Eva opened, so it opens no second one", async () => {
    const projectId = "2025-04-01-0900-other-app";
    const url = "https://github.com/owner/other-app";
    sandbox.write(
      vault,
      `Projects/${projectId}/AGENTS.md`,
      `---\ncreated: 2025-04-01T09:00\nstatus: active\nrepos:\n  - ${url}\nrepo_types:\n  ${url}: vibe-coded\n---\n`,
    );
    const instance = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {},
      engines: [new FakeEngine()],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      githubRequest: fakeGithub({
        "guplem/eva": {
          files: { ...referenceFiles, ".agents/skills/write-commit/SKILL.md": "# Commits\n" },
          labels: [],
        },
        "owner/other-app": { files: {}, labels: [] },
      }),
      githubWrite: fakeGithubWrite({ requiredChecks: true }),
    });
    try {
      const all = await instance.projectWork.fixRepository(projectId, url, null);
      const note =
        "Skill write-commit: Eva opened the pull request https://github.com/owner/other-app/pull/1. It merges by itself when CI passes.";
      expect(all.notes).toEqual([note]);
      expect(all.chatRequest).toContain(
        `Eva already opened these pull requests. Leave their files as they are:\n\n- ${note}`,
      );
    } finally {
      instance.stop();
    }
  });

  test("when GitHub cannot be read, each report says why", async () => {
    sandbox.write(
      vault,
      "Projects/2025-04-01-0900-other-app/AGENTS.md",
      "---\ncreated: 2025-04-01T09:00\nstatus: active\nrepos:\n  - https://github.com/owner/other-app\nrepo_types:\n  https://github.com/owner/other-app: standard\n---\n",
    );
    const failing: ProcessRunner = { run: () => Promise.reject(new Error("spawn gh ENOENT")) };
    const withoutGh = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {},
      engines: [new FakeEngine()],
      runner: failing,
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
    });
    const reports = await withoutGh.projectWork.repositorySetup("2025-04-01-0900-other-app");
    withoutGh.stop();
    expect(reports[0]?.problem).toContain("press Log in with GitHub");
    expect(reports[0]?.sections).toEqual([]);
  });
});
