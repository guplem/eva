/**
 * The checks of the actions of the Files page that make a file secret or plain: Encrypt (#1108)
 * and Decrypt (#1109). Each check only reads the disk, and answers vault paths. `VaultEncryption` then
 * writes, inside a sync step.
 */
import { join, relative, sep } from "node:path";
import { encryptActionEnd, fixedSecretPatterns, isNeverEncrypted, SecretMatcher } from "../vault/secret-files.ts";
import { isCloneFolderFile } from "../vault/vault-commit-rules.ts";
import { existsAt, isPlainFileEntry, notWritable, problemOfName, resolveInVault } from "./file-browser.ts";
import { isScratchPath } from "./scratch-folders.ts";
import { isEncryptedOnDisk, isPlainSecretName } from "./secret-paths.ts";

/** The file that the Encrypt action moves, and its new name with the `.eva-secret` end. */
export interface EncryptMove {
  readonly from: string;
  readonly to: string;
}

/**
 * Checks the file that the person wants to encrypt, and gives its new name (#1108). The checks that
 * need the vault's key run in `VaultEncryption`, which makes the move inside a sync step.
 */
export function encryptMoveOf(vaultPath: string, requested: string): EncryptMove {
  const { root, path, notFound } = resolveInVault(vaultPath, requested);
  if (path === "") throw notWritable("Pick a file to encrypt.");
  const parts = path.split("/");
  const oldName = parts.pop() ?? "";
  const name = `${oldName}${encryptActionEnd}`;
  const nameProblem = problemOfName(name);
  if (nameProblem !== null) throw notWritable(nameProblem);
  const folder = resolveInVault(vaultPath, parts.join("/")).resolved;
  const folderParts = relative(root, folder)
    .split(sep)
    .filter((part) => part !== "");
  const from = [...folderParts, oldName].join("/");
  const to = [...folderParts, name].join("/");
  if (!existsAt(join(folder, oldName))) throw notFound;
  if (!isPlainFileEntry(join(folder, oldName)))
    throw notWritable("Eva encrypts one file at a time, not a folder or a link.");
  // The sync never encrypts a file of a clone or of `.eva/`, and Eva and her agents need some files plain.
  // A password change skips each scratch folder, so a file there would stay on the old key.
  if (
    isCloneFolderFile(from) ||
    isScratchPath(from) ||
    from.toLowerCase().startsWith(".eva/") ||
    isNeverEncrypted(from) ||
    !new SecretMatcher(fixedSecretPatterns).matches(to)
  )
    throw notWritable("Eva keeps this file plain, so she does not encrypt it.");
  if (existsAt(join(folder, name))) throw notWritable(`${name} is in this folder already.`);
  return { from, to };
}

/**
 * Checks the file that the person wants to decrypt, and gives its name without the `.eva-secret`
 * end (#1109). `VaultEncryption` decrypts it with the unlocked key, inside the vault lock.
 */
export function decryptMoveOf(vaultPath: string, requested: string): EncryptMove {
  const { root, path, notFound } = resolveInVault(vaultPath, requested);
  if (path === "") throw notWritable("Pick a file to decrypt.");
  const parts = path.split("/");
  const oldName = parts.pop() ?? "";
  const name = oldName.slice(0, -encryptActionEnd.length);
  if (!oldName.toLowerCase().endsWith(encryptActionEnd) || name === "")
    throw notWritable("Only a file with the .eva-secret end decrypts here. Change the patterns in Settings.");
  const nameProblem = problemOfName(name);
  if (nameProblem !== null) throw notWritable(nameProblem);
  const folder = resolveInVault(vaultPath, parts.join("/")).resolved;
  const folderParts = relative(root, folder)
    .split(sep)
    .filter((part) => part !== "");
  const source = join(folder, oldName);
  if (!existsAt(source)) throw notFound;
  if (!isPlainFileEntry(source) || !isEncryptedOnDisk(source))
    throw notWritable("This file is not encrypted, so Eva has nothing to decrypt.");
  const from = [...folderParts, oldName].join("/");
  const to = [...folderParts, name].join("/");
  // A clone has its own remote, and agents and git read the never-encrypted names as their own files.
  if (isCloneFolderFile(from) || isNeverEncrypted(to))
    throw notWritable("Eva keeps this file encrypted here. Move it first.");
  if (isPlainSecretName(to))
    throw notWritable(
      `Eva keeps a plain ${name} with a token out of each save, so the remote could lose it. Rename it first.`,
    );
  if (existsAt(join(folder, name))) throw notWritable(`${name} is in this folder already.`);
  return { from, to };
}
