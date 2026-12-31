/** One column of the Files page: the entries of a folder, or the open file. */
import { useEffect, useRef, type CSSProperties, type ReactElement, type ReactNode } from "react";
import type { BrowsedPath, FileEntry } from "../api/api.ts";
import { ColumnDivider } from "../ui/ColumnDivider.tsx";
import { DownloadButton } from "./DownloadButton.tsx";
import { childPath, fileAddressOf, sizeWords } from "../text/file-paths.ts";
import { shownMediaOf } from "./file-kinds.ts";
import { FileIcon } from "./FileIcon.tsx";
import { MediaPreview } from "./FileMedia.tsx";
import { Icon } from "../ui/icons.tsx";
import { ListSkeleton } from "../ui/Loading.tsx";
import { useContextMenu, type MenuItem } from "../ui/Menu.tsx";
import type { EntryFacts, OpenFileItems } from "./file-actions.ts";
import { EncryptedFile } from "./EncryptedFile.tsx";
import { shownNameOf, FileName } from "./FileName.tsx";
import { FilePreview } from "./FilePreview.tsx";

export type Answer =
  { readonly state: "shown"; readonly answer: BrowsedPath } | { readonly state: "failed"; readonly reason: string };

/** Builds the one menu of an entry. The open file passes its own items. */
export type MenuOf = (path: string, name: string, kind: EntryFacts["kind"], open?: OpenFileItems) => MenuItem[];

interface ColumnProps {
  readonly path: string;
  readonly name: string;
  readonly answer: Answer | undefined;
  readonly isLast: boolean;
  readonly openChild: string | null;
  readonly smart: boolean;
  readonly large: boolean;
  readonly onLarge: (large: boolean) => void;
  readonly wrap: boolean;
  readonly onWrap: (wrap: boolean) => void;
  readonly onSaved: (saved: BrowsedPath) => void;
  /** Decrypts the open `.eva-secret` file, and opens its new path. */
  readonly onDecrypt: () => Promise<void>;
  readonly onTryAgain: () => void;
  /** The width that the person dragged a folder column to, or null for the usual width. */
  readonly width: number | null;
  readonly onWidth: (width: number | null) => void;
  readonly menuOf: MenuOf;
  /** The menu of a press beside the rows of this folder. */
  readonly backgroundMenu: readonly MenuItem[];
  /** True for a file that the person just made, so it opens in the editor. */
  readonly startEditing: boolean;
}

/** The narrowest folder column, as the `min-width` of `.files-pane` in `styles/files.css`. */
const columnMinWidth = 180;

/** One folder of the path, or the open file. A phone shows only the last column. */
export function Column({
  path,
  name,
  answer,
  isLast,
  openChild,
  smart,
  large,
  onLarge,
  wrap,
  onWrap,
  onSaved,
  onDecrypt,
  onTryAgain,
  width,
  onWidth,
  menuOf,
  backgroundMenu,
  startEditing,
}: ColumnProps): ReactElement | null {
  // A folder that reads again keeps its width, so the row does not jump while it loads.
  const place = `${isLast ? "files-pane" : "files-pane files-parent"}${width === null ? "" : " resized"}`;
  const sized = width === null ? undefined : ({ "--files-width": `${String(width)}px` } as CSSProperties);
  const background = useContextMenu(backgroundMenu, `Actions for ${name}`);
  if (answer === undefined)
    return (
      <div className={place} style={sized}>
        <ListSkeleton label="Loading the folder…" rows={5} shape="files" />
      </div>
    );
  if (answer.state === "failed")
    return (
      <div className={place} style={sized}>
        <div role="alert" className="callout danger callout-action">
          <span>{answer.reason}</span>
          <button onClick={onTryAgain}>Try again</button>
        </div>
      </div>
    );
  const shown = answer.answer;
  if (shown.kind === "folder")
    return (
      // A right click beside the rows makes a new file or folder here. Each row keeps its own menu.
      <div className={place} style={sized} {...background.props}>
        <FolderList
          path={path}
          name={name}
          entries={shown.entries}
          openChild={openChild}
          smart={smart}
          menuOf={menuOf}
        />
        <ColumnDivider label={`Resize the column ${name}`} minWidth={columnMinWidth} onWidth={onWidth} />
        {background.menu}
      </div>
    );
  if (!isLast) return null;
  // A file that Eva may not download, such as a secrets file, never shows either.
  const media = shownMediaOf(path, shown);
  if (media !== null && (shown.kind === "unreadable" || shown.kind === "file"))
    // The size is in the key, so a file that changes on disk shows its new bytes.
    return (
      <MediaPreview
        key={`${path}:${String(shown.size)}`}
        path={path}
        size={shown.size}
        media={media}
        large={large}
        onLarge={onLarge}
        menu={(open) => menuOf(path, name, "file", open)}
      />
    );
  if (shown.kind === "encrypted")
    return (
      <EncryptedFile
        key={path}
        path={path}
        size={shown.size}
        large={large}
        onLarge={onLarge}
        wrap={wrap}
        onWrap={onWrap}
        smart={smart}
        onDecrypt={onDecrypt}
        menu={(open) => menuOf(path, name, "encrypted", open)}
        startEditing={startEditing}
      />
    );
  if (shown.kind === "unreadable")
    return (
      <div className="files-pane files-preview">
        <div role="status" className="callout warning">
          {shown.reason} <span className="files-size">({sizeWords(shown.size)})</span>
        </div>
        {shown.downloadable && <DownloadButton key={path} path={path} folder={false} />}
      </div>
    );
  // Each file starts with its own view. Only a file that the person just made starts in the editor.
  return (
    <FilePreview
      key={path}
      file={shown}
      large={large}
      onLarge={onLarge}
      wrap={wrap}
      onWrap={onWrap}
      onSaved={onSaved}
      smart={smart}
      menu={(open) => menuOf(path, name, "file", open)}
      startEditing={startEditing}
    />
  );
}

function FolderList({
  path,
  name,
  entries,
  openChild,
  smart,
  menuOf,
}: {
  readonly path: string;
  readonly name: string;
  readonly entries: readonly FileEntry[];
  readonly openChild: string | null;
  readonly smart: boolean;
  readonly menuOf: MenuOf;
}): ReactElement {
  const list = useRef<HTMLUListElement>(null);
  // A link from a favorite or another page can open an entry far down a long folder, so its row scrolls into sight.
  useEffect(() => {
    const element = list.current;
    const open = element?.querySelector('[aria-current="true"]');
    if (element === null || open === null || open === undefined) return;
    const box = element.getBoundingClientRect();
    const row = open.getBoundingClientRect();
    if (row.top >= box.top && row.bottom <= box.bottom) return;
    // Only the list scrolls: scrollIntoView would also move the page and the row of columns.
    element.scrollTop += row.top - box.top - (box.height - row.height) / 2;
  }, [openChild, entries]);
  if (entries.length === 0) return <div className="empty">This folder is empty.</div>;
  return (
    <ul className="files-list" ref={list} aria-label={`Contents of ${name}`}>
      {entries.map((entry) => {
        // Only a file row shows a type badge, so only a file can drop its extension.
        const shown = shownNameOf(entry.name, smart, { title: entry.title, badge: entry.kind === "file" });
        // The badge is hidden from a screen reader, so the spoken name keeps the extension.
        const spoken = shownNameOf(entry.name, smart, { title: entry.title }).name;
        const realName = shown.name === entry.name ? undefined : entry.name;
        return (
          <li key={entry.name}>
            {entry.kind === "other" ? (
              <span className="files-entry other" data-tooltip={realName}>
                <Icon name="info" />
                <FileName shown={shown} spoken={spoken} />
                <span className="files-size">Does not open</span>
              </span>
            ) : (
              <EntryLink
                entryPath={childPath(path, entry.name)}
                items={menuOf(
                  childPath(path, entry.name),
                  entry.name,
                  entry.kind === "folder"
                    ? "folder"
                    : entry.name.toLowerCase().endsWith(".eva-secret")
                      ? "encrypted"
                      : "file",
                )}
                label={`Actions for ${entry.name}`}
                current={entry.name === openChild}
                realName={realName}
              >
                {entry.kind === "folder" ? (
                  <Icon name="folder" />
                ) : (
                  <FileIcon name={entry.name} path={childPath(path, entry.name)} />
                )}
                <FileName shown={shown} spoken={spoken} />
                {entry.size !== null && <span className="files-size">{sizeWords(entry.size)}</span>}
              </EntryLink>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A row of a folder. A right click or a long press opens the entry's menu, the same menu as the ⋯
 * button of the open entry (#1117). Each copy item copies the name on disk, with its extension, not
 * the smart name that the row shows.
 */
function EntryLink({
  entryPath,
  current,
  realName,
  items,
  label,
  children,
}: {
  readonly entryPath: string;
  readonly current: boolean;
  readonly realName: string | undefined;
  readonly items: readonly MenuItem[];
  readonly label: string;
  readonly children: ReactNode;
}): ReactElement {
  const { props, menu } = useContextMenu(items, label);
  return (
    <>
      <a
        className="files-entry"
        href={fileAddressOf(entryPath)}
        aria-current={current ? "true" : undefined}
        data-tooltip={realName}
        {...props}
      >
        {children}
      </a>
      {menu}
    </>
  );
}
