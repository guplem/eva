import type { ProcessRunner } from "../../shared/process-runner.ts";
import { firstCommitDay, installedOn, readAboutMe, type AboutMe } from "./about-me.ts";

/** The person's facts as the web page reads them. */
export interface PersonalFactsView extends Omit<AboutMe, "problems"> {
  /** The day that Eva started on the vault, as `YYYY-MM-DD`. */
  readonly installedOn: string | null;
  /** The facts that Eva still needs, the most useful first. */
  readonly missing: readonly ("birthDate" | "region")[];
}

export interface PersonalFactsOptions {
  readonly vaultPath: string | null;
  readonly runner: ProcessRunner;
  /** The git environment of this instance, for reads of the vault's history. */
  readonly gitEnvironment: Readonly<Record<string, string>>;
}

/** The person's facts from `Life/About me.md`, for the web page. */
export class PersonalFacts {
  private readonly options: PersonalFactsOptions;
  /** The day of the vault's first commit, read once. */
  private vaultFirstCommit: Promise<string | null> | null;

  constructor(options: PersonalFactsOptions) {
    this.options = options;
    this.vaultFirstCommit = null;
  }

  /**
   * The person's facts that the web page uses, from `Life/About me.md`, and the facts that Eva
   * still needs. Null when no vault is configured.
   */
  async read(): Promise<PersonalFactsView | null> {
    const vaultPath = this.options.vaultPath;
    if (vaultPath === null) return null;
    // The first commit never changes, so one git call serves every read.
    this.vaultFirstCommit ??= firstCommitDay(vaultPath, this.options.runner, this.options.gitEnvironment).catch(() => {
      // A git that could not start or took too long: the next read asks again, and this one goes on without the day.
      this.vaultFirstCommit = null;
      return null;
    });
    const firstCommit = await this.vaultFirstCommit;
    const about = readAboutMe(vaultPath);
    // The most useful fact first: the new chat page asks for one at a time.
    const missing = (["birthDate", "region"] as const).filter((key) => about[key] === null);
    return {
      name: about.name,
      birthDate: about.birthDate,
      region: about.region,
      hemisphere: about.hemisphere,
      installedOn: installedOn(vaultPath, firstCommit),
      missing,
    };
  }
}
