import { expect, test } from "bun:test";
import type { Project } from "../../../../src/core/projects/project-catalog.ts";
import { findProject, noClones } from "../../../../src/core/projects/project-lookup.ts";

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
