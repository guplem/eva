/**
 * What the person does with the vault's encryption (#707): set the password, unlock and lock a
 * device, read and save an encrypted file, change the patterns, confirm a removal, change the
 * password, which makes a new key (#775), and accept a key that changed on another machine. Each
 * change of the vault runs between two steps of the vault sync, so it never races a commit.
 */
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import { writeFileAtomic } from "../../shared/files.ts";
import { isInside } from "../../shared/path-area.ts";
import { bytesContainSecretPattern } from "../../shared/redaction.ts";
import {
  decryptFiles,
  encryptAgain,
  filesFreedBy,
  readEncryptedFile,
  moveToCurrentKey,
  saveEncryptedFile,
  type OpenedFile,
} from "./encrypted-files.ts";
import {
  defaultSecretPatterns,
  fixedSecretPatterns,
  SecretMatcher,
  secretFilesPath,
  type SecretFilesChanges,
} from "./secret-files.ts";
import { activeSecretPatterns, addedBack, signedPayload } from "./secret-policy.ts";
import { readVaultKey, vaultKeyPath, writeSignedState, writeVaultKey } from "./secret-state.ts";
import {
  createVaultKey,
  decryptFile,
  encryptedState,
  encryptFile,
  hasEncryptedShape,
  keyFingerprint,
  nextVaultKey,
  unlockVaultKey,
  type UnlockedVaultKey,
} from "./vault-crypto.ts";
import type { VaultKeys } from "./vault-keys.ts";
import { maxEncryptedBytes, type VaultSecrets } from "./vault-secrets.ts";
import { maxScannedFileBytes } from "./vault-commit-rules.ts";

/** The steps of the vault sync that a change needs. */
export interface VaultSteps {
  /** Runs the work between two sync steps. */
  exclusive<Result>(work: () => Result): Promise<Result>;
  /** Its status tells whether the remote answered. */
  pull(): Promise<{ readonly status: string }>;
  /** True for a path that the vault's `.gitignore` lists, so no save takes it. */
  isIgnored(relativePath: string): Promise<boolean>;
  /** Encrypts each plain secret file now, even with the vault sync off. */
  encryptSecrets(): Promise<void>;
  /** Commits and pushes, when the vault sync is on. */
  save(): Promise<unknown>;
}

export interface VaultEncryptionOptions {
  readonly vaultPath: () => string | null;
  readonly secrets: () => VaultSecrets | null;
  readonly keys: VaultKeys;
  readonly vault: VaultSteps;
  /** The scrypt cost: only a test lowers it. */
  readonly cost?: { readonly logN: number };
}

export interface VaultSecretsStatus {
  readonly hasKey: boolean;
  /** The vault's key is not the one that this machine pinned: Eva encrypts nothing until the person confirms. */
  readonly keyChanged: boolean;
  /** This device can read encrypted files now. */
  readonly unlocked: boolean;
  /** Each default, with whether the person's file keeps it on. */
  readonly defaults: readonly { readonly pattern: string; readonly on: boolean }[];
  /** The person's own patterns. */
  readonly added: readonly string[];
  /** The patterns that always apply, with no switch (#1108). */
  readonly fixed: readonly string[];
  /** The patterns that still apply but that the file no longer asks for: removals that wait. */
  readonly waiting: readonly string[];
  /** The encrypted files that a confirmation of every waiting removal would decrypt. */
  readonly waitingFiles: readonly string[];
}

/** What the person saw before a confirmation: only these patterns stop, and only if these files are the ones. */
export interface ConfirmedRemoval {
  readonly patterns: readonly string[];
  readonly files: readonly string[];
}

export class VaultEncryption {
  private readonly options: VaultEncryptionOptions;
  /** The old name of each file that the Encrypt action renamed: its plain versions sit under it (#1110). */
  private readonly oldNames: Map<string, string>;

  constructor(options: VaultEncryptionOptions) {
    this.options = options;
    this.oldNames = new Map();
  }

  /** The old name of each file that the Encrypt action renamed since the last read. */
  takeOldNames(): Map<string, string> {
    const taken = new Map(this.oldNames);
    this.oldNames.clear();
    return taken;
  }

  status(deviceToken: string | null, secret: string | null): VaultSecretsStatus {
    const secrets = this.options.secrets();
    if (secrets === null)
      return {
        hasKey: false,
        keyChanged: false,
        unlocked: false,
        defaults: [],
        added: [],
        fixed: fixedSecretPatterns,
        waiting: [],
        waitingFiles: [],
      };
    const { key, keyChanged, input } = secrets.inputs();
    const { active, waiting } = activeSecretPatterns(input);
    const off = new Set(input.changes.off);
    return {
      hasKey: key !== null,
      keyChanged,
      unlocked: this.options.keys.isUnlocked(deviceToken, secret),
      defaults: defaultSecretPatterns.map((pattern) => ({ pattern, on: !off.has(pattern) })),
      added: input.changes.added.filter((pattern) => !fixedSecretPatterns.includes(pattern)),
      fixed: fixedSecretPatterns,
      waiting,
      waitingFiles: waiting.length === 0 ? [] : this.freedFiles(active, waiting),
    };
  }

  /** Makes the vault's key. Only after a pull, so two machines never make two keys. */
  async setPassword(deviceToken: string | null, password: string): Promise<void> {
    // The token alone must not choose the password: an agent can read the token.
    this.options.keys.checkDevice(deviceToken);
    const vaultPath = this.vaultPath();
    const file = await createVaultKey(password, this.options.cost);
    // A key made with no word from the remote could meet a key that another computer made meanwhile.
    const pulled = await this.options.vault.pull();
    if (pulled.status === "offline" || pulled.status === "error" || pulled.status === "conflict")
      throw new EvaError(
        "vault_key_invalid",
        "Eva cannot sync the vault now, so she makes no key: two computers could make two. Try again when the sync works.",
      );
    await this.options.vault.exclusive(() => {
      // A broken file, or one from a newer Eva, still holds the only copy of a key: never write over it.
      if (existsSync(join(vaultPath, vaultKeyPath)))
        throw new EvaError(
          "vault_key_invalid",
          readVaultKey(vaultPath) === null
            ? "The vault's key file is broken, or a newer Eva wrote it. Restore .eva/vault-key.json from an older commit, or update Eva."
            : "This vault has a password already. Change it in Settings.",
        );
      // A key that went away is a key that git still holds: a second one would split the files in two.
      if (this.secrets().inputs().machine.fingerprint !== null)
        throw new EvaError(
          "vault_key_invalid",
          "The vault's key file is gone, but this computer used a key before. Restore .eva/vault-key.json from an older commit.",
        );
      writeVaultKey(vaultPath, file);
      this.secrets().pinKey(keyFingerprint(file));
    });
    await this.persist();
  }

  async unlock(deviceToken: string | null, password: string): Promise<string> {
    const secret = await this.options.keys.unlock(deviceToken, password);
    // In the background: the move waits for the sync, which can wait on a slow network.
    void this.moveOldFiles(deviceToken, secret);
    return secret;
  }

  /**
   * Moves each file that another computer left on an older key to the current one (#775). It runs at
   * each unlock, the first moment that this device holds the keys. A fault here never stops the unlock.
   */
  private async moveOldFiles(deviceToken: string | null, secret: string): Promise<void> {
    try {
      const vaultPath = this.vaultPath();
      const moved = await this.options.vault.exclusive(() => {
        if (this.secrets().inputs().keyChanged) return [];
        return moveToCurrentKey(vaultPath, this.options.keys.keyFor(deviceToken, secret), this.currentKey(vaultPath));
      });
      if (moved.length > 0) await this.persist();
    } catch {
      // The files stay on the old key, which the new password still opens: the next unlock tries again.
    }
  }

  lock(deviceToken: string | null): void {
    this.options.keys.lock(deviceToken);
  }

  readFile(deviceToken: string | null, secret: string | null, relativePath: string): OpenedFile {
    return readEncryptedFile(this.vaultPath(), relativePath, this.options.keys.keyFor(deviceToken, secret));
  }

  async saveFile(
    deviceToken: string | null,
    secret: string | null,
    relativePath: string,
    text: string,
    version: string,
  ): Promise<void> {
    const vaultPath = this.vaultPath();
    await this.options.vault.exclusive(() => {
      // The unlocked key is the vault's key now, and the machine trusts it: so the text goes to the person's key.
      this.options.keys.keyFor(deviceToken, secret);
      this.refuseChangedKey();
      const key = this.currentKey(vaultPath);
      saveEncryptedFile(vaultPath, relativePath, text, version, key);
    });
    await this.persist();
  }

  /**
   * Writes the person's patterns. An added pattern encrypts its files at the save that follows. A
   * default turned off, or a pattern taken out, waits for a confirmation from an unlocked device.
   */
  async setPatterns(deviceToken: string | null, secret: string | null, changes: SecretFilesChanges): Promise<void> {
    const vaultPath = this.vaultPath();
    if (changes.added.some((pattern) => pattern.trim().startsWith("!")))
      throw new EvaError(
        "config_invalid",
        "To stop a default pattern, turn off its switch. A line with ! is not a pattern here.",
      );
    const added = changes.added
      .map((pattern) => pattern.trim())
      // A fixed pattern always applies. As a line of its own, an older Eva could offer to remove it (#1108).
      .filter((pattern) => pattern !== "" && !pattern.startsWith("!") && !fixedSecretPatterns.includes(pattern));
    const off = changes.off.filter((pattern) => defaultSecretPatterns.includes(pattern));
    const lines = [
      "# The secret files of this vault: Eva encrypts each one. Settings writes this file.",
      "# A line adds a pattern, in .gitignore syntax. A line with ! turns a default off.",
      ...added,
      ...off.map((pattern) => `!${pattern}`),
    ];
    await this.options.vault.exclusive(() => {
      const secrets = this.secrets();
      const { key, keyChanged, machine, input } = secrets.inputs();
      const next = { ...input, changes: { added, off } };
      // An agent could drop a pattern that only the file holds, so an unlocked device signs the new list.
      // A pattern that a signed removal took out comes back only that way, or the old record drops it again.
      const unlocked = this.unlockedOrNull(deviceToken, secret);
      if (unlocked === null && addedBack(next).length > 0)
        throw new EvaError("vault_locked", "Unlock this tab to add back a pattern that you took out before.");
      writeFileAtomic(join(vaultPath, secretFilesPath), `${lines.join("\n")}\n`);
      if (unlocked === null || key === null || keyChanged) return;
      const sequence = Math.max(machine.sequence, input.signed?.sequence ?? 0) + 1;
      const state = signedPayload(
        next,
        // What applies now under the old record: a confirmed removal stays confirmed, and one that waits still waits.
        activeSecretPatterns(next).active,
        sequence,
        keyFingerprint(key),
      );
      writeSignedState(vaultPath, state, unlocked);
      secrets.acceptSequence(sequence);
    });
    await this.persist();
  }

  /**
   * Signs the removals that the person saw, decrypts the files that they free, and saves. Refuses
   * when the files are not the ones that the person saw. Gives the decrypted paths.
   */
  async confirmRemovals(deviceToken: string | null, secret: string | null, seen: ConfirmedRemoval): Promise<string[]> {
    const vaultPath = this.vaultPath();
    const decrypted = await this.options.vault.exclusive(() => {
      const unlocked = this.options.keys.keyFor(deviceToken, secret);
      this.refuseChangedKey();
      const secrets = this.secrets();
      const { key, machine, input } = secrets.inputs();
      if (key === null) throw new EvaError("vault_key_missing", "This vault has no password yet. Set one in Settings.");
      const { active, waiting } = activeSecretPatterns(input);
      const patterns = seen.patterns.filter((pattern) => waiting.includes(pattern));
      const keep = active.filter((pattern) => !patterns.includes(pattern));
      const files = patterns.length === 0 ? [] : this.freedFiles(keep, patterns);
      if ([...files].sort().join("\n") !== [...seen.files].sort().join("\n"))
        throw new EvaError("file_changed", "The files changed since you looked. Look at the list again.");
      // The files first: a file that does not decrypt leaves the record, and so every file, as it was.
      decryptFiles(vaultPath, files, unlocked);
      const sequence = Math.max(machine.sequence, input.signed?.sequence ?? 0) + 1;
      writeSignedState(vaultPath, signedPayload(input, keep, sequence, keyFingerprint(key)), unlocked);
      secrets.acceptSequence(sequence);
      return files;
    });
    await this.persist();
    return decrypted;
  }

  /**
   * Makes new keys for the new password, signed by the old key, and encrypts every encrypted file again
   * to them (#775). The old key stays in the git history, so a change that kept it would leave every
   * file open to the old password. Each computer that trusts the old key trusts the new one by its
   * signature. Every device locks: the old key opens nothing new.
   */
  async changePassword(deviceToken: string | null, secret: string | null, password: string): Promise<void> {
    const current = this.options.keys.keyFor(deviceToken, secret);
    const vaultPath = this.vaultPath();
    const next = await nextVaultKey(this.currentKey(vaultPath), current, password, this.options.cost);
    const nextUnlocked = await unlockVaultKey(next, password);
    // Another machine may have pushed a file on the old key: it must move to the new key too. With no
    // pull, such a file could stay on the old key, which the old password opens.
    const pulled = await this.options.vault.pull();
    if (pulled.status === "offline" || pulled.status === "error" || pulled.status === "conflict")
      throw new EvaError(
        "vault_key_invalid",
        "Eva cannot sync the vault now, so she changes no password: a file from another computer could stay on the old one. Try again when the sync works.",
      );
    await this.options.vault.exclusive(() => {
      // A pull that brought another key locks this device here, since it unlocked an old one.
      const unlocked = this.options.keys.keyFor(deviceToken, secret);
      this.refuseChangedKey();
      const secrets = this.secrets();
      const { machine, input } = secrets.inputs();
      // The new key file first: a stop halfway leaves files on the old key, which git still holds.
      const { unreadable } = encryptAgain(vaultPath, unlocked, next, () => writeVaultKey(vaultPath, next));
      if (unreadable.length > 0)
        throw new EvaError(
          "vault_file_unreadable",
          `The vault's key does not open ${unreadable.join(", ")}, so Eva made no password change. Restore each file from an older commit, or delete it.`,
        );
      secrets.pinKey(keyFingerprint(next));
      if (input.signed !== null) {
        const sequence = Math.max(machine.sequence, input.signed.sequence) + 1;
        const state = { ...input.signed, sequence, fingerprint: keyFingerprint(next) };
        writeSignedState(vaultPath, state, nextUnlocked);
        secrets.acceptSequence(sequence);
      }
    });
    this.options.keys.lockAll();
    await this.persist();
  }

  /**
   * The Encrypt action of the Files page (#1108): gives a plain file its `.eva-secret` name and
   * encrypts it at once. A file that the round would leave plain, such as with no key, never moves.
   * Under a secret name, such a file stays out of each save, and the remote loses it.
   */
  async encryptByRename(from: string, to: string): Promise<void> {
    const vaultPath = this.vaultPath();
    await this.options.vault.exclusive(() => {
      const secrets = this.secrets();
      const { key, keyChanged, input } = secrets.inputs();
      if (key === null) throw new EvaError("vault_key_missing", "This vault has no password yet. Set one in Settings.");
      if (keyChanged) throw new EvaError("vault_key_invalid", "The vault's key changed. Confirm it in Settings first.");
      const source = join(vaultPath, from);
      const target = join(vaultPath, to);
      let size: number;
      try {
        const info = lstatSync(source);
        if (!info.isFile()) throw notWritable("Eva encrypts one file at a time, not a folder or a link.");
        size = info.size;
      } catch (error) {
        if (error instanceof EvaError) throw error;
        throw new EvaError("file_not_found", `${from} was not found.`);
      }
      if (size > maxEncryptedBytes) throw notWritable("Eva encrypts files up to 25 MB.");
      if (new SecretMatcher(activeSecretPatterns(input).active).matches(from) || isEncrypted(source))
        throw notWritable("This file is secret already.");
      if (existsSync(target)) throw notWritable(`${to.split("/").pop() ?? to} is in this folder already.`);
      renameSync(source, target);
      let reason: string | null;
      try {
        reason = secrets.prepare(to);
      } catch {
        reason = "unreadable";
      }
      if (!isEncrypted(target)) {
        renameSync(target, source);
        throw notWritable(
          reason === null
            ? "Eva keeps this file plain, so she does not encrypt it."
            : `Eva could not encrypt this file (${reason}).`,
        );
      }
      this.oldNames.set(to, from);
    });
    await this.persist();
  }

  /**
   * New secret file of the Files page (#1481): writes an empty file at `path`, encrypted from its
   * first write, so no plain version reaches the disk or the git history. The public key encrypts,
   * so the device needs no unlock here, only to open the file.
   */
  async createEncrypted(path: string): Promise<void> {
    const vaultPath = this.vaultPath();
    await this.options.vault.exclusive(() => {
      const key = this.currentKey(vaultPath);
      this.refuseChangedKey();
      const target = join(vaultPath, path);
      // Checked again here: a link put in place of the folder since the page's check could lead out of the vault.
      if (!isInsideVault(vaultPath, dirname(target))) throw notWritable("Pick a folder of the vault for the new file.");
      if (existsSync(target)) throw notWritable(`${path.split("/").pop() ?? path} is in this folder already.`);
      const encrypted = encryptFile(new Uint8Array(), key, path);
      try {
        writeFileAtomic(target, encrypted);
      } catch (error) {
        // The temporary file has a longer name, so a name near the limit fails here.
        if ((error as NodeJS.ErrnoException).code === "ENAMETOOLONG") throw notWritable("The name is too long.");
        throw notWritable("Eva could not write the file in this folder.");
      }
    });
    await this.persist();
  }

  /**
   * The Decrypt action of the Files page (#1109): writes the plain file under the name without the
   * `.eva-secret` end, and deletes the encrypted file. Only an unlocked device can do it, after the
   * person confirms, so no signed record is needed. The current path decides, as for a read: a file
   * that the person renamed by hand keeps its old path sealed inside.
   */
  async decryptByRename(deviceToken: string | null, secret: string | null, from: string, to: string): Promise<void> {
    const vaultPath = this.vaultPath();
    const name = to.split("/").pop() ?? to;
    // No save takes an ignored file, but it would push the delete of the encrypted one.
    if (await this.options.vault.isIgnored(to))
      throw notWritable(`The vault's .gitignore lists ${name}, so the remote would lose it. Rename it first.`);
    await this.options.vault.exclusive(() => {
      const unlocked = this.options.keys.keyFor(deviceToken, secret);
      this.refuseChangedKey();
      const source = join(vaultPath, from);
      const target = join(vaultPath, to);
      // Checked again here: a link put in its place since the page's check could lead out of the vault.
      if (!isFileItself(source) || !isInsideVault(vaultPath, dirname(target)))
        throw notWritable("Eva decrypts one file at a time, not a folder or a link.");
      if (!isEncrypted(source)) throw notWritable("This file is not encrypted, so Eva has nothing to decrypt.");
      if (existsSync(target)) throw notWritable(`${to.split("/").pop() ?? to} is in this folder already.`);
      const opened = decryptFile(new Uint8Array(readFileSync(source)), unlocked);
      // A rename by hand leaves no file at the old path. A file there means that this one is a copy.
      if (!sealedFor(opened.path, from, to) || (opened.path !== from && existsSync(join(vaultPath, opened.path))))
        throw notWritable(
          "Eva sealed this file under another name. It may be a copy of another secret, so it stays encrypted.",
        );
      // The save leaves out a file that holds a token, but it would push the delete of the encrypted one.
      if (opened.plain.length <= maxScannedFileBytes && bytesContainSecretPattern(opened.plain))
        throw notWritable(
          "This file holds a key or a token. A save leaves such a plain file out, so the remote would lose it. It stays encrypted.",
        );
      const pattern = new SecretMatcher(activeSecretPatterns(this.secrets().inputs().input).active).matchingPattern(to);
      if (pattern !== null)
        throw notWritable(
          `${name} matches the secret pattern ${pattern}, so Eva would encrypt it again. Rename it first.`,
        );
      writeFileAtomic(target, opened.plain);
      try {
        rmSync(source);
      } catch (error) {
        // Two copies, one plain, would go to the remote: the encrypted file stays alone.
        rmSync(target, { force: true });
        throw error;
      }
    });
    await this.persist();
  }

  /** Pins a key that changed on another machine. The device must have unlocked that key here. */
  async acceptKey(deviceToken: string | null, secret: string | null): Promise<void> {
    this.options.keys.keyFor(deviceToken, secret);
    const key = this.currentKey(this.vaultPath());
    await this.options.vault.exclusive(() => {
      this.secrets().pinKey(keyFingerprint(key));
    });
    await this.persist();
  }

  /** The encrypted files that the `removed` patterns cover and that no pattern of `keep` covers. */
  private freedFiles(keep: readonly string[], removed: readonly string[]): string[] {
    const after = keep.filter((pattern) => !removed.includes(pattern));
    return filesFreedBy(this.vaultPath(), new SecretMatcher(removed), new SecretMatcher(after));
  }

  /** The unlocked key of this device, or null for a request that has none. */
  private unlockedOrNull(deviceToken: string | null, secret: string | null): UnlockedVaultKey | null {
    try {
      return this.options.keys.keyFor(deviceToken, secret);
    } catch {
      return null;
    }
  }

  /** A key that changed and that the person did not confirm here may be an agent's: give it nothing. */
  private refuseChangedKey(): void {
    if (this.secrets().inputs().keyChanged)
      throw new EvaError("vault_key_invalid", "The vault's key changed. Confirm it in Settings first.");
  }
  /** Encrypts the files that a change made secret at once, then commits and pushes when sync is on. */
  private async persist(): Promise<void> {
    await this.options.vault.encryptSecrets();
    await this.options.vault.save();
  }

  private currentKey(vaultPath: string): NonNullable<ReturnType<typeof readVaultKey>> {
    const key = readVaultKey(vaultPath);
    if (key === null) throw new EvaError("vault_key_missing", "This vault has no password yet. Set one in Settings.");
    return key;
  }

  private vaultPath(): string {
    const path = this.options.vaultPath();
    if (path === null) throw new EvaError("vault_not_found", "Eva has no vault yet.");
    return path;
  }

  private secrets(): VaultSecrets {
    const secrets = this.options.secrets();
    if (secrets === null) throw new EvaError("vault_not_found", "Eva has no vault yet.");
    return secrets;
  }
}

function notWritable(reason: string): EvaError {
  return new EvaError("file_not_writable", reason);
}

/** True for a file in Eva's exact encrypted shape. */
function isEncrypted(path: string): boolean {
  try {
    const bytes = readFileSync(path);
    return encryptedState(bytes) === "encrypted" && hasEncryptedShape(bytes);
  } catch {
    return false;
  }
}

/**
 * True when the path sealed in a file fits the file that the person decrypts. A file renamed by hand
 * keeps its old path, such as `photo.jpg.secrets` for `photo.jpg.eva-secret`, so a sealed name in the
 * same folder that starts with the plain name fits. An unrelated sealed path may be an agent's copy
 * of another secret under a harmless name (#1109).
 */
function sealedFor(sealed: string, from: string, to: string): boolean {
  if (sealed === from) return true;
  const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
  const plainName = to.slice(to.lastIndexOf("/") + 1).toLowerCase();
  return (
    folderOf(sealed) === folderOf(from) &&
    sealed
      .slice(sealed.lastIndexOf("/") + 1)
      .toLowerCase()
      .startsWith(`${plainName}.`)
  );
}

function isFileItself(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

function isInsideVault(vaultPath: string, folder: string): boolean {
  try {
    return isInside(realpathSync(vaultPath), realpathSync(folder));
  } catch {
    return false;
  }
}
