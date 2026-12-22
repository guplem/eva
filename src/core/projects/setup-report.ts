/**
 * The shape of a setup report: the facts that Eva reads from GitHub, the items that she makes from
 * them, and the words that the items share. `repository-setup.ts` judges the facts.
 */

/** Green: done. Yellow: partly done. Red: missing. Grey: Eva cannot read it, or it does not apply. */
export type SetupLight = "green" | "yellow" | "red" | "grey";

export interface SetupItem {
  readonly label: string;
  readonly light: SetupLight;
  readonly detail: string;
  /** A request for a coding agent that runs on the repository, or steps for the person. Null when green. */
  readonly fixRequest: string | null;
  /** What Eva runs herself to fix the item, with no chat. None when only a chat or the person can fix it. */
  readonly directFix?: DirectFix;
}

/**
 * A fix that Eva runs through the GitHub API (`repository-fixes.ts`). `api`: one call. `labels`:
 * copy labels from a repository and delete others. `files`: make files exact copies of those of a
 * repository, in one commit on the branch.
 */
export type DirectFix =
  | {
      readonly kind: "api";
      readonly method: "POST" | "PUT" | "PATCH";
      readonly path: string;
      readonly body: Readonly<Record<string, unknown>> | null;
      /** True runs it after the commit of the file fixes, such as a ruleset that would refuse that commit. */
      readonly last?: boolean;
    }
  | {
      readonly kind: "labels";
      readonly source: string;
      readonly add: readonly string[];
      readonly remove: readonly string[];
    }
  | {
      readonly kind: "files";
      readonly source: string;
      readonly branch: string;
      /** Each path and the blob SHA of its content in the source. */
      readonly files: Readonly<Record<string, string>>;
      readonly remove: readonly string[];
    };

export interface SetupSection {
  readonly title: string;
  readonly items: readonly SetupItem[];
  /** The share of green items, in percent, without the grey ones. Null: no score, or nothing to count. */
  readonly score: number | null;
}

export interface SetupReport {
  readonly repositoryUrl: string;
  readonly slug: string | null;
  /** The name of the repository's type in `repository-types.ts`, or null: no known type, so no report. */
  readonly type: string | null;
  readonly sections: readonly SetupSection[];
  /** Every fix request that needs a coding agent, as one request. Null: nothing for a chat to fix. */
  readonly allFixes: string | null;
  /** Why there is no report, such as a URL that is not on GitHub. */
  readonly problem: string | null;
  /** For a repository with no type: the type that its files show, such as "widget". */
  readonly proposedType?: string;
}

export interface WorkflowFacts {
  readonly path: string;
  readonly runsOnPullRequest: boolean;
  readonly usesCodeql: boolean;
  /** The `run` text or the `uses` action of each step, in each job. */
  readonly commands: readonly string[];
  /** The check name of each job: its `name`, or its key. */
  readonly jobs: readonly string[];
}

/** The commands that the git hooks run before a commit and before a push. */
export interface HookFacts {
  readonly commit: readonly string[];
  readonly push: readonly string[];
}

/** What Eva read from GitHub about one repository. Null: Eva could not read that fact. */
export interface RepositoryFacts {
  readonly slug: string;
  readonly defaultBranch: string;
  readonly isPrivate: boolean;
  readonly isArchived: boolean;
  readonly isAdmin: boolean;
  readonly allowAutoMerge: boolean | null;
  readonly allowUpdateBranch: boolean | null;
  readonly deleteBranchOnMerge: boolean | null;
  /** Each file path of the default branch, and its blob SHA. */
  readonly files: Readonly<Record<string, string>> | null;
  readonly workflows: readonly WorkflowFacts[] | null;
  /** The `scripts` of the root `package.json`, which CI and hooks often call. Empty when it has none. */
  readonly scripts: Readonly<Record<string, string>> | null;
  readonly hooks: HookFacts | null;
  readonly labels: readonly string[] | null;
  /** The `permissions.allow` rules of `.claude/settings.json`, or "none" when it has none. */
  readonly allowRules: readonly string[] | "none" | null;
  readonly requiredChecks: boolean | null;
  readonly privateVulnerabilityReporting: boolean | null;
  readonly dependabotAlerts: boolean | null;
  /** Whether GitHub finds a security policy, such as a `SECURITY.md`. */
  readonly securityPolicy: boolean | null;
  readonly dependabotSecurityUpdates: boolean | null;
  readonly secretScanning: boolean | null;
  readonly pushProtection: boolean | null;
  readonly codeScanningDefaultSetup: boolean | null;
  readonly readOnlyWorkflowToken: boolean | null;
  /** Whether GitHub finds code in a language, so code scanning has something to scan. */
  readonly hasCode: boolean | null;
  /** How GitHub Pages builds: from a workflow, from a branch, or off. */
  readonly pages: "workflow" | "branch" | "off" | null;
  /**
   * The text of `eva-widget.json` and of each schema that it names and the tree lists, by path.
   * Empty for a repository with no manifest.
   */
  readonly widgetFiles: Readonly<Record<string, string>> | null;
}

const needsAdmin = "Eva needs admin rights on this repository to read this.";

export const notRead = "Eva could not read this from GitHub.";

export const filesUnknown = "Eva could not read the files from GitHub.";

/** The last step of each fix request. "Fix all" asks for one pull request instead. */
export const pullRequestStep = " Then open a pull request.";

/** Why a fact that needs admin rights or a public repository is unknown. */
export function unknownReason(target: RepositoryFacts, publicOnly: boolean): string {
  if (publicOnly && target.isPrivate) return "GitHub does not offer this free on a private repository.";
  return target.isAdmin ? notRead : needsAdmin;
}

/** A command that needs admin rights, as a fix request. */
export function adminCommand(target: RepositoryFacts, command: string, what: string): string {
  return `In ${target.slug}, ${what}. Run \`${command}\`. It needs admin rights on the repository.`;
}

export function green(label: string, detail: string): SetupItem {
  return { label, light: "green", detail, fixRequest: null };
}

export function grey(label: string, detail: string): SetupItem {
  return { label, light: "grey", detail, fixRequest: null };
}
