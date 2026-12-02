/**
 * The one reader of the places that the person chose for the About me note and the Life kinds
 * (#1182). Every code that reads one of them calls this, so a new reader cannot miss the setting.
 * The setting is not a security setting: it only says where the person keeps notes, and a bad value
 * falls back to the default place.
 */
import { statSync } from "node:fs";
import { readJsonTolerant } from "../../shared/files.ts";
import { defaultLifePlaces, lifePlacesFrom, type LifePlaces } from "../../shared/life-places.ts";
import { movedSettingsFile, readablePath } from "./settings-folder.ts";

const cache = new Map<string, { readonly stamp: string; readonly places: LifePlaces }>();

/** The places of a vault, from the vault's settings file. Each missing or bad place is its default. */
export function readLifePlaces(vaultPath: string): LifePlaces {
  const path = readablePath(movedSettingsFile(vaultPath, "settings.json"));
  let stamp: string;
  try {
    const stat = statSync(path);
    // The atomic save renames a new file in, so its inode changes even when the time and size do not.
    stamp = `${path}:${String(stat.mtimeMs)}:${String(stat.ctimeMs)}:${String(stat.ino)}:${String(stat.size)}`;
  } catch {
    return defaultLifePlaces;
  }
  const cached = cache.get(vaultPath);
  if (cached?.stamp === stamp) return cached.places;
  const read = readJsonTolerant(path);
  const value = read.ok && typeof read.value === "object" && read.value !== null ? read.value : {};
  const places = lifePlacesFrom((value as Record<string, unknown>)["lifePlaces"]);
  cache.set(vaultPath, { stamp, places });
  return places;
}
