/**
 * The instance home folder: where one Eva instance keeps its config, secrets, state
 * and logs. Each instance has a name, and its home is `eva-<name>` in the platform's config folder.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { z } from "zod";
import { effortLevels, modelAliases } from "../../shared/engine-port.ts";
import { EvaError } from "../../shared/errors.ts";
import { readJsonTolerant, writeFileAtomic } from "../../shared/files.ts";
import { defaultOutwardActionLevels, outwardActionLevelValues } from "../../shared/outward-actions.ts";
import { googleAccessLevels } from "../google/google-access.ts";
import { cleanVaultPath, defaultLifePlaces, lifePlacesProblem } from "../../shared/life-places.ts";
import { clocks, unitSystems, weekStarts } from "../../shared/time-format.ts";
import { maxChatSuggestionLength, maxChatSuggestions } from "../../shared/chat-suggestions.ts";
import { chatNameLimits, defaultChatNameSettings } from "../../shared/chat-names.ts";
import {
  autoReadChoices,
  defaultReadAloud,
  maxReadAloudSpeed,
  minReadAloudSpeed,
  readAloudEngines,
  readAloudLanguages,
  readAloudScopes,
} from "../../shared/read-aloud.ts";

const outwardActionLevel = z.enum(outwardActionLevelValues).default("ask");
/** 12 hours at most: a turn never runs longer, waits included (#938). */
const answerMinutes = z.number().int().min(1).max(720).nullable();

/** The variable that names the instance of an `eva` command, as `--instance` does. */
export const instanceVariable = "EVA_INSTANCE";
/** The name that setup offers for the first instance on a computer. */
export const firstInstanceName = "eva";
const homePrefix = "eva-";
const namePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const nameMaxLength = 32;

export interface InstancesFolderInputs {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  readonly userHome: string;
}

/** The folder that holds the home of each instance: the platform's config folder. */
export function instancesFolder(inputs: InstancesFolderInputs): string {
  if (inputs.platform === "win32") return inputs.environment["APPDATA"] ?? join(inputs.userHome, "AppData", "Roaming");
  return inputs.environment["XDG_CONFIG_HOME"] ?? join(inputs.userHome, ".config");
}

/** What is wrong with an instance name, or null for a good one. The name is part of a folder and a service name. */
export function instanceNameProblem(name: string): string | null {
  if (name.length <= nameMaxLength && namePattern.test(name)) return null;
  return `"${name}" is not a name for an Eva. Use up to ${String(nameMaxLength)} lower-case letters, digits and dashes, such as eva or ana.`;
}

/**
 * The name that setup offers for a new Eva: the computer user's name, made valid, so that two
 * people's Evas on one computer differ by default. A name already taken gets `-1`, `-2` and on.
 */
export function suggestedInstanceName(userName: string, taken: readonly string[]): string {
  const cleaned = userName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  // A number suffix needs room: the base keeps space for "-99".
  const base = cleaned.slice(0, nameMaxLength - 3).replace(/-+$/, "");
  const name = base === "" || instanceNameProblem(base) !== null ? firstInstanceName : base;
  if (!taken.includes(name)) return name;
  for (let number = 1; ; number += 1) {
    const candidate = `${name}-${String(number)}`;
    if (!taken.includes(candidate)) return candidate;
  }
}

export function instanceHome(folder: string, name: string): string {
  return join(folder, `${homePrefix}${name}`);
}

/** The name of the instance in this home: the folder name without `eva-`. */
export function instanceNameOf(paths: HomePaths): string {
  const folder = basename(resolve(paths.root));
  return folder.startsWith(homePrefix) ? folder.slice(homePrefix.length) : folder;
}

/** The names of the instances in the folder, sorted. Setup writes `config.json`, so a home without it is no instance. */
export function listInstances(folder: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(folder);
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.startsWith(homePrefix))
    .map((entry) => entry.slice(homePrefix.length))
    .filter((name) => instanceNameProblem(name) === null && existsSync(homePaths(instanceHome(folder, name)).config))
    .sort();
}

export interface HomePaths {
  readonly root: string;
  readonly config: string;
  readonly secrets: string;
  /** The ids of the machine migrations that ran. */
  readonly migrationRecord: string;
  readonly lock: string;
  readonly stateFolder: string;
  readonly sessions: string;
  /** The unsent text of each chat. */
  readonly unsentTexts: string;
  /** The whole input and output of the tool steps, one file per chat. */
  readonly stepDetails: string;
  readonly trust: string;
  readonly cloneOrigins: string;
  readonly schedulesState: string;
  readonly telegramState: string;
  /** The problems whose notice the person closed, with their level. */
  readonly hiddenProblems: string;
  /** What Eva told the person in the last 30 days, for the notification center. */
  readonly notificationHistory: string;
  /** The newest held-back release that Eva already announced. */
  readonly updatesState: string;
  /** The hub's memory of the vault structure notices: the version of the last alert and prompt line (#773). */
  readonly vaultStructureState: string;
  /** This computer's memory of the notices about plain versions on the vault remote (#1110). */
  readonly plainHistoryState: string;
  /** The code that pairs the first Telegram chat; present only while no chat is paired. */
  readonly telegramPairingCode: string;
  /** Present while Eva runs; a start that finds it knows the last run ended uncleanly. */
  readonly runningMarker: string;
  readonly devices: string;
  /** Where Eva kept the last location before it moved to `Life/About me.md` (#689). Read once, then deleted. */
  readonly location: string;
  /** The devices that get Eva's alerts as web push notifications. */
  readonly pushSubscriptions: string;
  /** The GitHub account of the saved token, which gives the commit name and email. */
  readonly githubAccount: string;
  readonly logsFolder: string;
  readonly enginesFolder: string;
  /** The read-only copy of each widget (#691), one folder for each, never in the vault. */
  readonly widgetsFolder: string;
  /** The permissions that the person approved for each widget on this computer. */
  readonly widgetApprovals: string;
  /** The hash of each `DATA_FORMAT.md` that this hub wrote into the vault (#692). */
  readonly dataFormats: string;
  /** The update checks of the widgets on this computer, and each update that waits for the person (#693). */
  readonly widgetUpdates: string;
  /** What the person approved for the preview of each clone (#693), apart from the approved records. */
  readonly widgetPreviews: string;
}

export function homePaths(root: string): HomePaths {
  const stateFolder = join(root, "state");
  return {
    root,
    config: join(root, "config.json"),
    secrets: join(root, "secrets.json"),
    migrationRecord: join(root, "migrations.json"),
    lock: join(root, "eva.lock"),
    stateFolder,
    sessions: join(stateFolder, "sessions.json"),
    unsentTexts: join(stateFolder, "unsent-texts.json"),
    stepDetails: join(stateFolder, "step-details"),
    trust: join(stateFolder, "trust.json"),
    cloneOrigins: join(stateFolder, "clone-origins.json"),
    schedulesState: join(stateFolder, "schedules-state.json"),
    telegramState: join(stateFolder, "telegram.json"),
    hiddenProblems: join(stateFolder, "hidden-problems.json"),
    notificationHistory: join(stateFolder, "notification-history.json"),
    updatesState: join(stateFolder, "updates.json"),
    vaultStructureState: join(stateFolder, "vault-structure.json"),
    plainHistoryState: join(stateFolder, "plain-history.json"),
    telegramPairingCode: join(stateFolder, "telegram-pairing-code.txt"),
    runningMarker: join(stateFolder, "running"),
    devices: join(stateFolder, "devices.json"),
    location: join(stateFolder, "location.json"),
    pushSubscriptions: join(stateFolder, "push-subscriptions.json"),
    githubAccount: join(stateFolder, "github-account.json"),
    logsFolder: join(root, "logs"),
    enginesFolder: join(root, "engines"),
    widgetsFolder: join(root, "widgets"),
    widgetApprovals: join(stateFolder, "widget-approvals.json"),
    dataFormats: join(stateFolder, "data-formats.json"),
    widgetUpdates: join(stateFolder, "widget-updates.json"),
    widgetPreviews: join(stateFolder, "widget-previews.json"),
  };
}

/** The engine login folders of an instance home. Each instance has its own, so one Eva never uses another's login (lesson 111). */
export interface EngineFolders {
  readonly claude: string;
  readonly piAgent: string;
  readonly gh: string;
  readonly git: string;
}

export function engineFolders(paths: HomePaths): EngineFolders {
  return {
    claude: join(paths.enginesFolder, "claude"),
    // Not `engines/pi`: pi reads `<agent folder>/prompts/` as templates, and Eva writes her prompts there.
    piAgent: join(paths.enginesFolder, "pi-agent"),
    gh: join(paths.enginesFolder, "gh"),
    git: join(paths.enginesFolder, "git"),
  };
}

/**
 * The global git config of an instance's agents. With `GIT_CONFIG_GLOBAL`, git reads only
 * this file, so it includes the person's own global config first. Then it resets the GitHub
 * helpers: without this, a push asks the OS user's helper and goes out as the first person.
 * Other hosts keep the person's helpers. The instance's commit identity comes after the include,
 * so it wins over the person's global name and email.
 */
export function engineGitConfig(
  environment: Readonly<Record<string, string | undefined>>,
  file: string,
  identity: CommitIdentity = { name: null, email: null },
): string {
  // Git expands `~/` in an include path itself, on Windows too.
  // An Eva started from this instance's own agent gets this file; including it again would loop.
  const fromEnvironment = environment["GIT_CONFIG_GLOBAL"];
  const ownGlobal =
    fromEnvironment === undefined || resolve(fromEnvironment) === resolve(file) ? undefined : fromEnvironment;
  const xdgConfig = environment["XDG_CONFIG_HOME"];
  const includes =
    ownGlobal !== undefined
      ? [ownGlobal]
      : [xdgConfig === undefined ? "~/.config/git/config" : join(xdgConfig, "git", "config"), "~/.gitconfig"];
  const quote = (value: string): string => `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
  return [
    "# Written by Eva at each start. Edits here get lost.",
    "[include]",
    ...includes.map((path) => `\tpath = ${quote(path)}`),
    '[credential "https://github.com"]',
    "\thelper =",
    "\thelper = !gh auth git-credential",
    ...(identity.name === null && identity.email === null ? [] : ["[user]"]),
    ...(identity.name === null ? [] : [`\tname = ${quote(identity.name)}`]),
    ...(identity.email === null ? [] : [`\temail = ${quote(identity.email)}`]),
    "",
  ].join("\n");
}

/** The name and email of an instance's commits. A null part leaves that part to git's own settings. */
export interface CommitIdentity {
  readonly name: string | null;
  readonly email: string | null;
}

/** The variables that point each engine at its folder. */
export function engineFolderVariables(folders: EngineFolders): Record<string, string> {
  return { CLAUDE_CONFIG_DIR: folders.claude, PI_CODING_AGENT_DIR: folders.piAgent, GH_CONFIG_DIR: folders.gh };
}

/** Creates the home and state folders, readable by the OS user only. Windows ignores the mode. */
export function createHomeFolders(paths: HomePaths): void {
  for (const folder of [paths.root, paths.stateFolder]) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    // mkdirSync leaves the mode of a folder that exists as it is: an older install made it with the default mode.
    chmodSync(folder, 0o700);
  }
}

type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Reads the engine settings from before #550: `claudeCode.defaultModel` became `defaultModel`, and its
 * `default` reads as Smart. pi's one `default` model fills each tier that names none. A satellite
 * reads an old vault until the hub migrates it, so the old form wins when both are there. A Project
 * default that is missing takes the Assistant default (#1261).
 */
export function withOldEngineSettings(value: unknown): unknown {
  if (!isJsonObject(value)) return value;
  const engines: JsonObject = { ...value };
  const claudeCode = engines["claudeCode"];
  if (isJsonObject(claudeCode) && "defaultModel" in claudeCode) {
    const { defaultModel: old, ...rest } = claudeCode;
    engines["claudeCode"] = rest;
    engines["defaultModel"] = old === "default" ? "opus" : old;
  }
  const pi = engines["pi"];
  const models = isJsonObject(pi) ? pi["models"] : undefined;
  if (isJsonObject(pi) && isJsonObject(models) && "default" in models) {
    const { default: old, ...tiers } = models;
    const filled = Object.fromEntries(modelAliases.map((alias) => [alias, tiers[alias] ?? old]));
    engines["pi"] = { ...pi, models: filled };
  }
  // Before #1261, one default served every chat. Project chats keep it until the person picks another.
  // An older Eva that saves the vault drops these keys, so the fill also runs after the update.
  if (!("projectDefaultModel" in engines) && "defaultModel" in engines)
    engines["projectDefaultModel"] = engines["defaultModel"];
  if (!("projectDefaultEffort" in engines) && "defaultEffort" in engines)
    engines["projectDefaultEffort"] = engines["defaultEffort"];
  return engines;
}

/** A vault path as text. A person may type `\` or a final `/`, so the schema keeps the clean form. */
const lifePlaceText = z
  .string()
  .min(1)
  .transform((text) => cleanVaultPath(text) ?? text);

export const configSchema = z.object({
  version: z.literal(1).default(1),
  vaultPath: z.string().min(1).nullable().default(null),
  /** This machine's name in `.eva/hub.json`. Null: the computer's host name. */
  machineName: z.string().min(1).nullable().default(null),
  port: z.number().int().min(1024).max(65535).default(7420),
  timeZone: z.string().min(1).nullable().default(null),
  /** The language of Eva's answers, as the person writes it, such as Spanish. Null: not set. */
  language: z.string().min(1).nullable().default(null),
  /** Null: not set, so Eva keeps her old forms: metric, a 24-hour clock and a week from Monday. */
  units: z.enum(unitSystems).nullable().default(null),
  clock: z.enum(clocks).nullable().default(null),
  weekStart: z.enum(weekStarts).nullable().default(null),
  /**
   * Where the About me note and each Life kind live in the vault, from the vault root. The person
   * can move them; `.eva/` and `Projects/` stay fixed (#1182).
   */
  lifePlaces: z
    .object({
      aboutMe: lifePlaceText.default(defaultLifePlaces.aboutMe),
      cases: lifePlaceText.default(defaultLifePlaces.cases),
      people: lifePlaceText.default(defaultLifePlaces.people),
      inventory: lifePlaceText.default(defaultLifePlaces.inventory),
      pets: lifePlaceText.default(defaultLifePlaces.pets),
      periods: lifePlaceText.default(defaultLifePlaces.periods),
    })
    .superRefine((places, context) => {
      const problem = lifePlacesProblem(places);
      if (problem !== null) context.addIssue({ code: "custom", message: problem });
    })
    .default(defaultLifePlaces),
  projectRoots: z.array(z.string().min(1)).default([]),
  sync: z
    .object({
      enabled: z.boolean().default(true),
      sweepSeconds: z.number().int().min(10).default(60),
      /** Minutes between two fetches of the vault's remote. Null: only before each Assistant turn. */
      pullIntervalMinutes: z.number().int().min(1).nullable().default(5),
    })
    .default({ enabled: true, sweepSeconds: 60, pullIntervalMinutes: 5 }),
  updates: z
    .object({
      frequency: z.enum(["off", "hourly", "daily", "weekly"]).default("daily"),
      /** The largest step that Eva installs by herself: a fix, a feature, or a breaking change. */
      install: z.enum(["patch", "minor", "major"]).default("minor"),
    })
    .default({ frequency: "daily", install: "minor" }),
  widgets: z
    .object({
      /** Minutes between two update checks of the person's own widgets (#693). Every other widget: once a day. */
      checkIntervalMinutes: z.number().int().min(5).default(30),
    })
    .default({ checkIntervalMinutes: 30 }),
  evaWork: z
    .object({
      /** Minutes between two rounds of Eva's work (#1415). Each round also runs the calendar pass of the Things. */
      intervalMinutes: z.number().int().min(1).default(10),
    })
    .default({ intervalMinutes: 10 }),
  engines: z
    .preprocess(
      withOldEngineSettings,
      z.object({
        default: z.enum(["claude-code", "pi"]).default("claude-code"),
        /** The model tier of a new Assistant chat. */
        defaultModel: z.enum(modelAliases).default("opus"),
        /** The effort of a new Assistant chat. A model with no effort level ignores it. */
        defaultEffort: z.enum(effortLevels).default("medium"),
        /** The model tier of a new Project chat (#1261). `defaultModel` serves Assistant chats. */
        projectDefaultModel: z.enum(modelAliases).default("opus"),
        /** The effort of a new Project chat. */
        projectDefaultEffort: z.enum(effortLevels).default("medium"),
        claudeCode: z
          .object({
            executable: z.string().min(1).nullable().default(null),
            /** How Claude Code asks before a tool runs. `bypassPermissions` skips its own checks, not the outward action levels. */
            permissionMode: z.enum(["auto", "bypassPermissions"]).default("auto"),
            /**
             * An Anthropic-compatible provider, such as DeepSeek, with the model of each tier (#1215).
             * All of it or none: a half provider would send the key to Anthropic. Its key is a secret.
             */
            provider: z
              .object({
                baseUrl: z
                  .string()
                  .trim()
                  .refine(
                    (url) => /^https:\/\/[^\s/]+(\/\S*)?$/.test(url),
                    "Give the web address of the provider, with https://.",
                  ),
                models: z.object({
                  opus: z.string().trim().min(1),
                  sonnet: z.string().trim().min(1),
                  haiku: z.string().trim().min(1),
                }),
              })
              .nullable()
              .default(null),
          })
          .default({ executable: null, permissionMode: "auto", provider: null }),
        pi: z
          .object({
            /** The program that starts pi. Null: `pi` found on PATH. */
            executable: z.string().min(1).nullable().default(null),
            /**
             * The pi model of each tier, such as `openai/gpt-5` for `opus`. A chat keeps its
             * tier (lesson 121); null: pi's own default.
             */
            models: z
              .object({
                opus: z.string().min(1).nullable().default(null),
                sonnet: z.string().min(1).nullable().default(null),
                haiku: z.string().min(1).nullable().default(null),
              })
              .default({ opus: null, sonnet: null, haiku: null }),
          })
          .default({ executable: null, models: { opus: null, sonnet: null, haiku: null } }),
      }),
    )
    .default({
      default: "claude-code",
      defaultModel: "opus",
      defaultEffort: "medium",
      projectDefaultModel: "opus",
      projectDefaultEffort: "medium",
      claudeCode: { executable: null, permissionMode: "auto", provider: null },
      pi: { executable: null, models: { opus: null, sonnet: null, haiku: null } },
    }),
  /**
   * What Eva does with each outward action in an Assistant chat. A preference of the person, so it
   * lives in the vault: it is not a security setting, and an agent can edit it (#914).
   */
  outwardActions: z
    .object({
      pushCode: outwardActionLevel,
      github: outwardActionLevel,
      shareDriveFile: outwardActionLevel,
      sendEmail: outwardActionLevel,
      calendarInvitations: outwardActionLevel,
      sendData: outwardActionLevel,
      changeSchedules: outwardActionLevel,
    })
    .default(defaultOutwardActionLevels),
  /**
   * How long Eva waits for the person's answer, in minutes. Null: no limit. A permission with no
   * answer is denied, so a longer wait never allows more, and the vault may hold it (#938).
   */
  answerTimeouts: z
    .object({
      permissionMinutes: answerMinutes.default(10),
      questionMinutes: answerMinutes.default(null),
    })
    .default({ permissionMinutes: 10, questionMinutes: null }),
  /**
   * The message suggestions of an empty chat, which a tap puts in the message box (#1231). Null: the
   * defaults of the web app, so a change to them reaches each person who never edited the list.
   */
  chatSuggestions: z
    .array(z.string().trim().min(1).max(maxChatSuggestionLength))
    .max(maxChatSuggestions)
    .nullable()
    .default(null),
  /** How the web app reads Eva's answers aloud (#1252). The voice stays in each browser. */
  readAloud: z
    // A key of a newer Eva stays, so a save here does not drop it.
    .looseObject({
      speed: z.number().min(minReadAloudSpeed).max(maxReadAloudSpeed).default(defaultReadAloud.speed),
      scope: z.enum(readAloudScopes).default(defaultReadAloud.scope),
      autoRead: z.enum(autoReadChoices).default(defaultReadAloud.autoRead),
      /** Language codes, such as `es`. Empty: Eva's answer language, then the languages of the browser. */
      languages: z.array(z.string().min(1)).default([]),
      engine: z.enum(readAloudEngines).default(defaultReadAloud.engine),
    })
    .default({ ...defaultReadAloud, languages: [] }),
  /** How a model names the chats (#1288). The rules stay in `chat-names.md`. */
  chatNames: z
    // A key of a newer Eva stays, so a save here does not drop it.
    .looseObject({
      enabled: z.boolean().nullable().default(defaultChatNameSettings.enabled),
      model: z.enum(modelAliases).default(defaultChatNameSettings.model),
      everyTurns: z.number().int().min(0).max(chatNameLimits.everyTurns).default(defaultChatNameSettings.everyTurns),
      lastTurns: z.number().int().min(0).max(chatNameLimits.lastTurns).default(defaultChatNameSettings.lastTurns),
      samplePercent: z
        .number()
        .int()
        .min(0)
        .max(chatNameLimits.samplePercent)
        .default(defaultChatNameSettings.samplePercent),
      sampleMax: z.number().int().min(0).max(chatNameLimits.sampleMax).default(defaultChatNameSettings.sampleMax),
      includeFirst: z.boolean().default(defaultChatNameSettings.includeFirst),
      readEarlierNames: z.boolean().default(defaultChatNameSettings.readEarlierNames),
    })
    .default({ ...defaultChatNameSettings }),
  telegram: z
    .object({
      allowedChatId: z.number().int().nullable().default(null),
      /** The person who paired the chat; in a group, only this person may act. */
      allowedUserId: z.number().int().nullable().default(null),
      /** True: the person does not use Telegram, so the setup hides its step until a bot token is saved (#920). */
      setupDismissed: z.boolean().default(false),
      /** True: answers go as classic Telegram messages, for a Telegram app that does not show rich messages. */
      classicMessages: z.boolean().default(false),
    })
    .default({ allowedChatId: null, allowedUserId: null, setupDismissed: false, classicMessages: false }),
  trust: z
    .object({ trustedRepositoryOwners: z.array(z.string().min(1)).default([]) })
    .default({ trustedRepositoryOwners: [] }),
  /** The name and email of this Eva's commits. Null: the GitHub account's, then the computer user's git settings. */
  git: z
    .object({
      name: z.string().min(1).nullable().default(null),
      email: z.string().min(1).nullable().default(null),
    })
    .default({ name: null, email: null }),
  google: z
    .object({
      /** The Google account that the Google tools act for. Google stays off until it is set. */
      email: z.string().min(1).nullable().default(null),
      services: z
        .array(z.enum(["calendar", "drive", "contacts", "tasks", "gmail"]))
        .default(["calendar", "drive", "contacts", "tasks"]),
      /** The access level of each service. Every service starts read-only. */
      access: z
        .object({
          calendar: z.enum(googleAccessLevels.calendar).default("readonly"),
          drive: z.enum(googleAccessLevels.drive).default("readonly"),
          contacts: z.enum(googleAccessLevels.contacts).default("readonly"),
          tasks: z.enum(googleAccessLevels.tasks).default("readonly"),
          gmail: z.enum(googleAccessLevels.gmail).default("readonly"),
        })
        .default({
          calendar: "readonly",
          drive: "readonly",
          contacts: "readonly",
          tasks: "readonly",
          gmail: "readonly",
        }),
      /** The old single switch. Only the 2026-10-20 migration reads it. A save before that migration keeps it. */
      readOnly: z.boolean().optional(),
    })
    .default({
      email: null,
      services: ["calendar", "drive", "contacts", "tasks"],
      access: { calendar: "readonly", drive: "readonly", contacts: "readonly", tasks: "readonly", gmail: "readonly" },
    }),
  voice: z
    .object({
      /** A whisper.cpp model file. Voice notes stay off until it is set. */
      modelPath: z.string().min(1).nullable().default(null),
      vadModelPath: z.string().min(1).nullable().default(null),
      whisperExecutable: z.string().min(1).default("whisper-cli"),
      ffmpegExecutable: z.string().min(1).default("ffmpeg"),
      language: z.string().min(1).nullable().default(null),
    })
    .default({
      modelPath: null,
      vadModelPath: null,
      whisperExecutable: "whisper-cli",
      ffmpegExecutable: "ffmpeg",
      language: null,
    }),
  /** Read aloud with Piper on this machine (#1253). The voice files are on the machine, so the choice is too. */
  speech: z
    .object({
      /** Null: Eva's own copy only. On Linux desktops, `piper` on the PATH is often a mouse settings program. */
      piperExecutable: z.string().min(1).nullable().default(null),
      /** The chosen voice of each language, such as `{ "es": "es_ES-davefx-medium" }`. Else the first on the disk. */
      // One key for each language, not a record: the stored-name check lists each key.
      voices: z
        .object(Object.fromEntries(readAloudLanguages.map((language) => [language.code, z.string().min(1).optional()])))
        .default({}),
    })
    .default({ piperExecutable: null, voices: {} }),
  /**
   * The command that prints the data of the person's task app, for the widget input `eva-task-app`
   * (#1144), as a program and its arguments, with no shell. Null: no task app. It runs with Eva's
   * rights, so only the instance owner sets it, in this file: the settings API refuses it.
   */
  taskApp: z.object({ command: z.array(z.string().min(1)).min(1).nullable().default(null) }).default({ command: null }),
  remoteAccess: z
    .object({
      /** Host names that reach this instance through `tailscale serve`, such as eva.example-tailnet.ts.net. */
      hostNames: z.array(z.string().min(1)).default([]),
      /** Empty: only the Tailscale account that owns this machine. */
      allowedTailscaleIdentities: z.array(z.string().min(1)).default([]),
      /** Publish the web UI in the tailnet with `tailscale serve` at start, when Tailscale runs. */
      tailscaleServe: z.boolean().default(true),
    })
    .default({ hostNames: [], allowedTailscaleIdentities: [], tailscaleServe: true }),
});

export type EvaConfig = z.infer<typeof configSchema>;

export const defaultConfig: EvaConfig = configSchema.parse({});

/** Checks a whole config. Throws an EvaError that names each bad field. */
export function parseConfig(value: unknown, source: string): EvaConfig {
  const parsed = configSchema.safeParse(value);
  if (!parsed.success) throw new EvaError("config_invalid", describeIssues(source, parsed.error));
  return parsed.data;
}

/** Loads `config.json`. A missing file means the defaults; an invalid file is an EvaError. */
export function loadConfig(paths: HomePaths): EvaConfig {
  const read = readJsonTolerant(paths.config);
  if (!read.ok && read.reason === "missing") return defaultConfig;
  if (!read.ok) throw new EvaError("config_invalid", `${paths.config} is not valid JSON.`);
  const parsed = configSchema.safeParse(read.value);
  if (!parsed.success) throw new EvaError("config_invalid", describeIssues(paths.config, parsed.error));
  return parsed.data;
}

export function saveConfig(paths: HomePaths, config: EvaConfig): void {
  writeFileAtomic(paths.config, JSON.stringify(config, null, 2) + "\n");
}

export const secretsSchema = z
  .object({
    telegramBotToken: z.string().min(1),
    claudeOauthToken: z.string().min(1),
    /** The API key of the Claude Code provider in `engines.claudeCode.provider`. */
    claudeProviderKey: z.string().min(1),
    githubToken: z.string().min(1),
    localApiToken: z.string().min(1),
    googleOauthClientId: z.string().min(1),
    googleOauthClientSecret: z.string().min(1),
    /** The private key that signs web push requests (VAPID), as base64 PKCS #8. Eva makes it. */
    webPushPrivateKey: z.string().min(1),
  })
  .partial();

export type EvaSecrets = z.infer<typeof secretsSchema>;

/** Loads `secrets.json`. A missing file means no secrets. */
export function loadSecrets(paths: HomePaths): EvaSecrets {
  const read = readJsonTolerant(paths.secrets);
  if (!read.ok && read.reason === "missing") return {};
  if (!read.ok) throw new EvaError("config_invalid", `${paths.secrets} is not valid JSON.`);
  const parsed = secretsSchema.safeParse(read.value);
  if (!parsed.success) throw new EvaError("config_invalid", describeIssues(paths.secrets, parsed.error));
  return parsed.data;
}

/** Writes `secrets.json`, readable by the OS user only. */
export function saveSecrets(paths: HomePaths, secrets: EvaSecrets): void {
  writeFileAtomic(paths.secrets, JSON.stringify(secrets, null, 2) + "\n");
}

function describeIssues(file: string, error: z.ZodError): string {
  const details = error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
  return `${file} is invalid: ${details}`;
}
