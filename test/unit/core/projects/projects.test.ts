import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Projects, type ProjectsOptions } from "../../../../src/core/projects/projects.ts";
import type { NewProjectInput } from "../../../../src/core/projects/new-project.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";

let vault: string;
beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-projects-"));
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function projectsOf(vaultPath: string | null): Projects {
  const options: ProjectsOptions = {
    vaultPath,
    projectRoots: [],
    timeZone: "UTC",
    now: () => new Date("2026-01-02T03:04:05Z"),
    githubToken: () => undefined,
    driveInputs: () => {
      throw new Error("not used");
    },
    setUpRepository: () => Promise.resolve({ sessionId: null, problems: [] }),
    startChat: () => Promise.resolve("s1"),
  };
  return new Projects(options);
}

const withRepository: NewProjectInput = {
  name: "App",
  description: "",
  status: "active",
  tags: [],
  drive: false,
  type: "software",
  repository: { type: "standard", visibility: "private" },
};

describe("Projects", () => {
  test("lists nothing with no vault", () => {
    expect(projectsOf(null).list()).toEqual([]);
  });

  test("throws vault_not_found at once from create, not as a rejected promise", () => {
    let code: string | null = null;
    try {
      void projectsOf(null).create({} as NewProjectInput);
    } catch (error) {
      code = isEvaError(error) ? error.code : "other";
    }
    expect(code).toBe("vault_not_found");
  });

  test("reports github_failed when a repository is asked for and no token is saved", async () => {
    const result = await projectsOf(vault).create(withRepository);
    expect(JSON.stringify(result)).toContain("GitHub");
  });
});
