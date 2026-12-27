/** Reads the `eva` command line. */
import { modelAliases, modelTierName, type EngineName, type ModelAlias } from "../../shared/engine-port.ts";
import { parseThingsArguments, type ThingsCommand, type ThingsUsageError } from "./things-arguments.ts";

export type CliCommand =
  | { readonly command: "run"; readonly instance: string | undefined }
  | { readonly command: "setup"; readonly instance: string | undefined; readonly nonInteractive: boolean }
  | { readonly command: "doctor"; readonly instance: string | undefined }
  | { readonly command: "status"; readonly instance: string | undefined }
  | {
      readonly command: "help";
      readonly instance: string | undefined;
      /** The help of one command with subcommands of its own. */
      readonly topic?: "things";
    }
  | ThingsCommand
  | { readonly command: "version"; readonly instance: string | undefined }
  | {
      readonly command: "update";
      readonly instance: string | undefined;
      readonly checkOnly: boolean;
      /** A newer version to install past the update policy, or null. */
      readonly version: string | null;
    }
  | { readonly command: "sync"; readonly instance: string | undefined }
  | { readonly command: "hub"; readonly instance: string | undefined }
  | { readonly command: "link"; readonly instance: string | undefined }
  | { readonly command: "open"; readonly instance: string | undefined }
  | {
      readonly command: "settings";
      readonly instance: string | undefined;
      readonly action: "list" | "get" | "set";
      readonly key?: string;
      readonly value?: string;
    }
  | { readonly command: "devices-allow"; readonly instance: string | undefined; readonly code: string }
  | { readonly command: "service-install"; readonly instance: string | undefined }
  | { readonly command: "supervise"; readonly instance: string | undefined }
  | { readonly command: "projects"; readonly instance: string | undefined; readonly query: string }
  | {
      readonly command: "work";
      readonly instance: string | undefined;
      readonly projectId: string;
      readonly request: string;
    }
  | {
      readonly command: "chat";
      readonly instance: string | undefined;
      readonly projectId?: string;
      readonly clone?: string;
      readonly model?: ModelAlias;
      readonly engine?: EngineName;
    }
  | {
      readonly command: "vault-upgrade";
      readonly instance: string | undefined;
      readonly action: "start" | "finish" | "drop" | "undo";
    }
  | { readonly command: "vault-places"; readonly instance: string | undefined }
  /** Internal: Eva's pi extension runs each shell command of a Project chat through it (#759). */
  | {
      readonly command: "shell-sandbox";
      readonly wallFile: string;
      /** The chat's folder: the wrapper starts elsewhere, so Bun reads no file of the chat at start. */
      readonly folder: string;
      readonly shellCommand: string;
    }
  | { readonly command: "usage-error"; readonly message: string }
  | ThingsUsageError;

export const usageText = `Usage: eva [--instance <name>] [command]

Each Eva on this computer has a name. Without --instance or EVA_INSTANCE, eva asks which one, or uses the only one.

Commands:
  (none)            Run Eva in the foreground
  setup             Ask for each setting and write the config
      --non-interactive                  read the answers from EVA_* variables instead
  doctor            Check the tools that Eva uses
  status            Show the engines, the vault sync and the sessions
  chat              Talk to Eva in this terminal
      --project <id> [--clone <name>]   a Project chat instead of an Assistant chat (no clone for a general project or a specialist)
      --model <smart|balanced|fast>     without it, the model from the settings
      --engine <claude-code|pi>
  projects [words]  Search the projects
      status:<active|paused|closed>  only projects with this status
      status:in-use                  only projects in use, with any status
      status:current                 only active projects and projects in use
      status:any                     projects with any status
      tag:<tag>                      only projects with this tag ("#<tag>" needs the quotes)
  work <project> <request>  Give work to a project: a Project chat runs it, in a free clone, or in the folder of a general project or a specialist
  things            Manage the Things, the things to do, as files in the vault: \`eva things --help\` lists its commands
  service install   Start Eva by herself, and again after a crash (systemd on Linux, a start at logon on Windows)
  supervise         Run Eva, and start her again after a crash (the Windows start at logon runs this)
  update [version]  Install what the update policy allows, or a newer version, then restart Eva
      --check                            only look for a newer version
  sync              Bring the vault's remote changes in, then save and push this machine's changes
  hub               Make this machine the hub, which runs Telegram and Eva's work
  link              Show the address that opens Eva on your phone and other computers
  open              Open Eva in this computer's browser, logged in, with no token or code
  vault-upgrade start   Back up the vault, pause the sync and open the branch of a vault structure upgrade
  vault-upgrade finish  Merge the upgrade, record the new structure version and sync again
  vault-upgrade drop    Leave the upgrade before its merge: the vault stays as it was, with the notes written meanwhile
  vault-upgrade undo    Take back the last upgrade after its merge, and keep the notes written since
  vault-places create   Create each place that Eva needs and the vault lacks, such as Projects/
  settings          Show every setting; "(vault)" marks the settings that every machine shares
  settings get <key>          Show one setting, such as updates.frequency
  settings set <key> <value>  Change one setting, such as: settings set updates.frequency weekly
  devices allow <code>        Let in the browser that shows this code on Eva's page
  version           Show Eva's version (also --version or -v)
  help              Show this text (also --help or -h)
`;

/**
 * Each command that a person types, as data. A script or a habit depends on each one, so
 * `scripts/check-stored-names.ts` fails a branch that removes one without a breaking commit.
 */
export const cliCommands: readonly string[] = [
  "setup",
  "doctor",
  "status",
  "chat",
  "projects",
  "work",
  "things",
  "service install",
  "supervise",
  "update",
  "sync",
  "hub",
  "link",
  "open",
  "vault-upgrade start",
  "vault-upgrade finish",
  "vault-upgrade drop",
  "vault-upgrade undo",
  "vault-places create",
  "settings",
  "settings get",
  "settings set",
  "devices allow",
  "version",
  "help",
];

/**
 * The words that `--model` takes: each tier and its alias. The old `default` still works, and means
 * the settings' model, so a script from before #550 keeps working.
 */
const modelWords: ReadonlyMap<string, ModelAlias | null> = new Map([
  ...modelAliases.flatMap((alias) => [[alias, alias] as const, [modelTierName(alias).toLowerCase(), alias] as const]),
  ["default", null],
]);
const engines: readonly EngineName[] = ["claude-code", "pi"];
/** Options that take no value. */
export const switches: readonly string[] = ["--non-interactive", "--check"];
/** Options that take a value. */
export const valueOptions: readonly string[] = ["--instance", "--project", "--clone", "--model", "--engine"];
/** The options that each command uses, besides `--instance`. A command that is not here uses none. */
const commandOptions: ReadonlyMap<string, readonly string[]> = new Map([
  ["setup", ["--non-interactive"]],
  ["update", ["--check"]],
  ["chat", ["--project", "--clone", "--model", "--engine"]],
]);
/** The flags that every command line tool knows. A person tries them first, anywhere on the line. */
const helpFlags: readonly string[] = ["--help", "-h"];
const versionFlags: readonly string[] = ["--version", "-v"];
/**
 * True once the free text of a command has started: the request of `work`, the words of `projects`
 * or the value of `settings set`. From there, `-h` and `-v` are words of that text (#1079).
 */
function inFreeText(words: readonly string[]): boolean {
  if (words[0] === "work" || words[0] === "projects") return words.length >= 2;
  return words[0] === "settings" && words[1] === "set" && words.length >= 3;
}

export function parseArguments(argv: readonly string[]): CliCommand {
  // The model wrote the command, so a word in it such as `-v` or `--help` is never a flag of Eva's.
  if (argv[0] === "shell-sandbox") {
    const [, wallFile, folder, shellCommand] = argv;
    return argv.length === 4 && wallFile !== undefined && folder !== undefined && shellCommand !== undefined
      ? { command: "shell-sandbox", wallFile, folder, shellCommand }
      : usageError("Use: eva shell-sandbox <wall file> <folder> <command>");
  }
  const thingsAt = thingsWordIndex(argv);
  if (thingsAt !== null) {
    const instance = thingsAt >= 2 ? argv[thingsAt - 1] : undefined;
    const rest = argv.slice(thingsAt + 1);
    const parsed = rest.length === 0 ? "help" : parseThingsArguments(instance, rest);
    return parsed === "help" ? { command: "help", instance, topic: "things" } : parsed;
  }
  const words: string[] = [];
  const options = new Map<string, string>();
  const switchesSeen = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const word = argv[index] ?? "";
    if (/^-[hv]$/.test(word) && inFreeText(words)) {
      words.push(word);
    } else if (helpFlags.includes(word) || versionFlags.includes(word) || switches.includes(word)) {
      switchesSeen.add(word);
    } else if (word.startsWith("--")) {
      if (!valueOptions.includes(word)) return usageError(`Unknown option ${word}.`);
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) return usageError(`${word} needs a value.`);
      options.set(word.slice(2), value);
      index += 1;
    } else {
      words.push(word);
    }
  }
  const instance = options.get("instance");
  const [name, ...rest] = words;
  if (helpFlags.some((flag) => switchesSeen.has(flag))) return { command: "help", instance };
  if (versionFlags.some((flag) => switchesSeen.has(flag))) return { command: "version", instance };

  const command = commandOf(name, rest, options, switchesSeen);
  if (command.command === "usage-error") return command;
  // An ignored option hides a mistake: `eva hub --check` would claim the hub (#1518).
  const unused = [...switchesSeen, ...[...options.keys()].map((option) => `--${option}`)].find(
    (option) => option !== "--instance" && !(commandOptions.get(name ?? "") ?? []).includes(option),
  );
  if (unused === undefined) return command;
  if (name === undefined) return usageError(`eva does not use ${unused} without a command.`);
  const hint = name === "work" ? " Put the request in quotes." : "";
  return usageError(`eva ${name} does not use ${unused}.${hint}`);
}

function commandOf(
  name: string | undefined,
  rest: readonly string[],
  options: ReadonlyMap<string, string>,
  switchesSeen: ReadonlySet<string>,
): CliCommand {
  const instance = options.get("instance");
  switch (name) {
    case undefined:
      return { command: "run", instance };
    case "setup":
      if (rest[0] !== undefined) return unusedWord(name, rest[0]);
      return { command: "setup", instance, nonInteractive: switchesSeen.has("--non-interactive") };
    case "help":
      // `eva help chat` asks only to read, and the text covers each command.
      return { command: "help", instance };
    case "doctor":
    case "status":
    case "version":
    case "sync":
    case "hub":
    case "link":
    case "open":
    case "supervise":
      return rest[0] === undefined ? { command: name, instance } : unusedWord(name, rest[0]);
    case "update":
      return updateCommand(instance, switchesSeen.has("--check"), rest);
    case "settings":
      return settingsCommand(instance, rest);
    case "devices":
      return rest[0] === "allow" && rest[1] !== undefined && rest.length === 2
        ? { command: "devices-allow", instance, code: rest[1] }
        : usageError("Use: eva devices allow <code>");
    case "projects":
      return { command: "projects", instance, query: rest.join(" ") };
    case "work": {
      const [projectId, ...request] = rest;
      if (projectId === undefined || request.length === 0) return usageError("Use: eva work <project> <request>");
      return { command: "work", instance, projectId, request: request.join(" ") };
    }
    case "vault-upgrade": {
      const action = rest[0];
      return rest.length === 1 && (action === "start" || action === "finish" || action === "drop" || action === "undo")
        ? { command: "vault-upgrade", instance, action }
        : usageError("Use: eva vault-upgrade start, finish, drop or undo");
    }
    case "vault-places":
      return rest.length === 1 && rest[0] === "create"
        ? { command: "vault-places", instance }
        : usageError("Use: eva vault-places create");
    case "service":
      return rest.length === 1 && rest[0] === "install"
        ? { command: "service-install", instance }
        : usageError("Use: eva service install");
    case "chat": {
      if (rest[0] !== undefined) return unusedWord(name, rest[0]);
      const modelWord = options.get("model");
      const model = modelWord === undefined ? null : modelWords.get(modelWord.toLowerCase());
      if (model === undefined) return usageError(`Unknown model ${modelWord ?? ""}.`);
      const engine = options.get("engine");
      if (engine !== undefined && !engines.includes(engine as EngineName))
        return usageError(`Unknown engine ${engine}.`);
      const projectId = options.get("project");
      const clone = options.get("clone");
      if (clone !== undefined && projectId === undefined) return usageError("--clone needs --project.");
      return {
        command: "chat",
        instance,
        ...(projectId === undefined ? {} : { projectId }),
        ...(clone === undefined ? {} : { clone }),
        ...(model === null ? {} : { model }),
        ...(engine === undefined ? {} : { engine: engine as EngineName }),
      };
    }
    default:
      return usageError(`Unknown command ${name}.`);
  }
}

function settingsCommand(instance: string | undefined, rest: readonly string[]): CliCommand {
  const [action, key, ...value] = rest;
  if (action === undefined) return { command: "settings", instance, action: "list" };
  if (action === "get" && key !== undefined && value.length === 0)
    return { command: "settings", instance, action, key };
  if (action === "set" && key !== undefined && value.length > 0)
    return { command: "settings", instance, action, key, value: value.join(" ") };
  return usageError("Use: eva settings, eva settings get <key>, or eva settings set <key> <value>");
}

function unusedWord(command: string, word: string): CliCommand {
  return usageError(`eva ${command} does not use the word ${word}.`);
}

function usageError(message: string): CliCommand {
  return { command: "usage-error", message };
}

function updateCommand(instance: string | undefined, checkOnly: boolean, rest: readonly string[]): CliCommand {
  const [word, ...extra] = rest;
  if (word === undefined) return { command: "update", instance, checkOnly, version: null };
  if (checkOnly) return usageError("Use: eva update [version], or eva update --check");
  const version = word.replace(/^v/, "");
  if (extra.length > 0 || !/^\d+\.\d+\.\d+$/.test(version))
    return usageError("Use: eva update [version], such as 1.2.0");
  return { command: "update", instance, checkOnly, version };
}

/**
 * The place of `things` when it is the command, after any `--instance <name>`, or null. Its options are its own, so
 * it parses its words apart from the other commands.
 */
function thingsWordIndex(argv: readonly string[]): number | null {
  let index = 0;
  while (argv[index] === "--instance") index += 2;
  return argv[index] === "things" ? index : null;
}
