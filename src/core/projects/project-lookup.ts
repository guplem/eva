/** Finds the project of a request, and the error for one that has no clones. */
import { EvaError } from "../../shared/errors.ts";
import { projectTypeNoun, type ProjectType } from "../../shared/project-types.ts";
import type { Project } from "./project-catalog.ts";

export function findProject(projects: () => Project[], projectId: string): Project {
  const project = projects().find((candidate) => candidate.id === projectId);
  if (project === undefined) throw new EvaError("project_not_found", `No project ${projectId} in the vault.`);
  return project;
}

/**
 * A general project and a specialist save their work in the vault, so they never get a clone (#703,
 * #768). Null names no type, for a chat whose project Eva did not read.
 */
export function noClones(type: ProjectType | null): EvaError {
  const subject = type === null ? "This project" : projectTypeNoun(type, true);
  return new EvaError("project_invalid", `${subject} has no clones: its chats work in the project folder.`);
}
