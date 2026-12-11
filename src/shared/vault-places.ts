/**
 * The words and shapes of the vault places that Eva needs (#1183), for the core and every front end.
 * The web page imports this file, so it must stay free of Node modules. The check itself is in
 * `src/core/vault/vault-places.ts`.
 */
import type { LifePlaceKey } from "./life-places.ts";

export type VaultPlaceKey = "eva" | "projects" | LifePlaceKey;

export interface MissingVaultPlace {
  readonly key: VaultPlaceKey;
  /** From the vault root. A folder ends with `/`. */
  readonly path: string;
  /** The person can choose another location for it in Settings (#1182). */
  readonly movable: boolean;
}

export interface PlacesCreated {
  readonly created: readonly string[];
  readonly failed: readonly string[];
}

/** What "Create them" did: the files that it wrote, the ones that it could not, and the places still missing. */
export interface VaultPlacesResult extends PlacesCreated {
  readonly missing: readonly MissingVaultPlace[];
}

/**
 * The line that each new Assistant chat gets while a place is missing. The base prompt says what to
 * do with it. Eva builds it once per chat, so the prompt cache holds (lesson 40).
 */
export function vaultPlacesPromptLine(missing: readonly MissingVaultPlace[]): string | null {
  if (missing.length === 0) return null;
  return `[Vault places missing: ${missing.map((place) => place.path).join(", ")}. Run \`eva vault-places create\` when the person agrees.]`;
}

/** The result in words, for a chat, the terminal, Telegram and the web page. */
export function describeVaultPlaces(result: VaultPlacesResult): string {
  return [
    result.created.length === 0 ? "Eva created no file." : `Eva created ${result.created.join(", ")}.`,
    result.failed.length === 0
      ? ""
      : `Eva could not write ${result.failed.join(", ")}: a file may be in the way, or another program may lock the folder.`,
    result.missing.length === 0
      ? "The vault has every place that Eva needs."
      : `Still missing: ${result.missing.map((place) => place.path).join(", ")}.`,
  ]
    .filter((part) => part !== "")
    .join(" ");
}

/** The lines that the setup shows after a clone, in the terminal and on the web page. */
export function vaultPlacesSetupLines(missing: readonly MissingVaultPlace[]): string[] {
  if (missing.length === 0) return [];
  const movable = missing.filter((place) => place.movable).map((place) => place.path);
  return [
    `The vault lacks places that Eva needs: ${missing.map((place) => place.path).join(", ")}. They are essential: their pages stay empty without them.`,
    ...(movable.length === 0
      ? []
      : [
          `You can also choose another location for ${movable.join(", ")} in Settings, Vault and sync, Where your notes live.`,
        ]),
  ];
}
