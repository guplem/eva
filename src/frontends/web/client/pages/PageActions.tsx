/**
 * Save and Pin of a page of a chat (#1130). Save keeps the page after the 7 days of the scratch
 * folder, in the folder that the person picks in `PageSaveDialog` (#1379). Pin also saves it, and
 * shows it beside the chat. A saved page shows its state in words and a check, and its menu shows
 * it in Files or removes it. The words say "files", and a toast after Save names the folder, so the
 * person knows where to find the page (#1235). The toast also offers to tell Eva the new place.
 * Copy link gives a link that opens the page alone in a browser tab (#1394).
 */
import { useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { api, type PageFrame } from "../api/api.ts";
import { useEscape } from "../ui/back-layer-hook.ts";
import { goTo } from "../ui/back-layers.ts";
import { Dialog, dialogBackdropClass } from "../ui/Dialog.tsx";
import { copyText, useCopyToast } from "../ui/CopyButton.tsx";
import { exitFade } from "../ui/exit-fade.ts";
import { useShowError } from "../alerts/error-toast.tsx";
import { fileAddressOf } from "../text/file-paths.ts";
import { Icon } from "../ui/icons.tsx";
import { ButtonSpinner, ProgressBar } from "../ui/Loading.tsx";
import { MenuButton } from "../ui/Menu.tsx";
import { fillSuggestion } from "../new-chat/new-chat-text.ts";
import { isPinned, useChatPages } from "./page-context.ts";
import { keptWords, pageLinkOf, pageName, savedNotice, tellEvaText, temporaryLinkWarning } from "./page-frames.ts";
import { PageSaveDialog } from "./PageSaveDialog.tsx";
import { Toast } from "../ui/Toast.tsx";

export type ReadyPage = Extract<PageFrame, { readonly state: "ready" }>;

/** The state of a page in words, and Save or the menu of a saved page. */
export function PageKeep({ marker, page }: { readonly marker: string; readonly page: ReadyPage }): ReactElement {
  const { onChanged, chat } = useChatPages();
  const [choosing, setChoosing] = useState(false);
  const [removing, setRemoving] = useState(false);
  // The saved path, while the toast after Save shows.
  const [savedTo, setSavedTo] = useState<string | null>(null);
  const name = pageName(marker);
  const words = keptWords(page.kept);
  // The toast lives beside the button, so it stays when the button turns into "Saved to files".
  const toast = savedTo === null ? null : <SavedToast savedTo={savedTo} onClose={() => setSavedTo(null)} />;
  if (words === null) {
    return (
      <>
        <button
          type="button"
          className="ghost page-action"
          aria-label={`Save to files: ${name}`}
          data-tooltip="Keep this page in a folder of your files. Eva deletes a page that nobody saved after 7 days."
          aria-haspopup="dialog"
          onClick={() => setChoosing(true)}
        >
          <Icon name="bookmark" />
          <span>Save to files</span>
        </button>
        {choosing && (
          <PageSaveDialog
            marker={marker}
            chat={chat}
            onClose={() => setChoosing(false)}
            onSaved={(path) => {
              setChoosing(false);
              setSavedTo(path);
              onChanged();
            }}
          />
        )}
        {toast}
      </>
    );
  }
  // A page in a notes folder is a note of the person: the Files page shows it, and removes it.
  if (page.kept === "note")
    return (
      <>
        <a
          className="page-action page-kept"
          href={fileAddressOf(page.path)}
          aria-label={`In your notes: ${name}`}
          data-tooltip={page.path}
        >
          <Icon name="check" />
          <span>{words}</span>
        </a>
        {toast}
      </>
    );
  return (
    <>
      <MenuButton
        className="ghost page-action page-kept"
        // The name starts with the words on the button, so a voice command that says them finds it.
        name={`Saved to files: ${name}`}
        label={`Actions of the saved page ${name}`}
        items={[
          { label: "Show in Files", icon: "folder", onChoose: () => goTo(fileAddressOf(page.path)) },
          { label: "Remove the saved page", icon: "trash", danger: true, onChoose: () => setRemoving(true) },
        ]}
      >
        <Icon name="check" />
        <span>{words}</span>
      </MenuButton>
      {toast}
      {removing && (
        <RemoveQuestion
          name={name}
          marker={marker}
          onKeep={() => setRemoving(false)}
          onRemoved={() => {
            setRemoving(false);
            onChanged();
          }}
        />
      )}
    </>
  );
}

/**
 * The toast after Save: it names the folder, opens it in Files, and offers to tell Eva the new
 * place. After Save first of Copy link (#1394), it also says that the link is copied. When the
 * browser refuses that copy, because the tap was before the save, it offers a Copy link button.
 */
function SavedToast({
  savedTo,
  linkCopied = false,
  copyLink = null,
  onClose,
}: {
  readonly savedTo: string;
  readonly linkCopied?: boolean;
  /** The Copy link button of the toast, or null for none. */
  readonly copyLink?: (() => void) | null;
  readonly onClose: () => void;
}): ReactElement {
  const { box } = useChatPages();
  const notice = savedNotice(savedTo);
  return (
    <Toast
      message={linkCopied ? `${notice} Link copied.` : notice}
      onClose={onClose}
      actions={
        <>
          {copyLink !== null && (
            <button type="button" onClick={copyLink}>
              Copy link
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onClose();
              goTo(fileAddressOf(savedTo));
            }}
          >
            Show in Files
          </button>
          {box !== null && (
            <button
              type="button"
              data-tooltip="Puts a message in the box that tells Eva where the page is now. You send it."
              onClick={(event) => {
                // The text goes after the typed text, and Eva sends nothing.
                fillSuggestion(box, tellEvaText(savedTo), null, event.currentTarget);
                onClose();
              }}
            >
              Tell Eva
            </button>
          )}
        </>
      }
    />
  );
}

/**
 * Copy link (#1394): the link opens the page alone in a browser tab, so the person can bookmark
 * it. A temporary page asks first, because its link stops working when Eva deletes the page or
 * when Save moves it. "Save first" opens the chooser of Save, then copies the link of the saved file.
 */
export function PageLink({ marker, page }: { readonly marker: string; readonly page: ReadyPage }): ReactElement {
  const { onChanged, chat } = useChatPages();
  const { copy, toast, hide } = useCopyToast("Link copied.");
  const [asking, setAsking] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [saved, setSaved] = useState<{ readonly path: string; readonly copied: boolean } | null>(null);
  const name = pageName(marker);
  const linkOf = (path: string): string => pageLinkOf(path, window.location.href);
  return (
    <>
      <button
        type="button"
        className="ghost page-action"
        aria-label={`Copy link: ${name}`}
        data-tooltip="Copy a link that opens this page alone in a browser tab."
        aria-haspopup={page.kept === "temporary" ? "dialog" : undefined}
        onClick={() => {
          if (page.kept === "temporary") setAsking(true);
          else copy(linkOf(page.path));
        }}
      >
        <Icon name="link" />
        <span>Copy link</span>
      </button>
      {asking && (
        <Dialog label={`Copy the link of ${name}?`} closeLabel="Cancel" onClose={() => setAsking(false)}>
          <h2>Copy the link of {name}?</h2>
          <p className="muted">{temporaryLinkWarning}</p>
          <div className="button-row">
            <button
              type="button"
              className="primary"
              onClick={() => {
                setAsking(false);
                setChoosing(true);
              }}
            >
              <Icon name="bookmark" />
              Save first
            </button>
            <button type="button" className="ghost" onClick={() => copy(linkOf(page.path), () => setAsking(false))}>
              <Icon name="link" />
              Copy temporary link
            </button>
          </div>
        </Dialog>
      )}
      {choosing && (
        <PageSaveDialog
          marker={marker}
          chat={chat}
          onClose={() => setChoosing(false)}
          onSaved={(path) => {
            setChoosing(false);
            onChanged();
            // One toast at a time: the one after the save says that the link is copied.
            hide();
            // The save took time, so a browser can refuse the copy: the toast then offers a tap for it.
            copyText(linkOf(path)).then(
              () => setSaved({ path, copied: true }),
              () => setSaved({ path, copied: false }),
            );
          }}
        />
      )}
      {saved !== null && (
        <SavedToast
          savedTo={saved.path}
          linkCopied={saved.copied}
          copyLink={saved.copied ? null : () => copy(linkOf(saved.path), () => setSaved(null))}
          onClose={() => setSaved(null)}
        />
      )}
      {toast}
    </>
  );
}

/** Pin, or Unpin for the page that the chat pins. Nothing in a chat that pins nothing. */
export function PagePin({
  marker,
  page,
  words = true,
}: {
  readonly marker: string;
  readonly page: ReadyPage;
  /** False shows only the icon, as in the corner of full screen. */
  readonly words?: boolean;
}): ReactElement | null {
  const { pinned, onPin, onChanged } = useChatPages();
  const showError = useShowError();
  const [busy, setBusy] = useState(false);
  if (onPin === null) return null;
  // A pin names the page, not one version of it: a newer scratch copy of the same name is still the pinned page.
  const on = isPinned(pinned, page.saved ?? page.path);
  const name = pageName(marker);
  const press = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await onPin(on ? null : marker);
      onChanged();
    } catch (caught) {
      showError(caught);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      className={`${words ? "ghost page-action" : "icon-button widget-full-button"}${on ? " is-on" : ""}`}
      // A toggle keeps one name, and `aria-pressed` gives its state, so a screen reader never reads "Unpin, pressed".
      aria-label={`Pin ${name} beside the chat`}
      aria-pressed={on}
      data-tooltip={on ? "Unpin this page. It stays saved." : "Pin this page beside the chat. Pin also saves it."}
      aria-busy={busy}
      onClick={() => void press()}
    >
      {busy ? <ButtonSpinner /> : <Icon name="pin" />}
      {words && <span>{on ? "Pinned" : "Pin"}</span>}
    </button>
  );
}

/**
 * Remove for a saved page that Eva does not show any more, such as one that grew past 2 MB or took a
 * secret. The person can always remove a saved page from the chat.
 */
export function RemoveSavedButton({ marker }: { readonly marker: string }): ReactElement {
  const { onChanged } = useChatPages();
  const [removing, setRemoving] = useState(false);
  const name = pageName(marker);
  return (
    <>
      <button type="button" className="ghost page-action" onClick={() => setRemoving(true)}>
        <Icon name="trash" />
        <span>Remove the saved page</span>
      </button>
      {removing && (
        <RemoveQuestion
          name={name}
          marker={marker}
          onKeep={() => setRemoving(false)}
          onRemoved={() => {
            setRemoving(false);
            onChanged();
          }}
        />
      )}
    </>
  );
}

/** Asks before a saved page goes. The vault history keeps it, but the chat then shows the "gone" note. */
function RemoveQuestion({
  name,
  marker,
  onKeep,
  onRemoved,
}: {
  readonly name: string;
  readonly marker: string;
  readonly onKeep: () => void;
  readonly onRemoved: () => void;
}): ReactElement {
  const [removing, setRemoving] = useState(false);
  const showError = useShowError();
  useEscape(onKeep, removing);
  const remove = async (): Promise<void> => {
    if (removing) return;
    setRemoving(true);
    try {
      await api.removePage(marker);
      onRemoved();
    } catch (caught) {
      showError(caught);
      setRemoving(false);
    }
  };
  // The body, so no bubble or full-screen layer clips the question or covers it.
  return createPortal(
    <div
      ref={exitFade}
      className={dialogBackdropClass("sheet-backdrop page-remove-backdrop")}
      onClick={(event) => event.target === event.currentTarget && !removing && onKeep()}
    >
      <div className="sheet-box" role="dialog" aria-modal="true" aria-label={`Remove ${name}?`}>
        <h2>Remove {name}?</h2>
        <p>Eva deletes the saved page, and each chat that shows it says that it is gone. A pin of it goes too.</p>
        <div className="sheet-actions">
          {/* Not disabled: a disabled button drops the focus, and a failed removal must leave it here. */}
          <button className="danger" aria-disabled={removing} onClick={() => void remove()}>
            Remove
          </button>
          <span className="spacer" />
          <button autoFocus onClick={onKeep}>
            Keep
          </button>
        </div>
        {removing && <ProgressBar label="Eva removes the page." />}
      </div>
    </div>,
    document.body,
  );
}
