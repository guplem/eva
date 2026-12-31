import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { api, ApiError, type BrowsedPath } from "../api/api.ts";
import { goTo } from "../ui/back-layers.ts";
import { copyText } from "../ui/CopyButton.tsx";
import { FileBar } from "./FileBar.tsx";
import { DownloadWait, useDownload, type FetchFile } from "./DownloadButton.tsx";
import { viewOf } from "../text/code-view.ts";
import { fileAddressOf } from "../text/file-paths.ts";
import { Icon } from "../ui/icons.tsx";
import type { MenuItem } from "../ui/Menu.tsx";
import { RawEditor } from "../text/RawEditor.tsx";
import { isThingFile } from "../things/thing-form.ts";
import { forgetNextMode, nextModeOf, openNextIn, type FileMode } from "../things/thing-mode.ts";
import type { AskFirst } from "../things/ThingView.tsx";
import { Segmented } from "../ui/Segmented.tsx";
import { parseTable } from "./table-view.ts";
import { parseTree } from "./tree-view.ts";
import { SaveButton } from "../ui/SaveButton.tsx";
import { onUnlockForgotten } from "../vault/vault-unlock.ts";
import { UnlockVaultForm } from "../vault/VaultPasswordForms.tsx";
import { draftOf, keepDraft, sameText, type Draft } from "./file-drafts.ts";
import { openFileItems, type OpenFileItems } from "./file-actions.ts";
import { BacklinksButton } from "./BacklinksButton.tsx";
import { fileViews, FileText, thingViews } from "./FileText.tsx";

export type ShownFile = Extract<BrowsedPath, { kind: "file" }>;

interface FilePreviewProps {
  readonly file: ShownFile;
  readonly large: boolean;
  readonly onLarge: (large: boolean) => void;
  readonly wrap: boolean;
  readonly onWrap: (wrap: boolean) => void;
  readonly onSaved: (saved: BrowsedPath) => void;
  /** Where the text comes from and goes to, for a file that is not a plain vault file. */
  readonly source?: FileSource;
  /** True when the person picked the smart file names, for the list of notes that link here. */
  readonly smart: boolean;
  /** Builds the whole menu of the file from its own items. Without it, the menu holds only those. */
  readonly menu?: (open: OpenFileItems) => MenuItem[];
  /** True for a file that the person just made, so it opens in the editor. */
  readonly startEditing?: boolean;
}

/** The routes of a file that the vault keeps encrypted (#707). Each one needs this tab's unlock. */
export interface FileSource {
  readonly load: () => Promise<BrowsedPath>;
  readonly save: (version: string, text: string) => Promise<BrowsedPath>;
  readonly download: FetchFile;
  /** More items of the file's menu, such as Lock. */
  readonly items?: readonly MenuItem[];
}

const plainSource = (path: string): FileSource => ({
  load: () => api.files(path),
  save: (version, text) => api.saveFile(path, version, text),
  download: (onShare) => api.downloadFile(path, onShare),
});

export function FilePreview({
  file,
  large,
  onLarge,
  wrap,
  onWrap,
  onSaved,
  source,
  smart,
  menu,
  startEditing = false,
}: FilePreviewProps): ReactElement {
  const files = source ?? plainSource(file.path);
  /** The view that the person chose, of a file that has more than its text (#1393). */
  const [mode, setModeState] = useState<FileMode>(() => nextModeOf(file.path));
  // A save that moves the Thing reads the mode after the leave question, before React draws it.
  const newestMode = useRef(mode);
  const setMode = (next: FileMode): void => {
    newestMode.current = next;
    setModeState(next);
  };
  useEffect(() => forgetNextMode(file.path), [file.path]);
  /** The edit, or null outside the editor. */
  const [draft, setDraftState] = useState<Draft | null>(
    () => draftOf(file.path) ?? (startEditing && file.editable ? { text: file.text, version: file.version } : null),
  );
  const [problem, setProblem] = useState<{ readonly text: string; readonly changed: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  /** The editor closes at a save, so its button cannot show the check: the bar says it. */
  const [saved, setSaved] = useState(false);
  /** True when the core forgot the unlock of an encrypted file that this preview shows (#707). */
  const [locked, setLocked] = useState(false);
  /** The text that the person sees, for a save that ends after they typed more. */
  const newestDraft = useRef(draft);
  const setDraft = (next: Draft | null, onDisk = file.text): void => {
    newestDraft.current = next;
    keepDraft(file.path, next === null ? null : { ...next, encrypted: source !== undefined }, onDisk);
    setDraftState(next);
  };
  const view = viewOf(file.path);

  const unsaved = draft !== null && !sameText(draft.text, file.text);

  const download = useDownload(file.path, files.download);
  const viewItems: MenuItem[] = [];
  // A CSV file that is no table, such as one with a quote that never closes, has only its plain text.
  const table = useMemo(() => (view === "table" ? parseTable(file.text, file.path) : null), [view, file]);
  // A JSON or XML file with an error has only its code (#1381).
  const tree = useMemo(() => (view === "tree" ? parseTree(file.text, file.path) : null), [view, file]);
  // The frame reads the file from the vault, with no unlock, so an encrypted page has only its code.
  const page = view === "page" && source === undefined;
  // The Thing view reads the file through the Things routes, with no unlock, so an encrypted Thing has only its text.
  const thing = isThingFile(file.path) && source === undefined;
  // Another mode and Edit leave the form of the Thing, so they ask first about its unsaved changes.
  const [thingAsk, setThingAskState] = useState<AskFirst | null>(null);
  const setThingAsk = useCallback((ask: AskFirst | null) => setThingAskState(() => ask), []);
  const askThing = (move: () => void): void => (thingAsk === null ? move() : thingAsk(move));
  // The editor shows only the source, so it offers no other view.
  const hasViews =
    draft === null && (view === "markdown" || view === "image" || table !== null || tree !== null || page || thing);
  // A text area wraps by itself, so the editor needs no wrap item.
  if (draft === null) {
    viewItems.push({
      label: wrap ? "Do not wrap long lines" : "Wrap long lines",
      icon: "wrap",
      onChoose: () => onWrap(!wrap),
    });
  }
  const open: OpenFileItems = { view: viewItems, download: () => void download.start(), security: files.items ?? [] };
  const items = menu === undefined ? openFileItems(open) : menu(open);

  const save = async (): Promise<boolean> => {
    if (draft === null) return false;
    setBusy(true);
    setProblem(null);
    // A lock during the save drops the decrypted text, and it must not come back.
    const unlock = { forgotten: false };
    const stopListening = onUnlockForgotten(() => {
      unlock.forgotten = true;
    });
    try {
      const answer = await files.save(draft.version, draft.text);
      onSaved(answer);
      const newest = newestDraft.current;
      const dropped = source !== undefined && unlock.forgotten;
      if (newest !== null && !dropped && answer.kind === "file" && !sameText(newest.text, draft.text)) {
        // The person typed during the save: the editor stays open with the new text.
        setDraft({ text: newest.text, version: answer.version }, answer.text);
        return true;
      }
      setDraft(null);
      setSaved(true);
      return true;
    } catch (caught) {
      const changed = caught instanceof ApiError && caught.code === "file_changed";
      if (forgotUnlock(caught)) return false;
      setProblem({ text: caught instanceof Error ? caught.message : String(caught), changed });
      return false;
    } finally {
      stopListening();
      setBusy(false);
    }
  };

  /**
   * The core forgot this device's unlock, such as after 8 hours, while the person edits an encrypted
   * file. The edit stays, and the password form shows beside it.
   */
  const forgotUnlock = (caught: unknown): boolean => {
    if (source === undefined || !(caught instanceof ApiError) || caught.code !== "vault_locked") return false;
    setLocked(true);
    return true;
  };

  /** The text after a change from the Thing view, which holds no draft. */
  const loadAgainQuietly = async (): Promise<void> => {
    try {
      onSaved(await files.load());
    } catch (caught) {
      setProblem({ text: caught instanceof Error ? caught.message : String(caught), changed: false });
    }
  };

  const loadAgain = async (): Promise<void> => {
    setProblem(null);
    try {
      const answer = await files.load();
      onSaved(answer);
      if (answer.kind === "file") setDraft({ text: answer.text, version: answer.version }, answer.text);
    } catch (caught) {
      if (forgotUnlock(caught)) return;
      setProblem({ text: caught instanceof Error ? caught.message : String(caught), changed: true });
    }
  };

  return (
    <section className="files-pane files-preview files-file" aria-label="File text">
      <FileBar
        size={file.size}
        views={thing ? thingViews.length : fileViews.length}
        large={large}
        onLarge={onLarge}
        items={items}
        // The text area of the editor copies by itself.
        copy={draft === null ? () => copyText(file.text) : null}
        lead={
          hasViews
            ? (compact) => (
                <Segmented
                  label="File view"
                  value={mode}
                  choices={thing ? thingViews : fileViews}
                  onChange={(chosen) => askThing(() => setMode(chosen))}
                  compact={compact}
                />
              )
            : undefined
        }
      >
        {/* It stays while the person edits, so a Cancel or a Save does not walk the vault again. */}
        <BacklinksButton path={file.path} smart={smart} />
        {draft === null ? (
          <>
            {saved && (
              <span role="status" className="files-size">
                <Icon name="check" /> Saved
              </span>
            )}
            {file.editable ? (
              <button
                onClick={() =>
                  askThing(() => {
                    setSaved(false);
                    setDraft({ text: file.text, version: file.version });
                  })
                }
              >
                <Icon name="pen" />
                <span className="files-action-word">Edit</span>
              </button>
            ) : (
              <span className="files-size">
                <Icon name="lock" /> Read only: Eva hid a secret in it
              </span>
            )}
          </>
        ) : (
          <>
            <button
              className="ghost"
              onClick={() => {
                // The error and the password form are about the save of this draft.
                setProblem(null);
                setLocked(false);
                setDraft(null);
              }}
            >
              Cancel
            </button>
            <SaveButton className="primary" onSave={save} disabled={!unsaved || busy}>
              Save
            </SaveButton>
          </>
        )}
      </FileBar>
      <div className="files-wait">
        <DownloadWait download={download} folder={false} />
      </div>
      {locked && (
        <div className="files-problem">
          <div role="status" className="callout warning">
            This tab is locked again. Type the vault password, then save again. Your text stays.
          </div>
          <UnlockVaultForm hasKey={true} onUnlocked={() => setLocked(false)} />
        </div>
      )}
      {problem !== null && (
        <div role="alert" className="callout danger callout-action files-problem">
          <span>{problem.text}</span>
          {problem.changed && <button onClick={() => void loadAgain()}>Load again</button>}
        </div>
      )}
      {draft !== null ? (
        // The editor shows the source with the colours of the raw view (#1393).
        <RawEditor
          path={file.path}
          typeface="mono"
          className="files-editor"
          wrapperClassName="files-editor-frame"
          aria-label={`Text of ${file.path}`}
          value={draft.text}
          spellCheck={false}
          autoFocus
          onChange={(event) => setDraft({ ...draft, text: event.target.value })}
        />
      ) : (
        <FileText
          path={file.path}
          text={file.text}
          version={file.version}
          table={table}
          tree={tree}
          page={page}
          thing={thing}
          mode={mode}
          wrap={wrap}
          onThingChanged={(changed) => {
            // After the next render, so the view of the saved Thing holds no unsaved form that would ask first. A save
            // from the leave question moves the person elsewhere: the new path then waits for no one.
            const before = fileAddressOf(file.path);
            if (changed !== file.path)
              setTimeout(() => {
                if (window.location.hash !== before) return;
                // The file opens again at its new path, in the mode that the person sees now.
                openNextIn(changed, newestMode.current);
                goTo(fileAddressOf(changed));
              }, 0);
            else void loadAgainQuietly();
          }}
          onThingGuard={setThingAsk}
        />
      )}
    </section>
  );
}
