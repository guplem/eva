/**
 * The environments of the child processes of one instance: Eva's own git commands, the agents'
 * engines, and Eva's own engine tools. Each gets only what it needs (lesson 96).
 */
import { chmodSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import {
  baseEnvironmentAllowlist,
  buildChildEnvironment,
  proxyEnvironmentAllowlist,
  type EnvironmentMap,
} from "../../shared/environment.ts";
import { claudeProviderVariables, type ClaudeProvider } from "../../shared/claude-provider.ts";
import { writeFileAtomic } from "../../shared/files.ts";
import { ownGitConfig, ownGitVariables, withGitConfig } from "../../shared/git-config.ts";
import {
  engineFolders,
  engineFolderVariables,
  engineGitConfig,
  instanceNameOf,
  instanceVariable,
  type CommitIdentity,
  type EvaSecrets,
  type HomePaths,
} from "../settings/home.ts";
import { githubTokenVariable } from "../vault/vault-clone.ts";
import { userspaceFolders } from "../remote-access/tailscale.ts";
import type { WallRoots } from "../../shared/engine-port.ts";
import { chatTemporaryRoot } from "../../shared/shell-wall-settings.ts";

export interface InstanceFacts {
  readonly paths: HomePaths;
  /** The environment Eva started with. Child processes only get its allowlisted part. */
  readonly processEnvironment: EnvironmentMap;
  /** The command that starts this Eva, for the `eva` scripts of the agents. Null: no script. */
  readonly evaCommand?: readonly string[] | null;
  /** The name and email of this instance's commits. Absent: git's own settings. */
  readonly commitIdentity?: CommitIdentity;
}

/**
 * Only Eva's own git commands get the GitHub token in a variable; an agent's environment never does
 * (lesson 96). The agents push with the instance's gh, which Eva logs in with the same token (#244).
 */
export function gitEnvironment(facts: InstanceFacts, secrets: EvaSecrets): Record<string, string> {
  const token = secrets.githubToken;
  return hardened(
    buildChildEnvironment(facts.processEnvironment, baseEnvironmentAllowlist, {
      // Eva's own `gh` calls (the GitHub check, pull requests) use this instance's login too.
      GH_CONFIG_DIR: engineFolders(facts.paths).gh,
      ...(token === undefined ? {} : { [githubTokenVariable]: token }),
      ...commitIdentityVariables(facts.commitIdentity),
    }),
  );
}

/**
 * The git environment of a step that runs before the core starts, or with no Eva running: the
 * allowlist, the GitHub token and the commit identity, without the instance's `gh` folder.
 */
export function gitEnvironmentWithToken(
  processEnvironment: EnvironmentMap,
  secrets: EvaSecrets,
  identity?: CommitIdentity,
): Record<string, string> {
  const token = secrets.githubToken;
  return hardened(
    buildChildEnvironment(processEnvironment, baseEnvironmentAllowlist, {
      ...(token === undefined ? {} : { [githubTokenVariable]: token }),
      ...commitIdentityVariables(identity),
    }),
  );
}

/**
 * Eva's own git runs outside the sandbox, with the GitHub token. A folder that a chat can write,
 * such as a nested repository in a project folder, must not make it start a program (#1131).
 */
function hardened(environment: Record<string, string>): Record<string, string> {
  return withGitConfig({ ...environment, ...ownGitVariables }, ownGitConfig);
}

/** Eva's own git reads no instance config file, so the variables carry the identity. A null part adds none. */
export function commitIdentityVariables(identity: CommitIdentity | undefined): Record<string, string> {
  const name = identity?.name ?? null;
  const email = identity?.email ?? null;
  return {
    ...(name === null ? {} : { GIT_AUTHOR_NAME: name, GIT_COMMITTER_NAME: name }),
    ...(email === null ? {} : { GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_EMAIL: email }),
  };
}

/**
 * The engine's environment: the allowlist, the Claude login, and the instance's own engine folders.
 * A provider with its key replaces the subscription token (#1215). pi removes both.
 */
export function engineEnvironment(
  facts: InstanceFacts,
  secrets: EvaSecrets,
  provider: ClaudeProvider | null = null,
): Record<string, string> {
  const folders = engineFolders(facts.paths);
  // An agent's own `git push` uses the instance's gh login, not the OS user's git login.
  const gitConfig = join(folders.git, "gitconfig");
  writeFileAtomic(gitConfig, engineGitConfig(facts.processEnvironment, gitConfig, facts.commitIdentity));
  const extra: Record<string, string> = {
    ...engineFolderVariables(folders),
    GIT_CONFIG_GLOBAL: gitConfig,
    // The agent's `eva` commands reach this instance. EVA_HOME tells the agent where the logs are.
    [instanceVariable]: instanceNameOf(facts.paths),
    EVA_HOME: facts.paths.root,
  };
  const scripts = writeEvaScripts(facts);
  if (scripts !== null) {
    // The agent finds `eva` first, so `eva work` runs this Eva's program.
    const path = facts.processEnvironment["PATH"] ?? facts.processEnvironment["Path"] ?? "";
    extra["PATH"] = `${scripts}${delimiter}${path}`;
  }
  const providerVariables = claudeProviderVariables(provider, secrets.claudeProviderKey);
  const token = secrets.claudeOauthToken;
  if (providerVariables !== null) Object.assign(extra, providerVariables);
  else if (token !== undefined) extra["CLAUDE_CODE_OAUTH_TOKEN"] = token;
  return buildChildEnvironment(facts.processEnvironment, baseEnvironmentAllowlist, extra);
}

/**
 * The environment of Eva's own `claude` and `pi` runs, such as `claude update` or the pi login:
 * the turns' config folders, so the run acts on the same install and the same logins, and no
 * token, which such a run never needs.
 */
export function engineToolEnvironment(facts: InstanceFacts): Record<string, string> {
  const folders = engineFolders(facts.paths);
  return buildChildEnvironment(facts.processEnvironment, baseEnvironmentAllowlist, {
    CLAUDE_CONFIG_DIR: folders.claude,
    PI_CODING_AGENT_DIR: folders.piAgent,
  });
}

/**
 * The environment of the task app command of a widget input (#1144): the allowlist, the proxy, as
 * the command usually reads a remote service, and `EVA_HOME`, where the owner can keep the
 * command's own login. Never a token of Eva or an engine folder.
 */
export function taskAppEnvironment(facts: InstanceFacts): Record<string, string> {
  return buildChildEnvironment(facts.processEnvironment, [...baseEnvironmentAllowlist, ...proxyEnvironmentAllowlist], {
    EVA_HOME: facts.paths.root,
  });
}

/** The folder of the `eva` scripts for agents, or null when Eva does not know her own command. */
function writeEvaScripts(facts: InstanceFacts): string | null {
  const command = facts.evaCommand ?? null;
  if (command === null || command.length === 0) return null;
  const folder = join(facts.paths.root, "bin");
  writeEvaScriptFiles(folder, command);
  return folder;
}

/** Writes `eva` (for a POSIX shell and Git Bash) and `eva.cmd` into `<home>/bin`. */
function writeEvaScriptFiles(folder: string, command: readonly string[]): void {
  const shellQuote = (part: string): string => `'${part.replaceAll("'", "'\\''")}'`;
  writeFileAtomic(join(folder, "eva"), `#!/bin/sh\nexec ${command.map(shellQuote).join(" ")} "$@"\n`);
  chmodSync(join(folder, "eva"), 0o755);
  writeFileAtomic(join(folder, "eva.cmd"), `@${command.map((part) => `"${part}"`).join(" ")} %*\r\n`);
}

/**
 * The folders that a Project chat may not open, but its own folder (#711), and the folders inside
 * them that its shell still reads. The instance folder holds Eva's logins and secrets. The shell
 * still needs the git config and the gh login of the engine's environment, so `git commit` keeps
 * its identity and a push keeps its login. It also needs the `eva` scripts on its PATH. Each engine
 * adds its own folders, such as the shell setup that Claude Code keeps in its config folder.
 */
export function projectWallRoots(
  paths: HomePaths,
  vaultPath: string | null,
  projectRoots: readonly string[],
  temporaryBase = "/tmp",
): Pick<WallRoots, "closed" | "readable" | "temporaryRoot"> & { readonly cacheRoot: string } {
  const folders = engineFolders(paths);
  const temporaryRoot = chatTemporaryRoot(temporaryBase);
  return {
    // Eva's own Tailscale keeps its key and its control socket in the home folder: a command
    // could open a public tunnel with them.
    closed: [
      ...(vaultPath === null ? [] : [vaultPath]),
      ...projectRoots,
      paths.root,
      userspaceFolders(homedir()).state,
      // Each chat's temporary folder: no sandbox but the area's own opens it (#1156).
      ...(temporaryRoot === null ? [] : [temporaryRoot]),
    ],
    readable: [folders.git, folders.gh, join(paths.root, "bin")],
    // Inside the closed instance folder: no sandbox but the area's own writes its caches (#1149).
    cacheRoot: toolCacheRoot(paths),
    ...(temporaryRoot === null ? {} : { temporaryRoot }),
  };
}

/** The folder of the chats' package caches, one folder per chat folder (#1149). */
export function toolCacheRoot(paths: HomePaths): string {
  return join(paths.stateFolder, "tool-caches");
}
