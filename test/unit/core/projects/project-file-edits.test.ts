import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ProjectFileEdits } from "../../../../src/core/projects/project-file-edits.ts";
import { folderId, projectParts, softwareId, type ProjectParts } from "../../../support/project-parts.ts";

const url = "https://github.com/you/example-app";
let parts: ProjectParts;
let edits: ProjectFileEdits;
beforeEach(() => {
  parts = projectParts([url]);
  edits = new ProjectFileEdits(parts.options);
});
afterEach(() => parts.dispose());

const onDisk = (): string => readFileSync(join(parts.projectPath, "AGENTS.md"), "utf8");

test("a save needs the version that the person opened", () => {
  const { text, version } = edits.projectFile(softwareId);
  const saved = edits.saveProjectFile(softwareId, version, text.replace("# Example App", "# Example Shop"));
  expect(onDisk()).toContain("# Example Shop");
  expect(saved.version).not.toBe(version);
  expect(() => edits.saveProjectFile(softwareId, version, text)).toThrow("changed since you opened it");
  expect(onDisk()).toContain("# Example Shop");
});

test("the details form changes only its own fields", () => {
  const { details, version } = edits.projectFile(softwareId);
  if (details === null) throw new Error("The test needs readable details.");
  edits.saveProjectDetails(softwareId, version, { ...details, status: "paused" });
  expect(onDisk()).toContain("status: paused");
  expect(onDisk()).toContain(url);
});

test("the type of a repository goes to the project file", () => {
  expect(edits.setRepositoryType(softwareId, url, "standard").version).toBe(edits.projectFile(softwareId).version);
  expect(onDisk()).toContain("standard");
});

test("a project with clones or chats keeps its kind (#703)", () => {
  const { text, version } = edits.projectFile(softwareId);
  const general = text.replace("status: active", "status: active\ntype: general");
  const chat = { mode: "project" as const, engine: "claude-code" as const, source: "web" as const };
  const session = parts.sessions.createSession({ ...chat, startFolder: parts.projectPath, projectId: softwareId });
  expect(() => edits.saveProjectFile(softwareId, version, general)).toThrow("Delete them before you change its type.");
  parts.sessions.delete(session.id);
  mkdirSync(join(parts.projectPath, "repos", "clone-0"), { recursive: true });
  expect(() => edits.saveProjectFile(softwareId, version, general)).toThrow("has clones");
  rmSync(join(parts.projectPath, "repos"), { recursive: true });
  expect(edits.saveProjectFile(softwareId, version, general).details?.type).toBe("general");
  // With no type, the list of repositories alone would make it software again.
  parts.sessions.createSession({ ...chat, startFolder: parts.projectPath, projectId: softwareId });
  const now = edits.projectFile(softwareId);
  expect(() => edits.saveProjectFile(softwareId, now.version, text)).toThrow("write `type: general`");
});

test("a project that is gone has its own error", () => {
  expect(() => edits.projectFile("gone")).toThrow("No project gone in the vault.");
  expect(edits.projectFile(folderId).details?.type).toBe("general");
});
