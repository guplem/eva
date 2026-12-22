import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { InBackground } from "../../shared/background.ts";
import type { EngineName } from "../../shared/engine-port.ts";
import { EvaError, isEvaError } from "../../shared/errors.ts";
import type { Logger } from "../../shared/logger.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import { worksInClones } from "../../shared/project-types.ts";
import { cheapestModel, type ModelCalls } from "../model-calls/model-calls.ts";
import type { SessionManager } from "../sessions/session-manager.ts";
import type { SessionRecord } from "../sessions/session-store.ts";
import { emptyToolCacheTrash, removeToolCache } from "../tool-caches.ts";
import { mentionsFolderName } from "./clone-files.ts";
import { deleteSnapshots } from "./clone-snapshots.ts";
import { fetchDefaultBranch, hasLocalWork, switchToBranch } from "./clone-sync.ts";
import type { CloneUse } from "./clone-use.ts";
import { cloneRepository, createClone, listClones, type Clone, type CloneOriginStore } from "./clones.ts";
import { cloneUrls, type Project } from "./project-catalog.ts";
import { findProject, noClones } from "./project-lookup.ts";
import { repositoryName } from "./repository-name.ts";

const finishedPrompt = [
  "You read a chat between a person and a coding agent, and judge whether its task has finished.",
  "A task has finished when the agent did what the person asked, or the person dropped it, and nothing is left to do.",
  "A task has not finished when the agent asked a question, waits for the person, or listed steps that are still open.",
  "Answer with FINISHED or NOT FINISHED only.",
].join("\n");

/** The last turns of a chat that the finished check reads, and the characters of each text it keeps. */
const finishedTurnLimit = 6;
const finishedTextLimit = 2_000;

export interface ClonePoolOptions {
  readonly sessions: SessionManager;
  readonly projects: () => Project[];
  readonly defaultEngine: EngineName;
  readonly runner: ProcessRunner;
  readonly gitEnvironment: Record<string, string>;
  readonly cloneOrigins: CloneOriginStore;
  readonly inBackground: InBackground;
  readonly modelCalls?: Pick<ModelCalls, "ask">;
  readonly logger?: Logger;
  readonly onClonesChanged?: () => void;
  readonly toolCacheRoot?: string;
}

/**
 * Gives each new chat a clone of its project: a free one that Eva makes ready again, or a new one. It
 * also deletes a clone. It owns the order of the clone choices, and the finished checks of the chats.
 */
export class ClonePool {
  private readonly options: ClonePoolOptions;
  private readonly use: CloneUse;
  /** The last clone choice of each project, so the next choice waits for it (lesson 49). */
  private readonly cloneChoices: Map<string, Promise<unknown>>;
  /** The finished check of each chat tree, by its turn count, so an unchanged chat costs one model call. */
  private readonly finishedChecks: Map<string, { readonly turns: number; readonly finished: boolean }>;

  constructor(options: ClonePoolOptions, use: CloneUse) {
    this.options = options;
    this.use = use;
    this.cloneChoices = new Map();
    this.finishedChecks = new Map();
  }

  /** Clones every repository of a project into its next free clone folder (the "New clone" button). */
  async newClone(projectId: string): Promise<Clone> {
    const project = findProject(this.options.projects, projectId);
    return this.oneCloneChoiceAtATime(project, () => this.cloneInto(project));
  }

  /**
   * Deletes a clone folder and its chats with their forks, and returns the ids of the deleted chats.
   * A chat whose folder is gone could not run again. The engine keeps its own transcripts.
   */
  async deleteClone(projectId: string, cloneName: string): Promise<{ deletedChats: string[] }> {
    const project = findProject(this.options.projects, projectId);
    // Inside the clone choice, so a new chat cannot take the clone while it goes.
    return this.oneCloneChoiceAtATime(project, () => {
      // The path comes from the clone list, never from the name, so a name cannot point outside it.
      const clone = listClones(project.path).find((candidate) => candidate.name === cloneName);
      if (clone === undefined)
        throw new EvaError("project_not_found", `Project ${project.id} has no clone ${cloneName}.`);
      const sessions = this.options.sessions;
      const chats = this.use.chatsIn(clone);
      // An engine that runs in the folder would lose its files, and Windows refuses to delete a folder in use.
      if (this.use.isReserved(clone) || this.use.isSyncing(clone) || chats.some((chat) => sessions.isActive(chat.id)))
        throw new EvaError("session_busy", `Eva is still working in ${clone.name}. Stop her chats there first.`);
      const deletedChats: string[] = [];
      for (const chat of chats) {
        // A fork goes with its parent, so it can be gone already.
        if (!deletedChats.includes(chat.id)) deletedChats.push(...sessions.delete(chat.id, { forgetSnapshots: false }));
      }
      // Retries, because a virus scanner or an indexer on Windows can hold a file for a moment.
      rmSync(clone.path, { recursive: true, force: true, maxRetries: 5 });
      const cacheRoot = this.options.toolCacheRoot;
      if (cacheRoot !== undefined) {
        // No chat uses it any more, and it can hold hundreds of megabytes (#1159).
        removeToolCache(cacheRoot, clone.path);
        this.options.inBackground("The package cache delete", () => emptyToolCacheTrash(cacheRoot));
      }
      this.options.onClonesChanged?.();
      return Promise.resolve({ deletedChats });
    });
  }

  /**
   * Runs one clone choice of a project after the previous one ends. A choice awaits git, so
   * without this chain two callers could pick the same free clone or the same new folder (lesson 49).
   */
  oneCloneChoiceAtATime<Chosen>(project: Project, choose: () => Promise<Chosen>): Promise<Chosen> {
    const previous = this.cloneChoices.get(project.path) ?? Promise.resolve();
    const choice = previous.then(choose, choose);
    this.cloneChoices.set(
      project.path,
      choice.catch(() => undefined),
    );
    return choice;
  }

  /**
   * Call it only inside `oneCloneChoiceAtATime`, or two callers can get the same clone. A fork names the
   * clone of the chat it comes from: a reuse would close that chat.
   */
  async freeOrNewClone(project: Project, except: string | null = null): Promise<Clone> {
    // A clone with a record of each repository goes first: one with none asks a trust question,
    // and work may run with nobody to answer it.
    const clones = listClones(project.path).filter((clone) => clone.path !== except);
    const recorded = clones.filter((clone) =>
      clone.repositories.every((repository) => {
        const kind = this.options.cloneOrigins.origin(repository.path)?.kind;
        return kind === "cloned" || kind === "answered";
      }),
    );
    for (const clone of [...recorded, ...clones.filter((clone) => !recorded.includes(clone))]) {
      const reused = await this.reuse(project, clone);
      if (reused !== null) return reused;
    }
    return this.cloneInto(project);
  }

  async cloneInto(project: Project): Promise<Clone> {
    // Every new clone comes here, so no path, such as a cached page's New clone, clones into a project folder.
    if (!worksInClones(project.frontMatter.type)) throw noClones(project.frontMatter.type);
    // The catalog warns about a link into a folder: git cannot clone it, so it would fail the whole clone.
    const repositoryUrls = cloneUrls(project.frontMatter.repos);
    if (repositoryUrls.length === 0)
      throw new EvaError("project_not_found", `Project ${project.id} lists no repository to clone.`);
    const clone = await createClone({
      projectPath: project.path,
      repositoryUrls,
      runner: this.options.runner,
      environment: this.options.gitEnvironment,
      origins: this.options.cloneOrigins,
    });
    this.options.onClonesChanged?.();
    return clone;
  }

  /**
   * Prepares a clone for a new chat, or gives null when the clone is not free (issue 521). A clone is
   * free when no work of it is only on this computer, nothing runs in it, and its chat has finished.
   * Eva then closes that chat, puts each repository on its default branch, and clones each repository
   * that the project gained since.
   */
  async reuse(project: Project, clone: Clone): Promise<Clone | null> {
    const sessions = this.options.sessions;
    const isQuiet = (): boolean =>
      !this.use.isSyncing(clone) && !this.use.chatsIn(clone).some((chat) => sessions.isActive(chat.id));
    if (this.use.isReserved(clone) || !isQuiet()) return null;
    // From the first check on, so no pull, push or delete runs git in the clone at the same time.
    this.use.reserve(clone);
    try {
      return await this.prepareForReuse(project, clone, isQuiet);
    } catch (error) {
      // The chat stays as it was, or closed when only the last local step failed. A later choice tries again.
      if (!isEvaError(error)) throw error;
      this.options.logger?.log("warn", `Eva could not prepare ${clone.name} for a new chat: ${error.message}`, {
        project: project.id,
      });
      return null;
    } finally {
      this.use.release(clone);
    }
  }

  /** Call it only from `reuse`, which reserves the clone. */
  private async prepareForReuse(project: Project, clone: Clone, isQuiet: () => boolean): Promise<Clone | null> {
    const sessions = this.options.sessions;
    const openChats = (): SessionRecord[] => this.use.chatsIn(clone).filter((chat) => !chat.closed);
    // The ids and turn counts, so a later check sees a new fork or a turn that came and went.
    const stateOf = (chats: readonly SessionRecord[]): string =>
      chats
        .map((chat) => `${chat.id}:${String(chat.turns.length)}`)
        .sort()
        .join(" ");
    if (await this.holdsLocalWork(clone)) return null;
    const open = openChats();
    const before = stateOf(open);
    if (open.length > 0 && !(await this.hasFinished(open))) return null;
    // The network steps go first: when one fails, the chat stays open and nothing changed.
    const { runner, gitEnvironment, cloneOrigins } = this.options;
    const branches = new Map<string, string>();
    for (const repository of clone.repositories)
      branches.set(repository.path, await fetchDefaultBranch(repository, runner, gitEnvironment));
    const present = new Set(clone.repositories.map((repository) => folderKey(repository.name)));
    for (const url of cloneUrls(project.frontMatter.repos)) {
      if (present.has(folderKey(repositoryName(url)))) continue;
      await cloneRepository(clone.path, url, { runner, environment: gitEnvironment, origins: cloneOrigins });
      this.options.onClonesChanged?.();
    }
    const current = listClones(project.path).find((candidate) => candidate.path === clone.path);
    if (current === undefined) return null;
    // The model call and the network take seconds: a turn, a fork or a commit may have come meanwhile.
    if (!isQuiet() || stateOf(openChats()) !== before || (await this.holdsLocalWork(current))) return null;
    for (const chat of open) sessions.close(chat.id);
    for (const repository of clone.repositories) {
      const branch = branches.get(repository.path);
      if (branch !== undefined) await switchToBranch(repository, branch, runner, gitEnvironment);
    }
    // The closed chats take no retry or fork, so their snapshots and their given files serve nobody (issue 523).
    await deleteSnapshots(current.path, "all", { runner, environment: gitEnvironment });
    rmSync(join(current.path, mentionsFolderName), { recursive: true, force: true, maxRetries: 5 });
    return current;
  }

  /**
   * True when the clone holds anything that is not on a remote. A file in the clone folder itself,
   * outside every repository, is in no repository, so it counts too. A file that the operating system
   * writes, such as `desktop.ini`, holds no work.
   */
  private async holdsLocalWork(clone: Clone): Promise<boolean> {
    // The files that the person gave a chat are copies of vault files and attachments, not work (#706).
    const repositoryNames = new Set([
      ...clone.repositories.map((repository) => repository.name),
      ...systemFiles,
      mentionsFolderName,
    ]);
    let names: string[];
    try {
      names = readdirSync(clone.path);
    } catch {
      return true;
    }
    if (names.some((name) => !repositoryNames.has(name) && !repositoryNames.has(folderKey(name)))) return true;
    const { runner, gitEnvironment } = this.options;
    const work = await Promise.all(
      clone.repositories.map((repository) => hasLocalWork(repository, runner, gitEnvironment)),
    );
    return work.some(Boolean);
  }

  /**
   * Asks the cheapest model whether the chats of a clone have finished their task. A chat with no
   * turn has not: the person may be about to write. A failed call counts as not finished, so the
   * chat keeps its clone.
   */
  private async hasFinished(chats: readonly SessionRecord[]): Promise<boolean> {
    const turns = chats.flatMap((chat) => chat.turns);
    if (turns.length === 0) return false;
    const key = chats
      .map((chat) => chat.id)
      .sort()
      .join(" ");
    const cached = this.finishedChecks.get(key);
    if (cached?.turns === turns.length) return cached.finished;
    const modelCalls = this.options.modelCalls;
    if (modelCalls === undefined) return false;
    const engine = chats[0]?.engine ?? this.options.defaultEngine;
    const result = await modelCalls.ask({
      engine,
      model: cheapestModel(engine, chats[0]?.modelAlias ?? "haiku"),
      systemPrompt: finishedPrompt,
      prompt: "Has the task of this chat finished?",
      context: { chat: chats.map(chatText).join("\n\n") },
    });
    if (!result.ok) {
      this.options.logger?.log("warn", `The finished check of a chat failed: ${result.reason}`);
      return false;
    }
    const finished = /^\W*finished\b/i.test(result.text.trim());
    this.finishedChecks.set(key, { turns: turns.length, finished });
    return finished;
  }
}

/** The last turns of a chat, for the finished check. The end of a long text usually holds its result. */
function chatText(chat: SessionRecord): string {
  const keepEnd = (text: string): string =>
    text.length <= finishedTextLimit ? text : `…${text.slice(-finishedTextLimit)}`;
  return chat.turns
    .slice(-finishedTurnLimit)
    .map((turn) => {
      const answer = turn.failure === null ? turn.answerText : `(The turn failed: ${turn.failure})`;
      return `Person: ${keepEnd(turn.userText)}\nAgent: ${keepEnd(answer)}`;
    })
    .join("\n\n");
}

/** Files that the operating system writes in a folder that the person opened. */
const systemFiles = ["desktop.ini", "thumbs.db", ".DS_Store"];

/** Windows folder names ignore case, so a repository folder matches its URL name in any case there. */
function folderKey(name: string): string {
  return process.platform === "win32" ? name.toLowerCase() : name;
}
