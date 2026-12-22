import { loadGitHubAccount } from "../instance/commit-identity.ts";
import type { HomePaths } from "../settings/home.ts";
import type { LiveSettings } from "../settings/live-settings.ts";
import type { TrustAnswer, TrustStore } from "./clones.ts";

/** Whose repositories Eva trusts, for the Trusted repositories section. */
export interface TrustOverview {
  /** The login of this Eva's GitHub account, or null when Eva has no record of it. */
  readonly githubAccount: string | null;
  /** True when a GitHub token is saved. A token from before Eva kept the account has no record until a Test. */
  readonly githubLoggedIn: boolean;
  readonly owners: readonly string[];
  readonly answers: readonly TrustAnswer[];
}

export interface TrustedRepositoriesOptions {
  /** The person's answers. The Project chats write to the same store. */
  readonly store: TrustStore;
  readonly paths: HomePaths;
  readonly live: LiveSettings;
}

/** Whose repositories a Project chat opens without a question. */
export class TrustedRepositories {
  private readonly options: TrustedRepositoriesOptions;

  constructor(options: TrustedRepositoriesOptions) {
    this.options = options;
  }

  /** Whose repositories Eva trusts, and the person's saved answers, for Settings. */
  overview(): TrustOverview {
    return {
      githubAccount: loadGitHubAccount(this.options.paths)?.login ?? null,
      githubLoggedIn: this.options.live.secrets.githubToken !== undefined,
      owners: this.options.live.config.trust.trustedRepositoryOwners,
      answers: this.options.store.answers(),
    };
  }

  /** Removes a saved answer, so the next project chat on that repository asks again. */
  forget(url: string): TrustOverview {
    this.options.store.forget(url);
    return this.overview();
  }

  /** The owners in the settings, and the account of this Eva's GitHub login: she trusts her own work. */
  owners(): readonly string[] {
    const login = loadGitHubAccount(this.options.paths)?.login;
    // From memory, not the file: only a save through Eva changes whom she trusts while she runs.
    const owners = this.options.live.config.trust.trustedRepositoryOwners;
    return login === undefined ? owners : [...owners, login];
  }
}
