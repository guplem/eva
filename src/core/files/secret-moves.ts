/**
 * The checks of the actions of the Files page that make a file secret or plain: Encrypt (#1108),
 * Decrypt (#1109) and New secret file (#1481). Each check only reads the disk, and answers vault paths.
 * `VaultEncryption` then writes, inside a sync step.
 */
import { statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { encryptActionEnd, fixedSecretPatterns, isNeverEncrypted, SecretMatcher } from "../vault/secret-files.ts";
import { isCloneFolderFile } from "../vault/vault-commit-rules.ts";
import { existsAt, isPlainFileEntry, notWritable, placeOfNew, problemOfName, resolveInVault } from "./file-browser.ts";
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

/**
 * The path of a new secret file in the folder at `requested` (#1481): `name` with the `.eva-secret`
 * end, which a name that has it does not get twice. It writes nothing: `VaultEncryption` makes the
 * file, encrypted from its first write. It throws as `newEntryPlace`, and for a file that Encrypt refuses.
 */
export function newSecretPlace(vaultPath: string, requested: string, name: string): string {
  // Decrypt gives the file its name without the end, so that name follows the rules of a new file.
  const plainName = name.toLowerCase().endsWith(encryptActionEnd) ? name.slice(0, -encryptActionEnd.length) : name;
  const { resolved, entryPath: plainPath, notFound } = placeOfNew(vaultPath, requested, plainName);
  // The end is in lower case, as the line of `.gitattributes` that marks each secret file.
  const secretName = `${plainName}${encryptActionEnd}`;
  const nameProblem = problemOfName(secretName);
  if (nameProblem !== null) throw notWritable(nameProblem);
  // Agents and git read some names as their own files. A password change skips each scratch folder.
  if (isNeverEncrypted(plainName) || isScratchPath(plainPath))
    throw notWritable("Eva keeps this file plain, so she does not encrypt it.");
  let isFolder: boolean;
  try {
    isFolder = statSync(resolved).isDirectory();
  } catch {
    throw notFound;
  }
  if (!isFolder) throw notWritable("Pick a folder for the new entry.");
  if (existsAt(join(resolved, secretName)))
    throw notWritable(`${secretName} is in this folder already. Pick another name.`);
  return `${plainPath}${encryptActionEnd}`;
}
