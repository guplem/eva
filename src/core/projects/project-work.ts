import type { InBackground } from "../../shared/background.ts";
import type { EffortLevel, EngineName, ModelAlias } from "../../shared/engine-port.ts";
import { EvaError } from "../../shared/errors.ts";
import type { Logger } from "../../shared/logger.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import { worksInClones } from "../../shared/project-types.ts";
import type { ModelCalls } from "../model-calls/model-calls.ts";
import type { ChatSummarizer } from "../sessions/chat-summary.ts";
import type { SessionManager } from "../sessions/session-manager.ts";
import type { SessionRecord } from "../sessions/session-store.ts";
import { ClonePool } from "./clone-pool.ts";
import { CloneUpdates, type CloneFetch } from "./clone-updates.ts";
import { CloneUse } from "./clone-use.ts";
import {
  describeRepository,
  listClones,
  type Clone,
  type CloneDetails,
  type CloneOriginStore,
  type RepositoryBranch,
} from "./clones.ts";
import type { NewProjectSetup } from "./new-project.ts";
import { ProjectBranches, type BranchResult, type ForkFiles, type RetryChoice } from "./project-branches.ts";
import type { Project } from "./project-catalog.ts";
import { ProjectFileEdits } from "./project-file-edits.ts";
import type { ProjectDetails, ProjectFile } from "./project-file.ts";
import { findProject, noClones } from "./project-lookup.ts";
import type { GithubRequest } from "./repository-facts.ts";
import type { GithubWrite } from "./repository-fixes.ts";
import { RepositorySetupWork, type RepositoryFixResult } from "./repository-setup-work.ts";
import type { SetupReport } from "./repository-setup.ts";
import type { RepositoryTypeName } from "./repository-types.ts";

export interface NewChatInput {
  readonly source: SessionRecord["source"];
  /** Without one, the default model of the chat's mode in the settings. */
  readonly model?: ModelAlias;
  /** Without one, the default effort of the chat's mode in the settings. */
  readonly effort?: EffortLevel;
  /** The engine of this chat; without one, the configured default. */
  readonly engine?: EngineName;
  readonly telegramTopicId?: number;
  readonly title?: string;
}

export interface NewProjectChatInput extends NewChatInput {
  readonly projectId: string;
  readonly cloneName?: string;
}

export interface ProjectWorkInput {
  readonly projectId: string;
  readonly request: string;
  /** The Assistant chat that receives the result, or null. */
  readonly reportToSessionId: string | null;
}

export interface ProjectWorkOptions {
  readonly sessions: SessionManager;
  /** The environment of the engines' turns, which names their config folders. */
  readonly engineEnvironment?: Readonly<Record<string, string>>;
  /** Writes a summary when a chat that moves to another clone cannot take its history along. */
  readonly summarizer?: Pick<ChatSummarizer, "summarize">;
  /** The projects of the vault now. */
  readonly projects: () => Project[];
  readonly defaultEngine: EngineName;
  readonly runner: ProcessRunner;
  /** The environment of Eva's own git and `gh` commands. */
  readonly gitEnvironment: Record<string, string>;
  readonly cloneOrigins: CloneOriginStore;
  /** Runs a task that nobody awaits, and logs its failure (lesson 50). */
  readonly inBackground: InBackground;
  /** One GET of the GitHub API, for the setup report. Default: `gh api`. */
  readonly githubRequest?: GithubRequest;
  /** One call of the GitHub API that changes a repository, for its direct fixes. Default: `gh api`. */
  readonly githubWrite?: GithubWrite;
  /** Writes a commit message when the person leaves the note empty. Without it, a plain message. */
  readonly modelCalls?: Pick<ModelCalls, "ask">;
  readonly logger?: Logger;
  /** Called after a clone folder appears or goes, such as for the Windows Search rules (#942). */
  readonly onClonesChanged?: () => void;
  /** The folder of the chats' package caches (#1149). A deleted clone's cache goes with it (#1159). */
  readonly toolCacheRoot?: string;
}

/** The number of characters of a project answer that the report to the Assistant chat keeps. */
const reportTextLimit = 3_000;

/**
 * The projects of a running Eva: Project chats, the clone that each one gets, and project work that
 * reports to an Assistant chat. The parts hold the clones, the branches in a new clone, the setup report
 * of the repositories and the edits of `AGENTS.md`. This class passes their calls on.
 */
export class ProjectWork {
  private readonly options: ProjectWorkOptions;
  private readonly use: CloneUse;
  private readonly pool: ClonePool;
  private readonly updates: CloneUpdates;
  private readonly branches: ProjectBranches;
  private readonly repositories: RepositorySetupWork;
  private readonly files: ProjectFileEdits;

  constructor(options: ProjectWorkOptions) {
    this.options = options;
    this.use = new CloneUse(options.sessions);
    this.pool = new ClonePool(options, this.use);
    this.updates = new CloneUpdates(options, this.use);
    this.branches = new ProjectBranches(options, this.pool);
    this.repositories = new RepositorySetupWork(options, (projectId, request) =>
      this.start({ projectId, request, reportToSessionId: null }),
    );
    this.files = new ProjectFileEdits(options);
  }

  /** A Project chat in the named clone, or in a free clone, or in a new clone. */
  async createSession(input: NewProjectChatInput): Promise<SessionRecord> {
    const project = findProject(this.options.projects, input.projectId);
    if (!worksInClones(project.frontMatter.type)) {
      if (input.cloneName !== undefined) throw noClones(project.frontMatter.type);
      return this.folderChat(project, input);
    }
    const inClone = (clone: Clone | undefined): SessionRecord => {
      if (clone === undefined)
        throw new EvaError("project_not_found", `Project ${project.id} has no clone ${input.cloneName ?? ""}.`);
      // A clone has one chat tree (issue 521): a second open chat would share its branches.
      if (this.use.chatsIn(clone).some((chat) => !chat.closed))
        throw new EvaError("session_busy", `Clone ${clone.name} already has an open chat. Start a new chat instead.`);
      return this.options.sessions.createSession({
        mode: "project",
        engine: input.engine ?? this.options.defaultEngine,
        ...(input.model === undefined ? {} : { model: input.model }),
        ...(input.effort === undefined ? {} : { effort: input.effort }),
        startFolder: clone.path,
        source: input.source,
        projectId: project.id,
        clone: clone.name,
      });
    };
    if (input.cloneName !== undefined) {
      const name = input.cloneName;
      // Inside the clone choice, so a reuse cannot reset the clone under the new chat.
      return this.pool.oneCloneChoiceAtATime(project, async () => {
        const clone = listClones(project.path).find((candidate) => candidate.name === name);
        if (clone !== undefined && this.use.isReserved(clone))
          throw new EvaError("session_busy", `Eva is preparing clone ${clone.name}. Try again in a moment.`);
        // A clone with only closed chats gets the same reset as a free one, so no new chat starts on an old branch.
        const chats = clone === undefined ? [] : this.use.chatsIn(clone);
        if (clone === undefined || chats.length === 0 || chats.some((chat) => !chat.closed)) return inClone(clone);
        const ready = await this.pool.reuse(project, clone);
        if (ready === null)
          throw new EvaError(
            "session_busy",
            `Eva could not prepare clone ${clone.name} for a new chat. Start a new chat instead.`,
          );
        return inClone(ready);
      });
    }
    // The chat exists before the next choice starts, so its creation already keeps the clone.
    return this.pool.oneCloneChoiceAtATime(project, async () => inClone(await this.pool.freeOrNewClone(project)));
  }

  /**
   * A chat in the folder of a general project or a specialist (#703, #768). It has no clone: it
   * saves its work in the vault. Only the vault reaches the person's other machines, so such a
   * project elsewhere gets no chat.
   */
  private folderChat(project: Project, input: NewChatInput & { reportsTo?: string }): SessionRecord {
    if (project.vaultFolder === null)
      throw new EvaError(
        "project_invalid",
        `${project.title} is outside the vault, so Eva cannot sync it. Move it to the vault's Projects folder.`,
      );
    return this.options.sessions.createSession({
      mode: "project",
      engine: input.engine ?? this.options.defaultEngine,
      ...(input.model === undefined ? {} : { model: input.model }),
      ...(input.effort === undefined ? {} : { effort: input.effort }),
      startFolder: project.path,
      source: input.source,
      projectId: project.id,
      ...(input.reportsTo === undefined ? {} : { reportsTo: input.reportsTo }),
    });
  }

  /**
   * Gives work to a project: a Project chat in a free clone runs the request, and its
   * result goes back to the Assistant chat that asked, as a new message.
   */
  async start(input: ProjectWorkInput): Promise<SessionRecord> {
    const project = findProject(this.options.projects, input.projectId);
    const sessions = this.options.sessions;
    const reportsTo = input.reportToSessionId === null ? {} : { reportsTo: input.reportToSessionId };
    // A general project and a specialist do the work in their own folder, with no clone (#703, #768).
    const clone = !worksInClones(project.frontMatter.type)
      ? null
      : // The reservation happens inside the choice, so a second work cannot pick the same clone.
        await this.pool.oneCloneChoiceAtATime(project, async () => {
          const chosen = await this.pool.freeOrNewClone(project);
          this.use.reserve(chosen);
          return chosen;
        });
    const session =
      clone === null
        ? this.folderChat(project, { source: "cli", ...reportsTo })
        : sessions.createSession({
            mode: "project",
            engine: this.options.defaultEngine,
            startFolder: clone.path,
            source: "cli",
            projectId: project.id,
            clone: clone.name,
            ...reportsTo,
          });
    // Before the work starts, so a front end can show the Project chat with its first message.
    if (input.reportToSessionId !== null)
      sessions.announceProjectWork(input.reportToSessionId, {
        projectId: project.id,
        projectSessionId: session.id,
        request: input.request,
      });
    this.options.inBackground("Project work", async () => {
      try {
        // At once, so the chat is busy and cannot go. A specialist's turn itself waits for the asking turn.
        await sessions.send(session.id, input.request);
      } finally {
        if (clone !== null) this.use.release(clone);
      }
      if (input.reportToSessionId === null) return;
      // The person may delete either chat while the work runs: the Project chat then keeps the result.
      const exists = (id: string): boolean => sessions.list().some((candidate) => candidate.id === id);
      // A delete of the asking branch moves the report to the fork that took its place (issue 647).
      const reportTo = (exists(session.id) ? sessions.get(session.id).reportsTo : null) ?? input.reportToSessionId;
      const last = exists(session.id) ? sessions.get(session.id).turns.at(-1) : undefined;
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
          projectChat: session.id,
        });
        return;
      }
      const place =
        clone === null ? "project folder" : [`clone ${clone.name}`, ...details.map(repositoryPlace)].join("; ");
      const report = {
        projectId: project.id,
        projectTitle: project.title,
        projectSessionId: session.id,
        request: input.request,
        clone: clone?.name ?? null,
        repositories: details.map(({ name, branch, pullRequest }) => ({ name, branch, pullRequest })),
        failed,
        result: result.slice(-reportTextLimit),
        resultCut: result.length > reportTextLimit,
      };
      await sessions.send(
        reportTo,
        `[Project work finished: ${project.id}, ${place}, chat ${session.id}]\n\n${capReportText(result)}`,
        "eva",
        { projectReport: report },
      );
    });
    return session;
  }

  /** The git state of each repository of a Project chat's clone folder, for a chat summary, or null when git fails. */
  gitState(folder: string): Promise<string | null> {
    return this.updates.gitState(folder);
  }

  /** A fork of a chat at one answer, in the same clone or in a new one (issue 523). */
  fork(sessionId: string, atMessageId: string, files: ForkFiles = "same-clone"): Promise<BranchResult> {
    return this.branches.fork(sessionId, atMessageId, files);
  }

  /** A retry of a turn, which undoes the turn's files, keeps them, or runs in a new clone (issue 523). */
  retry(sessionId: string, turnIndex: number, files: RetryChoice = "keep"): Promise<BranchResult> {
    return this.branches.retry(sessionId, turnIndex, files);
  }

  /** The setup report of each repository of a project, by the repository's type. */
  repositorySetup(projectId: string): Promise<SetupReport[]> {
    return this.repositories.repositorySetup(projectId);
  }

  /** Runs the direct fixes of the named items of a repository's report, or of every red and yellow item. */
  fixRepository(projectId: string, repository: string, items: readonly string[] | null): Promise<RepositoryFixResult> {
    return this.repositories.fixRepository(projectId, repository, items);
  }

  /** The setup of a new repository, by its type. The rest of its report goes to a Project chat. */
  setUpRepository(projectId: string, url: string): Promise<NewProjectSetup> {
    return this.repositories.setUpRepository(projectId, url);
  }

  /** Sets the type of one repository of a project, in its `AGENTS.md`. */
  setRepositoryType(projectId: string, repository: string, type: RepositoryTypeName): ProjectFile {
    return this.files.setRepositoryType(projectId, repository, type);
  }

  /** The clones of a project, with the branch, pull request, changes and sync of each repository. */
  clones(projectId: string): Promise<CloneDetails[]> {
    return this.updates.clones(projectId);
  }

  /** Fetches each repository, then gives the clones with fresh counts and the fetches that failed. */
  fetchClones(projectId: string): Promise<CloneFetch> {
    return this.updates.fetchClones(projectId);
  }

  /** A fast-forward pull of one repository of a clone. */
  pullClone(projectId: string, cloneName: string, repositoryName: string): Promise<void> {
    return this.updates.pullClone(projectId, cloneName, repositoryName);
  }

  /** Pulls each repository that is behind and has no running chat. One failure does not stop the others. */
  pullClones(projectId: string): Promise<CloneFetch> {
    return this.updates.pullClones(projectId);
  }

  /** Commits every change of one repository of a clone and pushes its branch. */
  pushClone(
    projectId: string,
    cloneName: string,
    repositoryName: string,
    note: string,
  ): Promise<{ readonly message: string }> {
    return this.updates.pushClone(projectId, cloneName, repositoryName, note);
  }

  /** True while Eva pulls or pushes any repository in the clone folder, so an undo waits (issue 523). */
  isSyncingFolder(clonePath: string): boolean {
    return this.use.isSyncingFolder(clonePath);
  }

  /** Clones every repository of a project into its next free clone folder (the "New clone" button). */
  newClone(projectId: string): Promise<Clone> {
    return this.pool.newClone(projectId);
  }

  /** Deletes a clone folder and its chats with their forks, and returns the ids of the deleted chats. */
  deleteClone(projectId: string, cloneName: string): Promise<{ deletedChats: string[] }> {
    return this.pool.deleteClone(projectId, cloneName);
  }

  /** A project's `AGENTS.md` with its version, for the details editor. */
  projectFile(projectId: string): ProjectFile {
    return this.files.projectFile(projectId);
  }

  /** Sets the status, tags, repositories and title. The idle sweep commits the change. */
  saveProjectDetails(projectId: string, version: string, details: ProjectDetails): ProjectFile {
    return this.files.saveProjectDetails(projectId, version, details);
  }

  /** Replaces the whole `AGENTS.md`, with the line endings of the file on disk. */
  saveProjectFile(projectId: string, version: string, edited: string): ProjectFile {
    return this.files.saveProjectFile(projectId, version, edited);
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
