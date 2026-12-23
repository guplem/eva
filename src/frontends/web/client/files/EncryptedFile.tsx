import { useCallback, useEffect, useState, type ReactElement } from "react";
import { api, ApiError } from "../api/api.ts";
import { DownloadButton, type FetchFile } from "./DownloadButton.tsx";
import { useShowError } from "../ui/show-error.ts";
import { sizeWords } from "../text/file-paths.ts";
import { decryptedNameOf } from "./file-kinds.ts";
import { Icon } from "../ui/icons.tsx";
import { ButtonSpinner, ListSkeleton, ProgressBar } from "../ui/Loading.tsx";
import { MoreMenu, type MenuItem } from "../ui/Menu.tsx";
import { Toast } from "../ui/Toast.tsx";
import { UnlockVaultForm } from "../vault/VaultPasswordForms.tsx";
import { draftOf, hasEncryptedDraft } from "./file-drafts.ts";
import type { OpenFileItems } from "./file-actions.ts";
import { type ShownFile, type FileSource, FilePreview } from "./FilePreview.tsx";

type Opened =
  | { readonly state: "loading" }
  | { readonly state: "locked"; readonly hasKey: boolean }
  | { readonly state: "failed"; readonly reason: string }
  | { readonly state: "text"; readonly file: ShownFile }
  | { readonly state: "binary" };

/**
 * A file that the vault keeps encrypted (#707). This tab opens it after an unlock with the vault
 * password. The text stays in this page only: no list, cache or event holds it.
 */
export function EncryptedFile({
  path,
  size,
  large,
  onLarge,
  wrap,
  onWrap,
  smart,
  onDecrypt,
  menu,
  startEditing,
}: {
  readonly path: string;
  readonly size: number;
  readonly large: boolean;
  readonly onLarge: (large: boolean) => void;
  readonly wrap: boolean;
  readonly onWrap: (wrap: boolean) => void;
  readonly smart: boolean;
  readonly onDecrypt: () => Promise<void>;
  /** Builds the one menu of the file, as on its row, from the items of the open file (#1117). */
  readonly menu: (open: OpenFileItems) => MenuItem[];
  /** True for a file that the person just made, so it opens in the editor after the unlock (#1481). */
  readonly startEditing: boolean;
}): ReactElement {
  const showError = useShowError();
  const [opened, setOpened] = useState<Opened>({ state: "loading" });
  const [decrypting, setDecrypting] = useState(false);
  const fileName = path.split("/").pop() ?? "file";
  const name = decryptedNameOf(fileName);
  // Only the end that the Encrypt action adds: another pattern's file keeps its rules in Settings.
  const decryptable = name !== fileName;

  const decrypt = async (): Promise<void> => {
    // The menu item stays live while a decrypt runs: a second one would only fail.
    if (decrypting) return;
    const unsaved = draftOf(path) === undefined ? "" : " Your unsaved changes are lost.";
    const question = `Decrypt ${fileName}? It becomes ${name}, a plain file, and its plain text goes to the vault remote at the next save.${unsaved}`;
    if (!window.confirm(question)) return;
    setDecrypting(true);
    try {
      await onDecrypt();
    } catch (caught) {
      showError(caught);
      setDecrypting(false);
      // The core forgot this device's key, such as after 8 hours: the unlock form shows again.
      if (caught instanceof ApiError && caught.code === "vault_locked") showLocked();
    }
  };

  const textFile = useCallback(
    (text: string, version: string): ShownFile => ({
      kind: "file",
      path,
      size: new Blob([text]).size,
      text,
      version,
      editable: true,
    }),
    [path],
  );

  const showLocked = (): void => {
    // The core forgot this device's key, such as after 8 hours. A draft stays: only a deliberate lock drops it.
    setOpened({ state: "locked", hasKey: true });
  };

  const open = useCallback(async (): Promise<void> => {
    try {
      const status = await api.vaultSecrets();
      if (!status.unlocked) {
        setOpened({ state: "locked", hasKey: status.hasKey });
        return;
      }
      const file = await api.openEncryptedFile(path);
      setOpened(
        file.kind === "text" ? { state: "text", file: textFile(file.text, file.version) } : { state: "binary" },
      );
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "vault_locked") showLocked();
      else setOpened({ state: "failed", reason: caught instanceof Error ? caught.message : String(caught) });
    }
  }, [path, textFile]);

  useEffect(() => {
    void open();
  }, [open]);

  const lock = async (): Promise<void> => {
    if (hasEncryptedDraft() && !window.confirm("Lock this tab? Your unsaved changes to encrypted files are lost."))
      return;
    setOpened({ state: "loading" });
    try {
      const status = await api.lockVault();
      setOpened({ state: "locked", hasKey: status.hasKey });
    } catch (caught) {
      setOpened({ state: "failed", reason: caught instanceof Error ? caught.message : String(caught) });
    }
  };

  const download: FetchFile = async () => {
    const file = await api.openEncryptedFile(path);
    return file.kind === "text"
      ? { name, blob: new Blob([file.text], { type: "text/plain" }) }
      : { name, blob: file.blob };
  };

  /** The bar of a file that does not show as text yet: its size and its menu, where the text shows it. */
  const bar = (open: OpenFileItems = {}): ReactElement => (
    <div className="files-file-bar">
      <span className="files-size">{sizeWords(size)}</span>
      <div className="files-file-actions">
        <MoreMenu items={menu(open)} label="File actions" />
      </div>
    </div>
  );

  if (opened.state === "loading")
    return (
      <div className="files-pane files-preview">
        {bar()}
        <ListSkeleton label="Opening the encrypted file…" rows={3} shape="files" />
      </div>
    );
  if (opened.state === "failed")
    return (
      <div className="files-pane files-preview">
        {bar()}
        <div role="alert" className="callout danger callout-action">
          <span>{opened.reason}</span>
          <button onClick={() => void open()}>Try again</button>
        </div>
      </div>
    );
  if (opened.state === "locked")
    return (
      <div className="files-pane files-preview">
        {bar()}
        <div role="status" className="callout">
          <Icon name="lock" /> This file is encrypted. <span className="files-size">({sizeWords(size)})</span>
        </div>
        <UnlockVaultForm hasKey={opened.hasKey} onUnlocked={() => void open()} />
      </div>
    );
  if (opened.state === "binary")
    return (
      <div className="files-pane files-preview">
        {/* Download, Decrypt and Lock show as buttons here, so the menu holds the actions of the entry. */}
        {bar()}
        <div role="status" className="callout">
          <Icon name="lock" /> This encrypted file is not text, so it opens as a download.{" "}
          <span className="files-size">({sizeWords(size)})</span>
        </div>
        <DownloadButton path={path} folder={false} label={name} fetchFile={download} />
        {decryptable && (
          <button className="ghost" aria-busy={decrypting} disabled={decrypting} onClick={() => void decrypt()}>
            {decrypting ? <ButtonSpinner /> : <Icon name="lock" />}
            Decrypt
          </button>
        )}
        {decrypting && <ProgressBar label="Decrypting and saving the file…" />}
        <button className="ghost" onClick={() => void lock()}>
          <Icon name="lock" />
          Lock
        </button>
      </div>
    );
  const source: FileSource = {
    load: async () => {
      const file = await api.openEncryptedFile(path);
      if (file.kind !== "text") throw new Error("This file is no longer text.");
      return textFile(file.text, file.version);
    },
    save: async (version, text) => {
      await api.saveEncryptedFile(path, version, text);
      return source.load();
    },
    download,
    items: [
      ...(decryptable ? [{ label: "Decrypt", icon: "lock" as const, onChoose: () => void decrypt() }] : []),
      { label: "Lock encrypted files", icon: "lock", onChoose: () => void lock() },
    ],
  };
  return (
    <>
      <FilePreview
        file={opened.file}
        large={large}
        onLarge={onLarge}
        wrap={wrap}
        onWrap={onWrap}
        onSaved={(saved) => {
          if (saved.kind === "file") setOpened({ state: "text", file: saved });
        }}
        source={source}
        smart={smart}
        menu={menu}
        // Once the file has text, a lock and an unlock show that text, as for any other file.
        startEditing={startEditing && opened.file.text === ""}
      />
      {/* The menu that started it is gone, so the wait shows at the bottom of the screen. */}
      {decrypting && (
        <Toast message="Decrypting and saving the file…" role={null}>
          <ProgressBar label="Decrypting and saving the file…" />
        </Toast>
      )}
    </>
  );
}
