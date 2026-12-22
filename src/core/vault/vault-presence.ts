import { EvaError } from "../../shared/errors.ts";

/**
 * The vault folder, or the refusal of a call that needs it. It is not in `vault-folders.ts`, which the web page
 * imports.
 */
export function requireVault(vaultPath: string | null): string {
  if (vaultPath === null)
    throw new EvaError("vault_not_found", "Eva needs your vault. Finish the setup in Settings, on Eva's page.");
  return vaultPath;
}
