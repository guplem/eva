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
import { listClones, type Clone, type CloneDetails, type CloneOriginStore } from "./clones.ts";
import { openFolderChat } from "./folder-chat.ts";
import type { NewProjectSetup } from "./new-project.ts";
import { ProjectBranches, type BranchResult, type ForkFiles, type RetryChoice } from "./project-branches.ts";
import { findProject, noClones, type Project } from "./project-catalog.ts";
import { ProjectFileEdits } from "./project-file-edits.ts";
import type { ProjectDetails, ProjectFile } from "./project-file.ts";
import type { GithubRequest } from "./repository-facts.ts";
import type { GithubWrite } from "./repository-fixes.ts";
import { RepositorySetupWork, type RepositoryFixResult } from "./repository-setup-work.ts";
import type { RepositoryTypeName } from "./repository-types.ts";
import type { SetupReport } from "./setup-report.ts";
import { GiveWorkToProject, type ProjectWorkInput } from "./use-cases/give-work-to-project.ts";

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
  private readonly giveWork: GiveWorkToProject;

  constructor(options: ProjectWorkOptions) {
    this.options = options;
    this.use = new CloneUse(options.sessions);
    this.pool = new ClonePool(options, this.use);
    this.updates = new CloneUpdates(options, this.use);
    this.branches = new ProjectBranches(options, this.pool);
    this.giveWork = new GiveWorkToProject(options, this.pool, this.use);
    this.repositories = new RepositorySetupWork(options, (projectId, request) =>
      this.giveWork.run({ projectId, request, reportToSessionId: null }),
    );
    this.files = new ProjectFileEdits(options);
  }

  /** A Project chat in the named clone, or in a free clone, or in a new clone. */
  async createSession(input: NewProjectChatInput): Promise<SessionRecord> {
    const project = findProject(this.options.projects, input.projectId);
    if (!worksInClones(project.frontMatter.type)) {
      if (input.cloneName !== undefined) throw noClones(project.frontMatter.type);
      return openFolderChat(this.options, project, input);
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

  /** Gives work to a project. Its result goes back to the Assistant chat that asked. */
  start(input: ProjectWorkInput): Promise<SessionRecord> {
    return this.giveWork.run(input);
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
