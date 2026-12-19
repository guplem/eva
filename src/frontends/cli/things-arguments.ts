/** Reads `eva things ...`: the subcommand, its words and its options (#1411). */

/** One `eva things` command, as data. */
export interface ThingsCommand {
  readonly command: "things";
  readonly instance: string | undefined;
  /** The subcommand, such as `list`, `session start` or `needs add`. */
  readonly action: ThingsAction;
  /** The words after the subcommand, such as the Thing. */
  readonly words: readonly string[];
  /** Each option with every value that it got, in order. */
  readonly options: ReadonlyMap<string, readonly string[]>;
  readonly switches: ReadonlySet<string>;
  readonly json: boolean;
  /** True with `--eva`: the command works on Eva's own work, in `.eva/Things/` (#1417). */
  readonly eva: boolean;
}

/** The fields of a Thing that `add` and `edit` set. */
const fieldOptions = [
  "name",
  "description",
  "importance",
  "duration-min",
  "duration-max",
  "start",
  "finish",
  "repetitions",
  "repetitions-unit",
  "wait",
  "wait-unit",
  "schedule",
  "need",
  "depends-on",
  "depends-on-fully",
  // The fields of Eva's work (#1417): only `--eva` takes them.
  "model",
  "enabled",
  "text",
  "file",
];

/** The reasons of a rejection, as the app's rejection page has them. */
const reasonOptions = [
  "need",
  "depends-on",
  "depends-on-fully",
  "duration-min",
  "duration-max",
  "start",
  "schedule",
  "repetitions",
  "repetitions-unit",
  "wait",
  "wait-unit",
  "importance",
];

interface ActionSpec {
  /** How many words it takes: exactly, or at least with `min`. */
  readonly words: number;
  readonly moreWords?: boolean;
  readonly options?: readonly string[];
  readonly switches?: readonly string[];
  readonly usage: string;
}

/**
 * Every subcommand. A script or a habit depends on each one, so `cliCommands` lists them, and
 * `scripts/check-stored-names.ts` fails a branch that removes one without a breaking commit.
 */
export const thingsActions = {
  list: { words: 0, options: ["folder", "state"], usage: "list [--folder <folder>] [--state <state>]" },
  show: { words: 1, usage: "show <thing>" },
  sorted: { words: 0, options: ["time"], usage: "sorted [--time <duration>]" },
  next: {
    words: 0,
    options: ["avoid"],
    switches: ["session-start"],
    usage: "next [--session-start] [--avoid <thing>]",
  },
  active: { words: 0, options: ["set"], switches: ["clear"], usage: "active [--set <thing> | --clear]" },
  add: { words: 0, options: ["folder", ...fieldOptions], usage: "add --name <name> [--folder <folder>] [fields]" },
  edit: {
    words: 1,
    options: [...fieldOptions, "clear", "remove-need", "remove-dependency"],
    usage: "edit <thing> [fields] [--clear <fields>] [--remove-need <need>] [--remove-dependency <thing>]",
  },
  move: { words: 1, options: ["to"], usage: "move <thing> --to <folder>" },
  complete: { words: 1, options: ["at"], usage: "complete <thing> [--at <date>]" },
  uncomplete: { words: 1, options: ["at"], usage: "uncomplete <thing> [--at <date>]" },
  reject: { words: 1, options: reasonOptions, usage: "reject <thing> [reasons]" },
  delete: { words: 1, usage: "delete <thing>" },
  restore: { words: 1, usage: "restore <thing>" },
  session: { words: 0, usage: "session" },
  "session start": { words: 1, moreWords: true, usage: "session start <duration>" },
  "session change": {
    words: 0,
    options: ["unmet-need", "met-need", "avoid-folder", "prefer-folder", "avoidance", "minimum-importance"],
    switches: ["clear-unmet-needs", "short-first", "no-short-first"],
    usage: "session change [options]",
  },
  "session end": { words: 0, switches: ["not-finished"], usage: "session end [--not-finished]" },
  needs: { words: 0, usage: "needs" },
  "needs add": { words: 1, moreWords: true, usage: "needs add <name> [sentence]" },
  "needs edit": { words: 2, moreWords: true, usage: "needs edit <name> <sentence>" },
  "needs remove": { words: 1, usage: "needs remove <name>" },
  snapshot: { words: 0, usage: "snapshot" },
  "due-soon": { words: 0, usage: "due-soon" },
  import: {
    words: 1,
    options: ["folder", "settings", "active"],
    switches: ["dry-run"],
    usage: "import <list-file> [--folder <group>=<folder>] [--settings <file>] [--active <file>] [--dry-run]",
  },
  "import-check": { words: 1, switches: ["session-start"], usage: "import-check <next-file> [--session-start]" },
} as const satisfies Readonly<Record<string, ActionSpec>>;

export type ThingsAction = keyof typeof thingsActions;

/** The options of every subcommand that take a value. */
export const thingsValueOptions: readonly string[] = [
  ...new Set(Object.values(thingsActions).flatMap((spec: ActionSpec) => spec.options ?? [])),
].map((name) => `--${name}`);
/** The options of every subcommand that take no value. */
export const thingsSwitches: readonly string[] = [
  "--json",
  "--eva",
  ...new Set(Object.values(thingsActions).flatMap((spec: ActionSpec) => spec.switches ?? [])),
].map((name) => (name.startsWith("--") ? name : `--${name}`));

export const thingsUsageText = `Usage: eva things <command> [--json] [--eva]

Manage the Things: the things to do, as files in the vault. A <thing> is its id or its vault path.
--json prints JSON. Each date without an offset is in the timeZone setting.
--eva works on Eva's own work, in .eva/Things/, instead of your Things. The body of such a Thing is the prompt of its run.

${Object.values(thingsActions)
  .map((spec: ActionSpec) => `  ${spec.usage}`)
  .join("\n")}

Fields of add and edit: --name, --description, --importance <negligible|desirable|mandatory|critical>,
  --duration-min and --duration-max <duration, such as 15m or 1h 30m>, --start and --finish <date>,
  --repetitions <n> --repetitions-unit <total|any-time|minute|hour|day|week|month|year>,
  --wait <n> --wait-unit <unit>, --schedule "<days> <HH:MM>-<HH:MM>" (repeat it; days: mon to sun, weekdays,
  weekends, daily), --need <need> (repeat it), --depends-on <thing> and --depends-on-fully <thing> (repeat them).
Fields of add and edit with --eva only: --model <haiku|sonnet|opus>, --enabled <true|false>,
  --text <text that each run sends first>, --file <vault file that each run sends>.
--clear takes: description, start, finish, schedule, needs, dependencies, and with --eva model, text, file
  (comma-separated).
States of list: ready, blocked, not-started, ongoing, temporarily-finished, fully-finished, deleted, all.
import copies the JSON of the outside things program: list --state all, settings and active.
  import-check compares its next with the pick of Eva, for the same time. Neither runs the outside program: both read its JSON files.
`;

export interface ThingsUsageError {
  readonly command: "usage-error";
  readonly message: string;
  /** The help to print after the message. */
  readonly help: string;
  /** True when the command asked for JSON: the error then prints as JSON too. */
  readonly json: boolean;
}

export type ThingsParse = ThingsCommand | ThingsUsageError;

const isAction = (text: string): text is ThingsAction => Object.hasOwn(thingsActions, text);

/**
 * Reads the words after `things`. [instance] is the `--instance` that came before it. The subcommand comes first,
 * after any `--instance <name>`, `--json` and `--eva`, so each one reads its own options: `active --clear` takes no value,
 * and `edit --clear` takes one.
 */
export function parseThingsArguments(instance: string | undefined, argv: readonly string[]): ThingsParse | "help" {
  let chosenInstance = instance;
  let json = argv.includes("--json");
  const eva = argv.includes("--eva");
  let start = 0;
  for (;;) {
    if (argv[start] === "--json" || argv[start] === "--eva") start += 1;
    else if (argv[start] === "--instance" && argv[start + 1] !== undefined) {
      chosenInstance = argv[start + 1];
      start += 2;
    } else break;
  }
  const first = argv[start];
  const two = `${first ?? ""} ${argv[start + 1] ?? ""}`;
  const action = isAction(two) ? two : first !== undefined && isAction(first) ? first : undefined;
  if (action === undefined) {
    if (first === undefined || first === "--help" || first === "-h") return "help";
    return usageError(
      first.startsWith("-") ? "Name a command of eva things." : `Unknown command things ${first}.`,
      json,
    );
  }
  const spec: ActionSpec = thingsActions[action];
  const use = `Use: eva things ${spec.usage}`;
  const words: string[] = [];
  const options = new Map<string, string[]>();
  const switches = new Set<string>(json ? ["json"] : []);
  for (let index = start + action.split(" ").length; index < argv.length; index += 1) {
    const word = argv[index] ?? "";
    // The sentence of a Need is free text: there, `-h` is a word.
    const inFreeText = spec.moreWords === true && words.length >= 1;
    if (word === "--help" || (word === "-h" && !inFreeText)) return "help";
    if (!word.startsWith("--")) {
      words.push(word);
      continue;
    }
    const name = word.slice(2);
    // Read before the loop: it is no switch of the subcommand.
    if (name === "eva") continue;
    if (name === "json" || (spec.switches ?? []).includes(name)) {
      switches.add(name);
      continue;
    }
    if (name !== "instance" && !(spec.options ?? []).includes(name))
      return usageError(`things ${action} takes no ${word}. ${use}`, json);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) return usageError(`${word} needs a value.`, json);
    index += 1;
    if (name === "instance") chosenInstance = value;
    else options.set(name, [...(options.get(name) ?? []), value]);
  }
  json = switches.has("json");
  if (spec.moreWords === true ? words.length < spec.words : words.length !== spec.words) return usageError(use, json);
  return { command: "things", instance: chosenInstance, action, words, options, switches, json, eva };
}

function usageError(message: string, json: boolean): ThingsUsageError {
  return { command: "usage-error", message, help: thingsUsageText, json };
}
