import { join } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import { createDriveFolder, type GoogleDriveInputs } from "../google/google-drive.ts";
import { createGitHubRepository } from "../vault/github-repositories.ts";
import { requireVault } from "../vault/vault-presence.ts";
import { createProject, type NewProjectInput, type NewProjectResult, type NewProjectSetup } from "./new-project.ts";
import { discoverProjects, searchProjects, type Project, type ProjectQuery } from "./project-catalog.ts";
import { projectCreatedAt } from "./project-id.ts";

export interface ProjectsOptions {
  readonly vaultPath: string | null;
  readonly projectRoots: readonly string[];
  /** The start value of the `timeZone` setting. It is not checked, unlike `effectiveTimeZone`. */
  readonly timeZone: string | null;
  readonly now: () => Date;
  readonly githubToken: () => string | undefined;
  readonly githubApiBaseUrl?: string;
  /** Read at each call: a change of the Google login or settings applies at once. */
  readonly driveInputs: () => GoogleDriveInputs;
  readonly setUpRepository: (projectId: string, url: string) => Promise<NewProjectSetup>;
  /** Starts a Project chat for the new project, and answers its id. */
  readonly startChat: (projectId: string) => Promise<string>;
}

/** The projects of the vault: the list and the new project. */
export class Projects {
  private readonly options: ProjectsOptions;

  constructor(options: ProjectsOptions) {
    this.options = options;
  }

  /** The projects that match the query. Empty with no vault. */
  list(query: ProjectQuery = {}): Project[] {
    const vaultPath = this.options.vaultPath;
    if (vaultPath === null) return [];
    return searchProjects(discoverProjects({ vaultPath, extraRoots: this.options.projectRoots }), query);
  }

  /**
   * Creates a project from the form, with a GitHub repository of a type and a Drive folder when
   * asked. The repository then gets the setup of its type. The idle sweep commits the new files.
   */
  create(input: NewProjectInput): Promise<NewProjectResult> {
    const vaultPath = requireVault(this.options.vaultPath);
    // The machine's own zone when none is set, as vault setup does: a new project is named in local time.
    const timeZone = this.options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    return createProject(
      input,
      { projectsFolder: join(vaultPath, "Projects"), created: projectCreatedAt(this.options.now(), timeZone) },
      {
        createRepository: async (name, description, visibility) => {
          const token = this.options.githubToken();
          if (token === undefined)
            throw new EvaError("github_failed", "Log in to GitHub in Settings > Connections > GitHub first.");
          const repository = await createGitHubRepository({
            token,
            name,
            ...(description === "" ? {} : { description }),
            initialize: true,
            visibility,
            ...(this.options.githubApiBaseUrl === undefined ? {} : { baseUrl: this.options.githubApiBaseUrl }),
          });
          return repository.cloneUrl.replace(/\.git$/, "");
        },
        createDriveFolder: (name) => createDriveFolder(this.options.driveInputs(), name),
        setUpRepository: this.options.setUpRepository,
        startChat: this.options.startChat,
      },
    );
  }
}
