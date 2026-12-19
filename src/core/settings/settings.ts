/**
 * The settings of a person live in the vault, in `.eva/settings/settings.json`, so every machine with the
 * vault uses the same ones. The settings of one machine, such as the vault folder,
 * the port and the program paths, stay in the home's `config.json`. Secrets never go in the vault.
 */
import { existsSync } from "node:fs";
import { movedSettingsFile, readablePath, writeSettingsFile, type VaultSettingsFile } from "./settings-folder.ts";
import { lifePlacesFrom } from "../../shared/life-places.ts";
import { chatSuggestionsFrom } from "../../shared/chat-suggestions.ts";
import { readAloudFrom } from "../../shared/read-aloud.ts";
import { chatNameSettingsFrom } from "../../shared/chat-names.ts";
import { EvaError } from "../../shared/errors.ts";
import { readJsonTolerant, writeFileAtomic } from "../../shared/files.ts";
import {
  defaultConfig,
  parseConfig,
  saveConfig,
  withOldEngineSettings,
  type EvaConfig,
  type HomePaths,
} from "./home.ts";
import { withMachineDefaults } from "./machine-defaults.ts";
import { assertVaultWritable, vaultAhead } from "../migrations/migrations.ts";

/** The settings that the vault holds, as dotted keys. Every other key belongs to the machine. */
export const sharedSettingKeys: readonly string[] = [
  "timeZone",
  "language",
  "units",
  "clock",
  "weekStart",
  "lifePlaces",
  "sync.sweepSeconds",
  "sync.pullIntervalMinutes",
  "updates",
  "widgets.checkIntervalMinutes",
  "evaWork.intervalMinutes",
  "engines.default",
  "engines.defaultModel",
  "engines.defaultEffort",
  "engines.projectDefaultModel",
  "engines.projectDefaultEffort",
  "engines.pi.models",
  "google.email",
  "voice.language",
  "outwardActions",
  "answerTimeouts",
  "chatSuggestions",
  "readAloud",
  "chatNames",
  "telegram.classicMessages",
];

/**
 * Vault keys from before a migration. Eva still reads them, so a satellite reads a vault that the hub
 * did not migrate yet. `parseConfig` moves each one to its new key.
 */
const oldSharedSettingKeys: readonly string[] = ["engines.claudeCode.defaultModel"];

type SettingsObject = Record<string, unknown>;

export interface LoadedSettings {
  readonly config: EvaConfig;
  /** Why the vault's settings file was not used, or null. */
  readonly problem: string | null;
}

export function vaultSettingsPath(vaultPath: string): string {
  return vaultSettingsFile(vaultPath).path;
}

function vaultSettingsFile(vaultPath: string): VaultSettingsFile {
  return movedSettingsFile(vaultPath, "settings.json");
}

/** The machine's `config.json`, with the machine's own defaults, and the vault's settings on top. */
export function loadSettings(paths: HomePaths): LoadedSettings {
  const read = readJsonTolerant(paths.config);
  if (!read.ok && read.reason === "invalid") throw new EvaError("config_invalid", `${paths.config} is not valid JSON.`);
  const machine = read.ok ? parseConfig(read.value, paths.config) : defaultConfig;
  return withVaultSettings(withMachineDefaults(machine, { homeRoot: paths.root, exists: existsSync }));
}

/**
 * Puts the vault's settings on top of a config. A broken file in the vault, which can arrive from
 * another machine, never stops Eva: she keeps the config and names the problem (lesson 54).
 */
export function withVaultSettings(config: EvaConfig): LoadedSettings {
  if (config.vaultPath === null) return { config, problem: null };
  const file = readablePath(vaultSettingsFile(config.vaultPath));
  const read = readJsonTolerant(file);
  if (!read.ok) return { config, problem: read.reason === "missing" ? null : `${file} is not valid JSON.` };
  if (!isObject(read.value)) return { config, problem: `${file} does not hold a JSON object.` };
  try {
    const vaultSettings = pickKeys(read.value, [...sharedSettingKeys, ...oldSharedSettingKeys]);
    // A bad set of places or a bad list of suggestions, such as one that a merge made, falls back to the defaults.
    // It must not make Eva drop every other setting of the vault (#1182).
    if ("lifePlaces" in vaultSettings) vaultSettings["lifePlaces"] = lifePlacesFrom(vaultSettings["lifePlaces"]);
    if ("chatSuggestions" in vaultSettings)
      vaultSettings["chatSuggestions"] = chatSuggestionsFrom(vaultSettings["chatSuggestions"]);
    if ("readAloud" in vaultSettings) vaultSettings["readAloud"] = readAloudFrom(vaultSettings["readAloud"]);
    if ("chatNames" in vaultSettings) vaultSettings["chatNames"] = chatNameSettingsFrom(vaultSettings["chatNames"]);
    // Before the merge: the machine's config already holds a Project default, so a vault from before
    // #1261 would otherwise give Project chats the machine's default in place of its own.
    if ("engines" in vaultSettings) vaultSettings["engines"] = withOldEngineSettings(vaultSettings["engines"]);
    return { config: parseConfig(mergeSettings(config, vaultSettings), file), problem: null };
  } catch (error) {
    return { config, problem: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Writes the vault's part to the vault and the rest to `config.json`. Without a vault, all of it goes
 * to `config.json`. A change to the vault's part fails with `vault_ahead` when a newer Eva migrated the vault.
 */
export function saveSettings(paths: HomePaths, config: EvaConfig): void {
  const vaultPath = config.vaultPath;
  if (vaultPath === null || !existsSync(vaultPath)) {
    saveConfig(paths, config);
    return;
  }
  const machine = omitKeys(config, sharedSettingKeys);
  const ahead = vaultAhead(vaultPath) !== null;
  if (ahead) {
    // A newer Eva migrated the vault, so its file stays as it is. A save that would need a change to it fails.
    const shared = (settings: EvaConfig): string => JSON.stringify(pickKeys(settings, sharedSettingKeys));
    const after = withVaultSettings(parseConfig(machine, paths.config)).config;
    if (shared(after) !== shared(config)) assertVaultWritable(vaultPath);
  }
  writeFileAtomic(paths.config, toJson(machine));
  if (!ahead) {
    const file = vaultSettingsFile(vaultPath);
    const shared = pickKeys(config, sharedSettingKeys);
    writeSettingsFile(file, toJson({ ...shared, ...unknownVaultKeys(file) }));
  }
}

/**
 * The top-level keys of the vault's file that this Eva does not know, such as a setting that a
 * newer satellite added. They stay, so an older hub's save never drops them.
 */
function unknownVaultKeys(file: VaultSettingsFile): SettingsObject {
  let kept: SettingsObject = {};
  // Both places: before the move, a newer satellite may have written only one of them.
  for (const path of [file.oldPath, file.path]) {
    const read = readJsonTolerant(path);
    if (!read.ok || !isObject(read.value)) continue;
    kept = { ...kept, ...Object.fromEntries(Object.entries(read.value).filter(([key]) => !(key in defaultConfig))) };
  }
  return kept;
}

/** A config with a change, such as `{ updates: { frequency: "weekly" } }`, on top. Throws on a bad value. */
export function applySettingsChange(config: EvaConfig, change: Readonly<SettingsObject>): EvaConfig {
  return parseConfig(mergeSettings(config, change), "The settings change");
}

/** Checks a change and saves it, for a command that runs while Eva is stopped. */
export function changeSettings(paths: HomePaths, change: Readonly<SettingsObject>): EvaConfig {
  const changed = applySettingsChange(loadSettings(paths).config, change);
  saveSettings(paths, changed);
  return changed;
}

/** True for a dotted key that names a setting, such as `updates.frequency`. */
export function isSettingKey(key: string): boolean {
  let current: unknown = defaultConfig;
  for (const part of key.split(".")) {
    if (!isObject(current) || !(part in current)) return false;
    current = current[part];
  }
  return true;
}

/** True when the vault holds this setting, so it applies on every machine. */
export function isSharedSettingKey(key: string): boolean {
  return [...sharedSettingKeys, ...oldSharedSettingKeys].some(
    (shared) => key === shared || key.startsWith(`${shared}.`),
  );
}

/** The change for one dotted key. The value is JSON when it parses as JSON, and text otherwise. */
export function settingChange(key: string, value: string): SettingsObject {
  // An old key still works for one release: `parseConfig` moves it to its new key.
  if (!isSettingKey(key) && !oldSharedSettingKeys.includes(key))
    throw new EvaError("config_invalid", `${key} is not a setting.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    parsed = value;
  }
  return key.split(".").reduceRight<unknown>((inner, part) => ({ [part]: inner }), parsed) as SettingsObject;
}

/** Every setting as one `key = value` line, with where it lives. */
export function describeSettings(config: EvaConfig): string[] {
  return leaves(config, "").map(
    ([key, value]) => `${key} = ${JSON.stringify(value)}${isSharedSettingKey(key) ? "  (vault)" : ""}`,
  );
}

function leaves(value: unknown, prefix: string): [string, unknown][] {
  if (!isObject(value)) return [[prefix, value]];
  return Object.entries(value).flatMap(([key, inner]) => leaves(inner, prefix === "" ? key : `${prefix}.${key}`));
}

/** Objects merge key by key; any other value, an array included, replaces the old one. */
function mergeSettings(base: unknown, change: unknown): unknown {
  if (!isObject(base) || !isObject(change)) return change;
  const merged: SettingsObject = { ...base };
  for (const [key, value] of Object.entries(change)) merged[key] = mergeSettings(base[key], value);
  return merged;
}

function pickKeys(source: unknown, keys: readonly string[]): SettingsObject {
  let picked: SettingsObject = {};
  for (const key of keys) {
    const parts = key.split(".");
    let current: unknown = source;
    for (const part of parts) current = isObject(current) ? current[part] : undefined;
    if (current === undefined) continue;
    picked = mergeSettings(
      picked,
      parts.reduceRight<unknown>((inner, part) => ({ [part]: inner }), current),
    ) as SettingsObject;
  }
  return picked;
}

function omitKeys(source: SettingsObject, keys: readonly string[]): SettingsObject {
  const copy = structuredClone(source);
  for (const key of keys) removeKey(copy, key.split("."));
  return copy;
}

/** Removes a dotted key, and each parent object that the removal leaves empty. */
function removeKey(parent: unknown, parts: readonly string[]): void {
  const [first, ...rest] = parts;
  if (!isObject(parent) || first === undefined) return;
  if (rest.length === 0) {
    Reflect.deleteProperty(parent, first);
    return;
  }
  removeKey(parent[first], rest);
  const child = parent[first];
  if (isObject(child) && Object.keys(child).length === 0) Reflect.deleteProperty(parent, first);
}

function isObject(value: unknown): value is SettingsObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toJson(value: unknown): string {
  return JSON.stringify(value, null, 2) + "\n";
}
