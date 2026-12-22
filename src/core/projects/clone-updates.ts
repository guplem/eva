import type { EngineName } from "../../shared/engine-port.ts";
import { EvaError, isEvaError } from "../../shared/errors.ts";
import type { Logger } from "../../shared/logger.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import type { ModelCalls } from "../model-calls/model-calls.ts";
import type { SessionManager } from "../sessions/session-manager.ts";
import {
  commitAndPush,
  describeChanges,
  fallbackCommitMessage,
  fetchClone,
  pullClone,
  readSyncState,
  readyToPush,
} from "./clone-sync.ts";
import type { CloneUse } from "./clone-use.ts";
import {
  countChanges,
  describeRepository,
  listClones,
  listRepositories,
  readGitState,
  type Clone,
  type CloneDetails,
  type CloneRepository,
} from "./clones.ts";
import type { Project } from "./project-catalog.ts";
import { findProject } from "./project-lookup.ts";

/** The clones after a fetch or a pull, and a reason for each clone that failed. */
export interface CloneFetch {
  readonly clones: CloneDetails[];
  readonly problems: string[];
}

const commitMessagePrompt = [
  "You write git commit messages. Answer with the message only, with no quotes and no code fence.",
  "Write one subject line of at most 72 characters, in the imperative mood, such as: Add the login page.",
  "Add a short body after a blank line only when the subject cannot say why.",
  "Follow the style and the language of the recent commits of the repository.",
].join("\n");

export interface CloneUpdatesOptions {
  readonly sessions: SessionManager;
  readonly projects: () => Project[];
  readonly defaultEngine: EngineName;
  readonly runner: ProcessRunner;
  readonly gitEnvironment: Record<string, string>;
  readonly modelCalls?: Pick<ModelCalls, "ask">;
  readonly logger?: Logger;
}

/** The git state of the clones, and the fetch, pull and push that the person asks for on the project page. */
export class CloneUpdates {
  private readonly options: CloneUpdatesOptions;
  private readonly use: CloneUse;

  constructor(options: CloneUpdatesOptions, use: CloneUse) {
    this.options = options;
    this.use = use;
  }

  /**
   * The git state of each repository of a Project chat's clone folder, for a chat summary, or null when
   * git fails for each one. The clone folder itself is no repository: git there would read the vault.
   */
  async gitState(folder: string): Promise<string | null> {
    const states = await Promise.all(
      listRepositories(folder).map(async (repository) => {
        const state = await readGitState(repository.path, this.options.runner, this.options.gitEnvironment);
        return state === null ? null : `Repository ${repository.name}:\n${state}`;
      }),
    );
    const known = states.filter((state) => state !== null);
    return known.length === 0 ? null : known.join("\n\n");
  }

  /** The clones of a project, with the branch, pull request, changes and sync of each repository. */
  async clones(projectId: string): Promise<CloneDetails[]> {
    const project = findProject(this.options.projects, projectId);
    return Promise.all(listClones(project.path).map((clone) => this.describe(clone)));
  }

  private async describe(clone: Clone): Promise<CloneDetails> {
    const { runner, gitEnvironment } = this.options;
    const repositories = await Promise.all(
      clone.repositories.map(async (repository) => {
        const [details, changes, sync] = await Promise.all([
          describeRepository(repository, runner, gitEnvironment),
          countChanges(repository, runner, gitEnvironment),
          readSyncState(repository, runner, gitEnvironment),
        ]);
        return { ...details, ...sync, changes };
      }),
    );
    return { name: clone.name, path: clone.path, index: clone.index, repositories };
  }

  /** Fetches each repository, then gives the clones with fresh counts and the fetches that failed. */
  async fetchClones(projectId: string): Promise<CloneFetch> {
    const project = findProject(this.options.projects, projectId);
    const { runner, gitEnvironment } = this.options;
    const reasons = await Promise.all(
      listClones(project.path).flatMap((clone) =>
        clone.repositories.map(async (repository) => {
          const reason = await fetchClone(repository, runner, gitEnvironment);
          return reason === null ? null : `${clone.name}/${repository.name}: ${reason}`;
        }),
      ),
    );
    return { clones: await this.clones(projectId), problems: reasons.filter((reason) => reason !== null) };
  }

  /** A fast-forward pull of one repository of a clone. */
  async pullClone(projectId: string, cloneName: string, repositoryName: string): Promise<void> {
    const { repository } = this.idleRepository(projectId, cloneName, repositoryName);
    await this.use.oneSyncAtATime(repository, () =>
      pullClone(repository, this.options.runner, this.options.gitEnvironment),
    );
  }

  /** Pulls each repository that is behind and has no running chat. One failure does not stop the others. */
  async pullClones(projectId: string): Promise<CloneFetch> {
    const project = findProject(this.options.projects, projectId);
    const { runner, gitEnvironment } = this.options;
    const reasons = await Promise.all(
      (await this.clones(projectId)).flatMap((clone) =>
        clone.repositories
          .filter((repository) => (repository.behind ?? 0) > 0)
          .map(async (repository) => {
            try {
              this.idleRepository(project.id, clone.name, repository.name);
              await this.use.oneSyncAtATime(repository, () => pullClone(repository, runner, gitEnvironment));
              return null;
            } catch (error) {
              if (!isEvaError(error)) throw error;
              return error.message;
            }
          }),
      ),
    );
    return { clones: await this.clones(projectId), problems: reasons.filter((reason) => reason !== null) };
  }

  /**
   * Commits every change of one repository of a clone and pushes its branch. With an empty note, a
   * model writes the message from the diff, and a plain message stands in when no model answers.
   */
  async pushClone(
    projectId: string,
    cloneName: string,
    repositoryName: string,
    note: string,
  ): Promise<{ readonly message: string }> {
    const { repository } = this.idleRepository(projectId, cloneName, repositoryName);
    const { runner, gitEnvironment } = this.options;
    return this.use.oneSyncAtATime(repository, async () => {
      const trimmed = note.trim();
      // A repository that Eva cannot push safely fails here, before a model call that would be lost.
      const { files } = await readyToPush(repository, runner, gitEnvironment);
      const message = trimmed.length > 0 || files.length === 0 ? trimmed : await this.commitMessage(repository);
      // The model call takes seconds, and a chat may start a turn meanwhile.
      this.idleRepository(projectId, cloneName, repositoryName);
      await commitAndPush(repository, message, runner, gitEnvironment);
      return { message };
    });
  }

  private async commitMessage(repository: CloneRepository): Promise<string> {
    const changes = await describeChanges(repository, this.options.runner, this.options.gitEnvironment);
    const fallback = fallbackCommitMessage(changes.files);
    const modelCalls = this.options.modelCalls;
    if (modelCalls === undefined) return fallback;
    const engine = this.options.defaultEngine;
    const result = await modelCalls.ask({
      engine,
      model: "haiku",
      systemPrompt: commitMessagePrompt,
      prompt: "Write the commit message for these changes.",
      context: {
        files: changes.files.join("\n"),
        diff: changes.diff,
        "recent-commits": changes.recentSubjects.join("\n"),
      },
    });
    if (!result.ok) {
      this.options.logger?.log("warn", `A commit message failed: ${result.reason}`);
      return fallback;
    }
    return cleanCommitMessage(result.text) ?? fallback;
  }

  /** A repository of a clone with no running chat: git must not change files under a turn. */
  private idleRepository(
    projectId: string,
    cloneName: string,
    repositoryName: string,
  ): { readonly clone: Clone; readonly repository: CloneRepository } {
    const project = findProject(this.options.projects, projectId);
    const clone = listClones(project.path).find((candidate) => candidate.name === cloneName);
    if (clone === undefined)
      throw new EvaError("project_not_found", `Project ${project.id} has no clone ${cloneName}.`);
    // The path comes from the clone's list, never from the name, so a name cannot point outside it.
    const repository = clone.repositories.find((candidate) => candidate.name === repositoryName);
    if (repository === undefined)
      throw new EvaError("project_not_found", `Clone ${clone.name} has no repository ${repositoryName}.`);
    const sessions = this.options.sessions;
    if (this.use.isReserved(clone) || this.use.chatsIn(clone).some((chat) => sessions.isBusy(chat.id)))
      throw new EvaError("session_busy", `Eva is working in ${clone.name}. Try again when she finishes.`);
    return { clone, repository };
  }
}

/**
 * A model can wrap the message in a code fence or quotes, or add a label. The first line is the
 * subject, and a body may follow it.
 */
function cleanCommitMessage(text: string): string | null {
  const lines = text
    .trim()
    .replace(/^```[\w-]*\s*\n?|\n?```$/g, "")
    .split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim().length > 0);
  if (start === -1) return null;
  const subject = (lines[start] ?? "")
    .trim()
    .replace(/^(commit\s+)?(message|subject)\s*:\s*/i, "")
    .replace(/^["'`]+|["'`]+$/g, "")
    .trim();
  if (subject.length === 0) return null;
  const body = lines
    .slice(start + 1)
    .join("\n")
    .trim();
  return body.length === 0 ? subject : `${subject}\n\n${body}`;
}
