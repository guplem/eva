import type { InBackground } from "../../../shared/background.ts";
import type { EngineName } from "../../../shared/engine-port.ts";
import type { Logger } from "../../../shared/logger.ts";
import type { ProcessRunner } from "../../../shared/process-runner.ts";
import { worksInClones } from "../../../shared/project-types.ts";
import type { SessionManager } from "../../sessions/session-manager.ts";
import type { SessionRecord } from "../../sessions/session-store.ts";
import type { ClonePool } from "../clone-pool.ts";
import type { CloneUse } from "../clone-use.ts";
import { describeRepository, listClones, type Clone, type RepositoryBranch } from "../clones.ts";
import { openFolderChat } from "../folder-chat.ts";
import { findProject, type Project } from "../project-catalog.ts";

export interface ProjectWorkInput {
  readonly projectId: string;
  readonly request: string;
  /** The Assistant chat that receives the result, or null. */
  readonly reportToSessionId: string | null;
}

export interface GiveWorkToProjectOptions {
  readonly sessions: SessionManager;
  /** The projects of the vault now. */
  readonly projects: () => Project[];
  readonly defaultEngine: EngineName;
  readonly runner: ProcessRunner;
  /** The environment of Eva's own git and `gh` commands. */
  readonly gitEnvironment: Record<string, string>;
  /** Runs a task that nobody awaits, and logs its failure (lesson 50). */
  readonly inBackground: InBackground;
  readonly logger?: Logger;
}

/** The number of characters of a project answer that the report to the Assistant chat keeps. */
const reportTextLimit = 3_000;

/**
 * Use case: Eva gives work to a project. A Project chat in a free clone runs the request, and its
 * result goes back to the Assistant chat that asked, as a new message.
 */
export class GiveWorkToProject {
  private readonly options: GiveWorkToProjectOptions;
  private readonly pool: ClonePool;
  private readonly use: CloneUse;

  constructor(options: GiveWorkToProjectOptions, pool: ClonePool, use: CloneUse) {
    this.options = options;
    this.pool = pool;
    this.use = use;
  }

  /** Resolves with the Project chat when its work starts. The work and its report go on in the background. */
  async run(input: ProjectWorkInput): Promise<SessionRecord> {
    const project = findProject(this.options.projects, input.projectId);
    // A general project and a specialist do the work in their own folder, with no clone (#703, #768).
    const clone = worksInClones(project.frontMatter.type) ? await this.takeClone(project) : null;
    const chat = this.openChat(project, clone, input);
    // Before the work starts, so a front end can show the Project chat with its first message.
    this.announce(project, chat, input);
    this.options.inBackground("Project work", async () => {
      await this.work(chat, clone, input);
      if (input.reportToSessionId !== null) await this.report(project, chat, clone, input, input.reportToSessionId);
    });
    return chat;
  }

  /** The reservation happens inside the choice, so a second work cannot pick the same clone. */
  private takeClone(project: Project): Promise<Clone> {
    return this.pool.oneCloneChoiceAtATime(project, async () => {
      const chosen = await this.pool.freeOrNewClone(project);
      this.use.reserve(chosen);
      return chosen;
    });
  }

  private openChat(project: Project, clone: Clone | null, input: ProjectWorkInput): SessionRecord {
    const reportsTo = input.reportToSessionId === null ? {} : { reportsTo: input.reportToSessionId };
    if (clone === null) return openFolderChat(this.options, project, { source: "cli", ...reportsTo });
    try {
      return this.options.sessions.createSession({
        mode: "project",
        engine: this.options.defaultEngine,
        startFolder: clone.path,
        source: "cli",
        projectId: project.id,
        clone: clone.name,
        ...reportsTo,
      });
    } catch (error) {
      // No work starts, so nothing else gives the clone back. It would stay taken until Eva restarts.
      this.use.release(clone);
      throw error;
    }
  }

  private announce(project: Project, chat: SessionRecord, input: ProjectWorkInput): void {
    if (input.reportToSessionId === null) return;
    this.options.sessions.announceProjectWork(input.reportToSessionId, {
      projectId: project.id,
      projectSessionId: chat.id,
      request: input.request,
    });
  }

  private async work(chat: SessionRecord, clone: Clone | null, input: ProjectWorkInput): Promise<void> {
    try {
      // At once, so the chat is busy and cannot go. A specialist's turn itself waits for the asking turn.
      await this.options.sessions.send(chat.id, input.request);
    } finally {
      if (clone !== null) this.use.release(clone);
    }
  }

  private async report(
    project: Project,
    chat: SessionRecord,
    clone: Clone | null,
    input: ProjectWorkInput,
    askingChatId: string,
  ): Promise<void> {
    const sessions = this.options.sessions;
    // The person may delete either chat while the work runs: the Project chat then keeps the result.
    const exists = (id: string): boolean => sessions.list().some((candidate) => candidate.id === id);
    // A delete of the asking branch moves the report to the fork that took its place (issue 647).
    const reportTo = (exists(chat.id) ? sessions.get(chat.id).reportsTo : null) ?? askingChatId;
    const last = exists(chat.id) ? sessions.get(chat.id).turns.at(-1) : undefined;
    const failed = last?.failure !== null;
    const result = failed ? `It failed: ${last?.failure ?? "no answer"}` : last.answerText;
    const details = await Promise.all(
      listClones(project.path)
        .find((candidate) => candidate.path === clone?.path)
        ?.repositories.map((repository) =>
          describeRepository(repository, this.options.runner, this.options.gitEnvironment),
        ) ?? [],
    );
    if (!exists(reportTo)) {
      this.options.logger?.log("info", "The project work ended, but its asking chat is gone.", {
        projectChat: chat.id,
      });
      return;
    }
    const place =
      clone === null ? "project folder" : [`clone ${clone.name}`, ...details.map(repositoryPlace)].join("; ");
    const report = {
      projectId: project.id,
      projectTitle: project.title,
      projectSessionId: chat.id,
      request: input.request,
      clone: clone?.name ?? null,
      repositories: details.map(({ name, branch, pullRequest }) => ({ name, branch, pullRequest })),
      failed,
      result: result.slice(-reportTextLimit),
      resultCut: result.length > reportTextLimit,
    };
    await sessions.send(
      reportTo,
      `[Project work finished: ${project.id}, ${place}, chat ${chat.id}]\n\n${capReportText(result)}`,
      "eva",
      { projectReport: report },
    );
  }
}

/** Keeps the end of a long project answer: the end usually holds the result, and a phone chat stays short. */
function capReportText(text: string): string {
  if (text.length <= reportTextLimit) return text;
  return `(The answer is longer. The full answer is in the project chat.)\n\n…${text.slice(-reportTextLimit)}`;
}

/** Such as `example-web on branch fix-login with pull request #42`, for the report of project work. */
function repositoryPlace(repository: RepositoryBranch): string {
  return [
    repository.name,
    ...(repository.branch === null ? [] : [`on branch ${repository.branch}`]),
    ...(repository.pullRequest === null ? [] : [`with pull request #${String(repository.pullRequest)}`]),
  ].join(" ");
}
