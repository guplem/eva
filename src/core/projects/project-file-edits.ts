import { join } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import { readTextTolerant, writeFileAtomic } from "../../shared/files.ts";
import { worksInClones } from "../../shared/project-types.ts";
import type { SessionManager } from "../sessions/session-manager.ts";
import type { Project } from "./project-catalog.ts";
import {
  applyProjectDetails,
  checkProjectFile,
  fileVersion,
  hasTypeKey,
  matchFileStyle,
  projectFileOf,
  setRepositoryType,
  type ProjectDetails,
  type ProjectFile,
} from "./project-file.ts";
import { findProject } from "./project-lookup.ts";
import type { RepositoryTypeName } from "./repository-types.ts";

export interface ProjectFileEditsOptions {
  readonly sessions: SessionManager;
  readonly projects: () => Project[];
}

/** The person's edits of a project's `AGENTS.md`, each in one synchronous step from the read to the write. */
export class ProjectFileEdits {
  private readonly options: ProjectFileEditsOptions;

  constructor(options: ProjectFileEditsOptions) {
    this.options = options;
  }

  /** A project's `AGENTS.md` with its version, for the details editor. */
  projectFile(projectId: string): ProjectFile {
    return projectFileOf(projectText(this.projectFilePath(projectId), projectId));
  }

  /** Sets the status, tags, repositories and title. The idle sweep commits the change. */
  saveProjectDetails(projectId: string, version: string, details: ProjectDetails): ProjectFile {
    return this.changeProjectFile(projectId, version, (text) => applyProjectDetails(text, details));
  }

  /** Replaces the whole `AGENTS.md`, with the line endings of the file on disk. */
  saveProjectFile(projectId: string, version: string, edited: string): ProjectFile {
    return this.changeProjectFile(projectId, version, (text) => matchFileStyle(edited, text));
  }

  /**
   * Reads, checks the version, changes and writes in one synchronous step, so no other save
   * can come between the check and the write.
   */
  private changeProjectFile(projectId: string, version: string, change: (text: string) => string): ProjectFile {
    const path = this.projectFilePath(projectId);
    const before = projectText(path, projectId);
    if (fileVersion(before) !== version) {
      throw new EvaError("project_changed", "The project file changed since you opened it. Load it again.");
    }
    const text = change(before);
    checkProjectFile(text);
    this.checkTypeChange(projectId, before, text);
    if (text !== before) writeFileAtomic(path, text);
    return projectFileOf(text);
  }

  /**
   * A chat of a general project or a specialist works in the project folder, and a chat of a
   * software project in a clone. A change to or from software would change the kind of each chat
   * under the person, so it waits for none (#703). General and specialist chats both start in the
   * project folder, so a switch between them keeps every chat (#768).
   */
  private checkTypeChange(projectId: string, before: string, after: string): void {
    const inClones = (text: string): boolean | undefined => {
      const type = projectFileOf(text).details?.type;
      return type === undefined ? undefined : worksInClones(type);
    };
    if (inClones(before) === inClones(after)) return;
    const project = findProject(this.options.projects, projectId);
    if (project.clones.length > 0)
      throw new EvaError("project_invalid", `${project.title} has clones. Delete them before you change its type.`);
    if (this.options.sessions.list().some((chat) => chat.projectId === projectId)) {
      // With no key, `repos` alone makes a project software, so the person may not see the change.
      const hint =
        inClones(after) === true && !hasTypeKey(after)
          ? "Its repos make it a software project. To keep it general, write `type: general`."
          : "Delete them before you change its type.";
      throw new EvaError("project_invalid", `${project.title} has chats. ${hint}`);
    }
  }

  /** The path comes from the project list, never from the id, so an id cannot point outside it. */
  private projectFilePath(projectId: string): string {
    return join(findProject(this.options.projects, projectId).path, "AGENTS.md");
  }

  /** Sets the type of one repository of a project, in its `AGENTS.md`. */
  setRepositoryType(projectId: string, repository: string, type: RepositoryTypeName): ProjectFile {
    const path = this.projectFilePath(projectId);
    const before = projectText(path, projectId);
    const text = setRepositoryType(before, repository, type);
    checkProjectFile(text);
    if (text !== before) writeFileAtomic(path, text);
    return projectFileOf(text);
  }
}

function projectText(path: string, projectId: string): string {
  const text = readTextTolerant(path);
  if (text === null) throw new EvaError("project_not_found", `Eva cannot read the AGENTS.md of ${projectId}.`);
  return text;
}
