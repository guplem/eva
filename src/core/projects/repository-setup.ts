/**
 * The setup report of a project repository. Its type (`repository-types.ts`) picks the items:
 * the basic security items, or the full vibe-coded standard, compared with Eva's own repository,
 * the reference. This part is pure: it judges facts that `repository-facts.ts` reads from GitHub.
 */
import { covers, isStackNeutral } from "./allow-rules.ts";
import { checksOf, type CheckKind } from "./repository-checks.ts";
import { securityItems } from "./repository-security.ts";
import {
  adminCommand,
  filesUnknown,
  green,
  grey,
  notRead,
  pullRequestStep,
  unknownReason,
  type DirectFix,
  type RepositoryFacts,
  type SetupItem,
  type SetupReport,
  type SetupSection,
} from "./setup-report.ts";

export type { RepositoryFacts, SetupItem, SetupReport, SetupSection } from "./setup-report.ts";

const harnessOnlyRuleFiles = [
  ".cursorrules",
  ".windsurfrules",
  ".clinerules",
  "GEMINI.md",
  ".github/copilot-instructions.md",
];
const harnessOnlyRuleFolders = [".cursor/rules/"];
const claudeOnlyFolders = [".claude/skills/", ".claude/commands/", ".claude/agents/"];
const hookFilePattern = /^(?:\.?lefthook\.(?:ya?ml|json|jsonc|toml)|\.pre-commit-config\.yaml)$/;

const packageUnknown = "Eva could not read package.json from GitHub.";

export function setupReport(type: string, target: RepositoryFacts, sections: readonly SetupSection[]): SetupReport {
  return {
    repositoryUrl: `https://github.com/${target.slug}`,
    slug: target.slug,
    type,
    sections,
    allFixes: joinFixes(target.slug, sections),
    problem: null,
  };
}

export interface VibeCodedOptions {
  /**
   * The CI checks that a type knows by name, such as those of its template. When the pull-request
   * CI has them, Eva adds the ruleset that requires them herself.
   */
  readonly requiredChecks?: readonly string[];
}

/** The sections of the full vibe-coded standard, judged against the reference. */
export function vibeCodedSections(
  reference: RepositoryFacts,
  target: RepositoryFacts,
  options: VibeCodedOptions = {},
): SetupSection[] {
  const context = new Context(reference, target, options.requiredChecks ?? []);
  const harness = harnessItems(context);
  return [
    { title: "Development", items: developmentItems(context), score: null },
    { title: "Pull requests", items: pullRequestItems(context), score: null },
    { title: "Harness agnostic", items: harness, score: scoreOf(harness) },
    { title: "Agent permissions", items: [permissionItem(context)], score: null },
    { title: "Security", items: securityItems(context.target), score: null },
  ];
}

/**
 * The basic items: the security items that GitHub offers on the repository's visibility. On a
 * private repository, the items that GitHub offers only on a paid plan show grey, with the reason.
 */
export function basicSections(target: RepositoryFacts): SetupSection[] {
  const basic = new Set(basicItems);
  return [{ title: "Security", items: securityItems(target).filter((entry) => basic.has(entry.label)), score: null }];
}

const basicItems = [
  "Private vulnerability reporting",
  "Dependabot alerts",
  "Dependabot security updates",
  "Malware alerts",
  "Secret scanning",
  "Push protection",
  "Code scanning",
  "Read-only workflow token",
];

/** A report with no sections, for a repository that Eva cannot check, or that has no known type. */
export function unreadableReport(
  repositoryUrl: string,
  slug: string | null,
  problem: string | null,
  type: string | null,
): SetupReport {
  return { repositoryUrl, slug, type, sections: [], allFixes: null, problem };
}

/**
 * One request for the fixes of the red and yellow items that Eva cannot run herself. A grey item's
 * steps are for the person.
 */
function joinFixes(slug: string, sections: readonly SetupSection[]): string | null {
  return chatRequest(
    slug,
    sections.flatMap((section) => section.items.filter((item) => item.directFix === undefined)),
  );
}

/** One request for a coding agent, for the fixes of these items. Null: none of them needs a fix. */
export function chatRequest(slug: string, items: readonly SetupItem[]): string | null {
  const fixes = items.flatMap((item) =>
    item.light === "grey" || item.fixRequest === null ? [] : [item.fixRequest.replace(pullRequestStep, "")],
  );
  if (fixes.length === 0) return null;
  return `In ${slug}, make each change below. Open one pull request for all the file changes. A command that changes a GitHub setting needs no pull request.\n\n${fixes.map((fix) => `- ${fix}`).join("\n")}`;
}

class Context {
  readonly reference: RepositoryFacts;
  readonly target: RepositoryFacts;
  readonly requiredChecks: readonly string[];

  constructor(reference: RepositoryFacts, target: RepositoryFacts, requiredChecks: readonly string[]) {
    this.reference = reference;
    this.target = target;
    this.requiredChecks = requiredChecks;
  }

  /** A link to a path of the reference's default branch. */
  referenceLink(kind: "tree" | "blob", path: string): string {
    return `https://github.com/${this.reference.slug}/${kind}/${this.reference.defaultBranch}/${path}`;
  }
}

function developmentItems(context: Context): SetupItem[] {
  return [...skillItems(context), labelItem(context), hookItem(context)];
}

function skillItems(context: Context): SetupItem[] {
  const referenceFiles = context.reference.files ?? {};
  const names = [...new Set(Object.keys(referenceFiles).flatMap((path) => skillName(path) ?? []))].sort();
  return names.map((name): SetupItem => {
    const label = `Skill ${name}`;
    const files = context.target.files;
    if (files === null) return grey(label, filesUnknown);
    const link = context.referenceLink("tree", `.agents/skills/${name}`);
    const wanted = filesUnder(referenceFiles, `.agents/skills/${name}/`);
    const present = filesUnder(files, `.agents/skills/${name}/`);
    if (present.size > 0) {
      if (sameFiles(wanted, present)) return green(label, "Up to date.");
      return {
        label,
        light: "yellow",
        detail: "Outdated.",
        fixRequest: `In ${context.target.slug}, make \`.agents/skills/${name}/\` an exact copy of ${link}. Put rules that fit only this project in \`AGENTS.md\` instead.${pullRequestStep}`,
        directFix: copyFix(context, name, present),
      };
    }
    const where = `.claude/skills/${name}/`;
    if (filesUnder(files, where).size > 0) {
      return {
        label,
        light: "yellow",
        detail: `Only in ${where}, which only Claude Code reads.`,
        fixRequest: `In ${context.target.slug}, move \`${where}\` to \`.agents/skills/${name}/\`, and make it an exact copy of ${link}.${pullRequestStep}`,
      };
    }
    return {
      label,
      light: "red",
      detail: "Missing.",
      fixRequest: `In ${context.target.slug}, add the skill \`${name}\`: copy ${link} to \`.agents/skills/${name}/\`. Add a line to \`AGENTS.md\` that tells agents when to use it.${pullRequestStep}`,
      directFix: copyFix(context, name, new Map()),
    };
  });
}

/** Makes `.agents/skills/<name>/` an exact copy of the reference's folder. */
function copyFix(context: Context, name: string, present: ReadonlyMap<string, string>): DirectFix {
  const folder = `.agents/skills/${name}/`;
  const wanted = filesUnder(context.reference.files ?? {}, folder);
  return {
    kind: "files",
    source: context.reference.slug,
    branch: context.target.defaultBranch,
    files: Object.fromEntries([...wanted].map(([path, sha]) => [folder + path, sha])),
    remove: [...present.keys()].filter((path) => !wanted.has(path)).map((path) => folder + path),
  };
}

function labelItem(context: Context): SetupItem {
  const label = "Labels";
  const wanted = context.reference.labels ?? [];
  const present = context.target.labels;
  if (present === null) return grey(label, notRead);
  const have = new Set(present.map((name) => name.toLowerCase()));
  const missing = wanted.filter((name) => !have.has(name.toLowerCase()));
  // Only names that equal a known default go into the command, so a label name never injects shell text.
  const wantedNames = new Set(wanted.map((name) => name.toLowerCase()));
  const defaults = present.filter(
    (name) => githubDefaultLabels.has(name.toLowerCase()) && !wantedNames.has(name.toLowerCase()),
  );
  if (missing.length === 0 && defaults.length === 0) return green(label, "Has every standard label.");
  const slug = context.target.slug;
  const add =
    missing.length === 0
      ? ""
      : `Add the missing labels: ${missing.join(", ")}. Run \`gh label clone ${context.reference.slug} --repo ${slug}\`. It adds them and keeps the labels that exist. `;
  const remove =
    defaults.length === 0
      ? ""
      : `Delete the GitHub default labels, which agents do not use: ${defaults.map((name) => `\`gh label delete "${name}" --repo ${slug} --yes\``).join(", ")}.`;
  return {
    label,
    light: missing.length > 0 && missing.length === wanted.length ? "red" : "yellow",
    detail: [
      missing.length === 0 ? "" : `Missing: ${missing.join(", ")}.`,
      defaults.length === 0 ? "" : `GitHub default labels: ${defaults.join(", ")}.`,
    ]
      .filter((part) => part !== "")
      .join(" "),
    fixRequest: `In ${slug}: ${add}${remove}`.trim(),
    directFix: { kind: "labels", source: context.reference.slug, add: missing, remove: defaults },
  };
}

/** The labels that GitHub adds to each new repository. */
const githubDefaultLabels = new Set([
  "bug",
  "documentation",
  "duplicate",
  "enhancement",
  "good first issue",
  "help wanted",
  "invalid",
  "question",
  "wontfix",
]);

function hookItem(context: Context): SetupItem {
  const label = "Git hooks";
  const files = context.target.files;
  if (files === null) return grey(label, filesUnknown);
  const paths = Object.keys(files);
  const example = context.referenceLink("blob", "lefthook.yml");
  if (!paths.some((path) => hookFilePattern.test(path) || path.startsWith(".husky/"))) {
    return {
      label,
      light: "red",
      detail: "No Lefthook, Husky or pre-commit setup.",
      fixRequest: `In ${context.target.slug}, add git hooks that run the format, lint and test checks before each push. Use Lefthook, as ${example} does.${pullRequestStep}`,
    };
  }
  const hooks = context.target.hooks;
  if (hooks === null) {
    return grey(label, "Eva could not read the hook config. She reads Lefthook YAML or JSON, Husky and pre-commit.");
  }
  const scripts = context.target.scripts ?? {};
  const stages = [
    { name: "commit", checks: checksOf(hooks.commit, scripts) },
    { name: "push", checks: checksOf(hooks.push, scripts) },
  ].filter((stage) => stage.checks.size > 0);
  if (stages.length === 0) {
    // An unread package.json could hide the checks of a script that a hook calls.
    if (context.target.scripts === null) return grey(label, packageUnknown);
    return {
      label,
      light: "yellow",
      detail: "The hooks run no format check, lint or tests.",
      fixRequest: `In ${context.target.slug}, make the git hooks run the format and lint checks before each commit or push, as ${example} does.${pullRequestStep}`,
    };
  }
  return green(label, stages.map((stage) => `Before each ${stage.name}: ${checkList(stage.checks)}.`).join(" "));
}

const checkNames: Readonly<Record<CheckKind, string>> = { format: "format check", lint: "lint", test: "tests" };

function checkList(checks: ReadonlySet<CheckKind>): string {
  const names = (Object.keys(checkNames) as CheckKind[]).filter((kind) => checks.has(kind));
  return names.length === 0 ? "no format check, lint or tests" : names.map((kind) => checkNames[kind]).join(", ");
}

function pullRequestItems(context: Context): SetupItem[] {
  const { target } = context;
  return [
    ciItem(context),
    requiredChecksItem(context),
    settingItem(
      context,
      "Auto-merge",
      target.allowAutoMerge,
      "allow_auto_merge",
      "a pull request merges itself once its checks pass",
    ),
    settingItem(
      context,
      "Update branch button",
      target.allowUpdateBranch,
      "allow_update_branch",
      "a pull request can take in the latest default branch",
    ),
    settingItem(
      context,
      "Delete branch after merge",
      target.deleteBranchOnMerge,
      "delete_branch_on_merge",
      "a merged branch deletes itself",
    ),
  ];
}

function ciItem(context: Context): SetupItem {
  const label = "CI on pull requests";
  const workflows = context.target.workflows;
  if (workflows === null) return grey(label, filesUnknown);
  // A CodeQL workflow scans for vulnerabilities; it runs no project checks.
  const running = workflows.filter((workflow) => workflow.runsOnPullRequest && !workflow.usesCodeql);
  const example = context.reference.workflows?.find((workflow) => workflow.runsOnPullRequest && !workflow.usesCodeql);
  const exampleText = example === undefined ? "" : ` Use ${context.referenceLink("blob", example.path)} as an example.`;
  if (running.length > 0) {
    const checks = checksOf(
      running.flatMap((workflow) => workflow.commands),
      context.target.scripts ?? {},
    );
    const runs = `Runs ${running.map((workflow) => workflow.path).join(", ")}: ${checkList(checks)}.`;
    const missing = requiredCiChecks.filter((kind) => !checks.has(kind));
    if (missing.length === 0) return green(label, runs);
    // An unread package.json could hide the checks of a script that CI calls.
    if (context.target.scripts === null) return grey(label, packageUnknown);
    return {
      label,
      light: "yellow",
      detail: checks.size === 0 ? runs : `${runs} No ${missing.map((kind) => checkNames[kind]).join(" or ")}.`,
      fixRequest: `In ${context.target.slug}, make the pull-request CI run the lint and the tests. Each step calls the tool, such as \`eslint\` or \`pytest\`, or a package script that calls it.${exampleText}${pullRequestStep}`,
    };
  }
  return {
    label,
    light: "red",
    detail: "No workflow runs on pull requests.",
    fixRequest: `In ${context.target.slug}, add a GitHub Actions workflow that runs on each pull request. It runs the format check, the lint and the tests through one script.${exampleText}${pullRequestStep}`,
  };
}

/** The format check shows in the detail, but only a lint and tests decide the light (#91). */
const requiredCiChecks: readonly CheckKind[] = ["lint", "test"];

function requiredChecksItem(context: Context): SetupItem {
  const label = "Required checks before merge";
  const required = context.target.requiredChecks;
  if (required === true) return green(label, "GitHub blocks a merge until the checks pass.");
  if (required === null) return grey(label, notRead);
  if (context.target.isPrivate) {
    return grey(label, "GitHub enforces rulesets on private repositories only on a paid plan.");
  }
  const checks = context.requiredChecks;
  const jobs = new Set(
    (context.target.workflows ?? [])
      .filter((workflow) => workflow.runsOnPullRequest)
      .flatMap((workflow) => workflow.jobs),
  );
  // A ruleset that names a check that never reports would block every pull request.
  const known = checks.length > 0 && checks.every((check) => jobs.has(check));
  return {
    label,
    light: "red",
    detail: "Nothing stops a merge while the checks fail.",
    fixRequest: `In ${context.target.slug}, add a branch ruleset for the default branch. It requires each CI job to pass, and blocks force pushes and deletion. Use \`gh api repos/${context.target.slug}/rulesets --method POST\`, which needs admin rights. Or use Settings > Rules > Rulesets.`,
    ...(known ? { directFix: rulesetFix(context.target.slug, checks) } : {}),
  };
}

/** The integration of GitHub Actions, so only its runs pass a required check. */
const actionsIntegration = 15368;

/**
 * A ruleset like the reference's: these checks before each merge, no force push and no delete of
 * the default branch. It runs after the file commit of the fixes, which goes straight to the
 * branch and which a required check would refuse.
 */
function rulesetFix(slug: string, checks: readonly string[]): DirectFix {
  return {
    kind: "api",
    method: "POST",
    path: `repos/${slug}/rulesets`,
    body: {
      name: "Requirements for merge",
      target: "branch",
      enforcement: "active",
      conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
      // An admin can still merge a pull request that waits on a broken check; nobody pushes to the branch.
      bypass_actors: [{ actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "pull_request" }],
      rules: [
        { type: "deletion" },
        { type: "non_fast_forward" },
        {
          type: "required_status_checks",
          parameters: {
            strict_required_status_checks_policy: false,
            required_status_checks: checks.map((context) => ({ context, integration_id: actionsIntegration })),
          },
        },
      ],
    },
    last: true,
  };
}

function settingItem(context: Context, label: string, isOn: boolean | null, field: string, effect: string): SetupItem {
  if (isOn === true) return green(label, "On.");
  if (isOn === null) return grey(label, unknownReason(context.target, false));
  return {
    label,
    light: "red",
    detail: "Off.",
    fixRequest: adminCommand(
      context.target,
      `gh api -X PATCH repos/${context.target.slug} -F ${field}=true`,
      `turn on the setting so that ${effect}`,
    ),
    directFix: { kind: "api", method: "PATCH", path: `repos/${context.target.slug}`, body: { [field]: true } },
  };
}

function harnessItems(context: Context): SetupItem[] {
  const files = context.target.files;
  const labels = ["AGENTS.md at the root", "No CLAUDE.md", "No harness-only rule files", "Skills in the open folder"];
  if (files === null) return labels.map((label) => grey(label, filesUnknown));
  const slug = context.target.slug;
  const paths = Object.keys(files);
  const agentsExample = context.referenceLink("blob", "AGENTS.md");

  const agents: SetupItem = paths.includes("AGENTS.md")
    ? green(labels[0] ?? "", "Present.")
    : {
        label: labels[0] ?? "",
        light: "red",
        detail: "Missing. Most coding harnesses read AGENTS.md.",
        fixRequest: `In ${slug}, write the agent rules in a short root \`AGENTS.md\`, as ${agentsExample} does. Move any rules from harness files into it. Name each skill of \`.agents/skills/\` in it, with when to use it.${pullRequestStep}`,
      };

  // Claude Code reads AGENTS.md only when no CLAUDE.md exists in the folder or above it.
  const claudeFiles = paths.filter((path) => path === "CLAUDE.md" || path.endsWith("/CLAUDE.md"));
  const claudeMd: SetupItem =
    claudeFiles.length === 0
      ? green(labels[1] ?? "", "None, so Claude Code reads AGENTS.md.")
      : {
          label: labels[1] ?? "",
          light: "red",
          detail: `Found ${claudeFiles.join(", ")}.`,
          fixRequest: `In ${slug}, move any rules of ${claudeFiles.join(", ")} into an \`AGENTS.md\` in the same folder, then delete each \`CLAUDE.md\`. Claude Code reads \`AGENTS.md\` only when no \`CLAUDE.md\` exists. Add a pre-commit hook that refuses a \`CLAUDE.md\`, as ${context.referenceLink("blob", "lefthook.yml")} does.${pullRequestStep}`,
        };

  const ruleFiles = paths.filter(
    (path) => harnessOnlyRuleFiles.includes(path) || harnessOnlyRuleFolders.some((folder) => path.startsWith(folder)),
  );
  const ruleItem: SetupItem =
    ruleFiles.length === 0
      ? green(labels[2] ?? "", "None.")
      : {
          label: labels[2] ?? "",
          light: "red",
          detail: `Found ${ruleFiles.join(", ")}.`,
          fixRequest: `In ${slug}, move the rules of ${ruleFiles.join(", ")} into \`AGENTS.md\`, then delete those files.${pullRequestStep}`,
        };

  const claudeFolders = claudeOnlyFolders.filter((folder) => paths.some((path) => path.startsWith(folder)));
  const skills: SetupItem =
    claudeFolders.length === 0
      ? green(labels[3] ?? "", "No Claude-only skills, commands or agents.")
      : {
          label: labels[3] ?? "",
          light: "yellow",
          detail: `Found ${claudeFolders.join(", ")}, which only Claude Code reads.`,
          fixRequest: `In ${slug}, turn each file in ${claudeFolders.join(", ")} into a skill in \`.agents/skills/<name>/SKILL.md\`, the open skill format. Add a line to \`AGENTS.md\` for each skill that tells agents when to use it.${pullRequestStep}`,
        };

  return [agents, claudeMd, ruleItem, skills];
}

function permissionItem(context: Context): SetupItem {
  const label = "Allowed commands";
  const referenceRules = context.reference.allowRules;
  const neutral = referenceRules === null || referenceRules === "none" ? [] : referenceRules.filter(isStackNeutral);
  const rules = context.target.allowRules;
  const settingsPath = "`.claude/settings.json`";
  if (rules === null) return grey(label, filesUnknown);
  if (rules === "none") {
    return {
      label,
      light: "red",
      detail: "No allow list, so each command asks for approval.",
      fixRequest: `In ${context.target.slug}, add ${settingsPath} with a \`permissions.allow\` list: ${neutral.join(", ")}. Add the project's own format, lint and test commands.${pullRequestStep}`,
    };
  }
  const missing = neutral.filter((rule) => !rules.some((candidate) => covers(candidate, rule)));
  if (missing.length === 0) return green(label, `Agents may run: ${rules.join(", ")}.`);
  return {
    label,
    light: "yellow",
    detail: `Missing: ${missing.join(", ")}.`,
    fixRequest: `In ${context.target.slug}, add these rules to \`permissions.allow\` in ${settingsPath}: ${missing.join(", ")}.${pullRequestStep}`,
  };
}

function skillName(path: string): string | null {
  const match = /^\.agents\/skills\/([^/]+)\//.exec(path);
  return match?.[1] ?? null;
}

function filesUnder(files: Readonly<Record<string, string>>, folder: string): Map<string, string> {
  return new Map(
    Object.entries(files)
      .filter(([path]) => path.startsWith(folder))
      .map(([path, sha]) => [path.slice(folder.length), sha]),
  );
}

function sameFiles(first: Map<string, string>, second: Map<string, string>): boolean {
  return first.size === second.size && [...first].every(([path, sha]) => second.get(path) === sha);
}

function scoreOf(items: readonly SetupItem[]): number | null {
  const counted = items.filter((entry) => entry.light !== "grey");
  if (counted.length === 0) return null;
  return Math.round((counted.filter((entry) => entry.light === "green").length / counted.length) * 100);
}

/** True when Eva could not read the files or the labels, so their items show grey with no fix. */
export function missesFacts(report: SetupReport): boolean {
  return report.sections.some((section) =>
    section.items.some(
      (item) =>
        item.light === "grey" && (item.detail === filesUnknown || (item.label === "Labels" && item.detail === notRead)),
    ),
  );
}
