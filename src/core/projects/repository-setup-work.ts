import { EvaError, isEvaError } from "../../shared/errors.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import { worksInClones } from "../../shared/project-types.ts";
import type { SessionRecord } from "../sessions/session-store.ts";
import { manifestPath } from "../widgets/widget-contract.ts";
import { githubSlug } from "./clones.ts";
import type { NewProjectSetup } from "./new-project.ts";
import type { Project } from "./project-catalog.ts";
import { findProject, noClones } from "./project-lookup.ts";
import { ghApiRequest, readRepositoryFacts, type GithubRequest } from "./repository-facts.ts";
import { ghApiWrite, runDirectFixes, type GithubWrite } from "./repository-fixes.ts";
import { chatRequest, missesFacts, unreadableReport } from "./repository-setup.ts";
import { repositoryTypeOf, type RepositoryTypeName } from "./repository-types.ts";
import type { RepositoryFacts, SetupReport } from "./setup-report.ts";

/** What a run of direct fixes did. */
export interface RepositoryFixResult {
  /** The labels of the items that Eva fixed. */
  readonly fixed: readonly string[];
  /** One sentence for each direct fix that failed. */
  readonly problems: readonly string[];
  /** One line for each fix that is not on the branch yet, such as a pull request that waits for CI. */
  readonly notes: readonly string[];
  /** The request for a chat: the items that need one, and the failed direct fixes. Null: none. */
  readonly chatRequest: string | null;
}

/** The end of the request of a new repository's setup chat: the standard has agents merge their own work. */
const setupChatEnd =
  "Turn on auto-merge for the pull request, so that it merges itself once its checks pass. Fix each check that fails.";

export interface RepositorySetupWorkOptions {
  readonly projects: () => Project[];
  readonly runner: ProcessRunner;
  readonly gitEnvironment: Record<string, string>;
  readonly githubRequest?: GithubRequest;
  readonly githubWrite?: GithubWrite;
}

/**
 * The setup of a project's repositories on GitHub: the report by the repository's type, the direct
 * fixes, and the first setup of a new repository, whose rest goes to a Project chat.
 */
export class RepositorySetupWork {
  private readonly options: RepositorySetupWorkOptions;
  private readonly startWork: (projectId: string, request: string) => Promise<SessionRecord>;

  constructor(
    options: RepositorySetupWorkOptions,
    startWork: (projectId: string, request: string) => Promise<SessionRecord>,
  ) {
    this.options = options;
    this.startWork = startWork;
  }

  /**
   * The setup report of each repository of a project, by the repository's type. A repository
   * with no known type gets no report, and one that Eva cannot read gets only the reason.
   */
  async repositorySetup(projectId: string): Promise<SetupReport[]> {
    const project = findProject(this.options.projects, projectId);
    if (!worksInClones(project.frontMatter.type)) throw noClones(project.frontMatter.type);
    return this.reports(project, project.frontMatter.repos);
  }

  /** The reports of these repositories of the project. */
  private async reports(project: Project, urls: readonly string[]): Promise<SetupReport[]> {
    if (urls.length === 0) return [];
    // Each reference is read once, and only when a repository of its type needs it.
    const references = new Map<string, Promise<RepositoryFacts | string>>();
    const readReference = (slug: string): Promise<RepositoryFacts | string> => {
      const known = references.get(slug);
      if (known !== undefined) return known;
      const reading = this.readFacts(slug).then((facts) =>
        // A gap in the reference would turn into false greens, such as "has every standard label".
        typeof facts !== "string" && (facts.files === null || facts.labels === null || !Array.isArray(facts.allowRules))
          ? `Eva could not read all of her reference repository, ${slug}. Try again later.`
          : facts,
      );
      references.set(slug, reading);
      return reading;
    };
    return Promise.all(
      urls.map(async (url) => {
        const slug = githubSlug(url);
        if (slug === null) return unreadableReport(url, null, "Only a repository on GitHub has a setup report.", null);
        const type = repositoryTypeOf(project.frontMatter.repoTypes[url]);
        if (type === null) {
          const proposed = await this.proposedType(slug);
          return {
            ...unreadableReport(url, slug, null, null),
            ...(proposed === null ? {} : { proposedType: proposed }),
          };
        }
        const [target, reference] = await Promise.all([
          this.readFacts(slug),
          type.reference === null ? null : readReference(type.reference),
        ]);
        if (typeof reference === "string") return unreadableReport(url, slug, reference, type.name);
        if (typeof target === "string") return unreadableReport(url, slug, target, type.name);
        if (target.isArchived)
          return unreadableReport(url, slug, "This repository is archived, so it takes no changes.", type.name);
        // The address of the project file, so a Fix or a type change finds the repository again.
        return { ...type.report(target, reference), repositoryUrl: url };
      }),
    );
  }

  /** The type that a repository's files show: a widget has its manifest at the root (#688). */
  private async proposedType(slug: string): Promise<RepositoryTypeName | null> {
    const request = this.options.githubRequest ?? ghApiRequest(this.options.runner, this.options.gitEnvironment);
    try {
      const answer = await request(`repos/${slug}/contents/${manifestPath}`, true);
      return answer.status === 200 ? "widget" : null;
    } catch (error) {
      if (isEvaError(error, "github_failed")) return null;
      throw error;
    }
  }

  /** The facts of a repository, or the reason that Eva cannot read them. */
  private async readFacts(slug: string): Promise<RepositoryFacts | string> {
    const request = this.options.githubRequest ?? ghApiRequest(this.options.runner, this.options.gitEnvironment);
    try {
      return await readRepositoryFacts(slug, request);
    } catch (error) {
      if (isEvaError(error, "github_failed")) return error.message;
      throw error;
    }
  }

  /**
   * Runs the direct fixes of the named items of a repository's report, or of every red and yellow
   * item when `items` is null. The result has the request for a chat: the items that need one, and
   * the direct fixes that failed, so a coding agent can try them.
   */
  async fixRepository(
    projectId: string,
    repository: string,
    items: readonly string[] | null,
  ): Promise<RepositoryFixResult> {
    const project = findProject(this.options.projects, projectId);
    // A fix can open a chat of the project, which in a project folder would run a GitHub request in the vault.
    if (!worksInClones(project.frontMatter.type)) throw noClones(project.frontMatter.type);
    return (await this.runFixes(project, repository, items)).result;
  }

  private async runFixes(
    project: Project,
    repository: string,
    items: readonly string[] | null,
  ): Promise<{ result: RepositoryFixResult; needsChanges: boolean; report: SetupReport }> {
    if (!project.frontMatter.repos.includes(repository))
      throw new EvaError("project_invalid", `The project does not list the repository ${repository}.`);
    const [report] = await this.reports(project, [repository]);
    if (report === undefined) throw new EvaError("project_invalid", "Eva could not read the repository's report.");
    if (report.problem !== null) throw new EvaError("github_failed", report.problem);
    const slug = report.slug;
    if (slug === null || report.type === null)
      throw new EvaError("project_invalid", "Pick the type of this repository first.");
    const all = report.sections.flatMap((section) => section.items);
    const chosen =
      items === null
        ? all.filter((item) => item.light === "red" || item.light === "yellow")
        : all.filter((item) => items.includes(item.label));
    const direct = chosen.flatMap((item) =>
      item.directFix === undefined || item.light === "grey" ? [] : [{ label: item.label, directFix: item.directFix }],
    );
    const outcome = await runDirectFixes(slug, direct, this.githubWrite());
    const failed = new Set(outcome.failed.map((entry) => entry.label));
    const forChat = chosen.filter((item) => item.directFix === undefined || failed.has(item.label));
    const problems = outcome.failed.map((entry) => `${entry.label}: ${entry.reason}`);
    const request = chatRequest(slug, forChat);
    // The chat opens instead of the report, so it says why each direct fix failed.
    const refused =
      problems.length === 0
        ? ""
        : `\n\nEva tried these commands herself, and GitHub refused them:\n\n${problems.map((problem) => `- ${problem}`).join("\n")}`;
    // The chat hides the report, so it names each pull request, for the person and for the agent.
    const opened =
      outcome.notes.length === 0
        ? ""
        : `\n\nEva already opened these pull requests. Leave their files as they are:\n\n${outcome.notes.map((note) => `- ${note}`).join("\n")}`;
    return {
      result: {
        fixed: outcome.fixed,
        problems,
        notes: outcome.notes,
        chatRequest: request === null ? null : request + refused + opened,
      },
      needsChanges: forChat.some((item) => item.directFix === undefined && item.light !== "grey"),
      report,
    };
  }

  /**
   * The setup of a new repository, by its type: the type's own first step, then every direct
   * fix of its report, then one Project chat for the rest. A chat that changes files merges its
   * own pull request, as the vibe-coded standard says.
   */
  async setUpRepository(projectId: string, url: string): Promise<NewProjectSetup> {
    const project = findProject(this.options.projects, projectId);
    if (!worksInClones(project.frontMatter.type)) throw noClones(project.frontMatter.type);
    const type = repositoryTypeOf(project.frontMatter.repoTypes[url]);
    const slug = githubSlug(url);
    if (type?.afterCreate !== undefined && slug !== null) {
      try {
        await type.afterCreate(slug, this.githubWrite(), { title: project.title });
      } catch (error) {
        if (!isEvaError(error, "github_failed")) throw error;
        // The fixes would land on a repository with no template, so the setup stops here.
        throw new EvaError("github_failed", `Eva could not push the first files: ${error.message}`, { cause: error });
      }
    }
    const { result, needsChanges, report } = await this.runFixes(project, url, null);
    // GitHub can serve a new repository's files or labels a moment late. Their items are grey then, so
    // neither a fix nor the chat would cover them.
    const unread = missesFacts(report);
    const problems = unread
      ? [
          ...result.problems,
          "GitHub did not show all of the new repository yet. Open Repository setup later, and press Fix all.",
        ]
      : [...result.problems];
    if (type?.afterFixes !== undefined && slug !== null) {
      try {
        await type.afterFixes(slug, this.githubWrite());
      } catch (error) {
        if (!isEvaError(error, "github_failed")) throw error;
        problems.push(`Eva could not finish the last setup step: ${error.message}`);
      }
    }
    const fixes =
      result.chatRequest === null
        ? null
        : needsChanges
          ? `${result.chatRequest}\n\n${setupChatEnd}`
          : result.chatRequest;
    // A type with its own first chat, such as a widget, opens it instead; the setup items that are left come last.
    const first = type?.firstChat === undefined || slug === null ? null : type.firstChat(slug);
    const request =
      first === null ? fixes : fixes === null ? first : `${first}\n\nThe setup also left these items:\n\n${fixes}`;
    // With no chat, the setup messages are the only place that names an open pull request.
    if (request === null) return { sessionId: null, problems: [...problems, ...result.notes] };
    const session = await this.startWork(projectId, request);
    return { sessionId: session.id, problems };
  }

  private githubWrite(): GithubWrite {
    return this.options.githubWrite ?? ghApiWrite(this.options.runner, this.options.gitEnvironment);
  }
}
