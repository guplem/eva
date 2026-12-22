/** The rules of the `permissions.allow` list of a repository: which ones fit any project, and which one covers another. */

/**
 * Shell programs whose rules fit any project. The reference's other shell rules, such as
 * `bun run *`, belong to its own stack, so other repositories do not need them.
 */
const stackNeutralPrograms = new Set(["ls", "cat", "head", "tail", "wc", "grep", "git", "gh"]);

/** `Read` or `Bash(git log*)` fits any project; `Bash(bun run *)` fits the reference's stack only. */
export function isStackNeutral(rule: string): boolean {
  const command = shellCommand(rule);
  if (command === null) return true;
  return stackNeutralPrograms.has(command.split(/[\s:*]/)[0] ?? "");
}

/** True when the rule `candidate` allows at least what `rule` allows. */
export function covers(candidate: string, rule: string): boolean {
  if (candidate === rule) return true;
  const tool = (text: string): string => text.split("(")[0] ?? text;
  // A bare tool name, such as `Bash` or `Read`, allows every use of that tool.
  if (!candidate.includes("(")) return candidate === tool(rule);
  const wanted = shellCommand(rule);
  const given = shellCommand(candidate);
  if (wanted === null || given === null || !wildcardEnd.test(given)) return false;
  return withoutWildcard(wanted).startsWith(withoutWildcard(given));
}

/** The end of a shell rule that allows any arguments: `git log*`, `git log *` and `git log:*`. */
const wildcardEnd = /(?::\*|\s*\*)$/;

function withoutWildcard(command: string): string {
  return command.replace(wildcardEnd, "").trimEnd();
}

function shellCommand(rule: string): string | null {
  const match = /^Bash\((.*)\)$/.exec(rule);
  return match?.[1] ?? null;
}
