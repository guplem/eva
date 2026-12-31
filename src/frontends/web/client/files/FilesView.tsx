/**
 * The Files page (issues 253 and 308): the vault's folders and the text of its files. Each folder
 * and file is a link, so the back button and a reload work as they do on any page. A wide screen
 * shows each folder of the path as a column and the open file at the right, as a Finder does. A
 * phone, or the "One folder" files view, shows the last one alone. The person can edit a text file
 * and save it in the vault, and rename a file or a folder (issue 343). A search finds a file or a
 * folder by its name, or by the text inside a file.
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { api, type BrowsedPath, type Favorite } from "../api/api.ts";
import { goTo } from "../ui/back-layers.ts";
import { lastAddressOf, rememberPage } from "../app/last-pages.ts";
import { readAppearance } from "../ui/appearance.ts";
import { copyText } from "../ui/CopyButton.tsx";
import { useDownload } from "./DownloadButton.tsx";
import { useShowError } from "../ui/show-error.ts";
import { fileAddressOf, filePathOf, isUnder, parentOf, pathCrumbs } from "../text/file-paths.ts";
import { shownMediaOf } from "./file-kinds.ts";
import { Icon } from "../ui/icons.tsx";
import { ProgressBar } from "../ui/Loading.tsx";
import { MoreMenu, useContextMenu } from "../ui/Menu.tsx";
import { openInBrowserTab } from "../ui/new-tab.ts";
import { Toast } from "../ui/Toast.tsx";
import { draftOf, dropDrafts, hasDraftUnder, keepDraft, moveDrafts } from "./file-drafts.ts";
import {
  entryMenuItems,
  folderBackgroundItems,
  type EntryActions,
  type EntryFacts,
  type NewEntryKind,
} from "./file-actions.ts";
import { RenameDialog } from "../sessions/ChatHeader.tsx";
import { smartName } from "./smart-names.ts";
import { type Answer, type MenuOf, Column } from "./FolderColumn.tsx";
import { SearchResults } from "./FileSearch.tsx";
import { StarButton, FavoriteBar } from "./FavoriteBar.tsx";
import { refreshThingMarks } from "../things/ThingMark.tsx";

/** The dialog that asks for a name: a new file or folder in a folder, or a new name for an entry. */
type Asking =
  | { readonly kind: "new"; readonly folder: string; readonly entry: NewEntryKind }
  | { readonly kind: "rename"; readonly path: string; readonly name: string };

const newHeadings: Readonly<Record<NewEntryKind, string>> = {
  file: "New file",
  secret: "New secret file",
  folder: "New folder",
};

export function FilesView(): ReactElement {
  const [path, setPath] = useState(() => filePathOf(window.location.hash) ?? "");
  /** The answer for each path that the page read, so a column stays while the person goes deeper. */
  const [answers, setAnswers] = useState<ReadonlyMap<string, Answer>>(new Map());
  const [large, setLarge] = useState(false);
  /** The wrap stays on or off while the person opens other files. It starts on: a phone has no room for long lines. */
  const [wrap, setWrap] = useState(true);
  /** The open dialog that asks for a name: a new file or folder, or a rename. */
  const [asking, setAsking] = useState<Asking | null>(null);
  /** A download from a menu. The key starts a new one for the same path. */
  const [downloading, setDownloading] = useState<{ path: string; folder: boolean; key: number } | null>(null);
  /** The wait of an action from a menu, such as "Deleting…". The menu closed, so a toast shows it. */
  const [working, setWorking] = useState<string | null>(null);
  /** A short message, such as "Copied.". The count starts the toast again for the same message. */
  const [notice, setNotice] = useState<{ text: string; count: number } | null>(null);
  /** A new file opens in the editor, so the person types at once. */
  const [editOnOpen, setEditOnOpen] = useState<string | null>(null);
  const showError = useShowError();
  /** A tap on the same link changes no address, so a failed read needs its own way to run again. */
  const [attempt, setAttempt] = useState(0);
  const columns = useRef<HTMLDivElement>(null);
  /** Null until the first read. A failed read shows no bar: the folders still work without it. */
  const [favorites, setFavorites] = useState<readonly Favorite[] | null>(null);
  /** The Appearance setting changes on the Settings page, so the page reads it once, as it opens. */
  const [smart] = useState(() => readAppearance().fileNames === "smart");
  /** The search field's text. A path that opens closes the search, so the folders show again. */
  const [query, setQuery] = useState("");
  const [inside, setInside] = useState(false);
  /** The width that the person dragged each folder column to, by path. A reload forgets it (issue 626). */
  const [widths, setWidths] = useState<ReadonlyMap<string, number>>(new Map());
  /** The vault folder on this computer, for "Copy full path". Null until known, or when the read fails. */
  const [vaultFolder, setVaultFolder] = useState<string | null>(null);
  /** The answers of the last render, so the read below does not run again for each new answer. */
  const known = useRef(answers);
  known.current = answers;

  useEffect(() => {
    const onHashChange = (): void => {
      const next = filePathOf(window.location.hash);
      if (next !== null) setPath(next);
      setQuery("");
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    api.status().then(
      (status) => setVaultFolder(status.vaultPath),
      () => undefined,
    );
  }, []);

  // An agent or another device can change the favorites, so each new path reads them again.
  useEffect(() => {
    api.favorites().then(setFavorites, () => setFavorites((current) => current ?? []));
  }, [path]);

  // Each answer goes in by the path that asked for it, so a slow answer never shows under another path.
  const read = useCallback((asked: string): void => {
    api.files(asked).then(
      (answer) => setAnswers((current) => new Map(current).set(asked, { state: "shown", answer })),
      (error: unknown) =>
        setAnswers((current) =>
          new Map(current).set(asked, {
            state: "failed",
            reason: error instanceof Error ? error.message : String(error),
          }),
        ),
    );
  }, []);

  // A save, a rename or a delete here can change the state of any Thing, and sends no `things_changed`.
  useEffect(refreshThingMarks, [answers]);

  const crumbs = pathCrumbs(path);
  // The root keeps its name "Vault": it has no real name to tidy.
  const shownCrumbs = crumbs.map((crumb, index) => {
    const parentAnswer = index === 0 ? undefined : answers.get(crumbs[index - 1]?.path ?? "");
    const title =
      parentAnswer?.state === "shown" && parentAnswer.answer.kind === "folder"
        ? parentAnswer.answer.entries.find((entry) => entry.name === crumb.name)?.title
        : undefined;
    const shown = smart && index > 0 ? smartName(crumb.name, { title }) : { name: crumb.name, date: null };
    return { ...crumb, shown };
  });
  const lastCrumb = shownCrumbs[shownCrumbs.length - 1];
  const lastDate = lastCrumb?.shown.date ?? null;
  const parentCrumbs = shownCrumbs.slice(0, -1);
  const trail = useRef<HTMLSpanElement>(null);
  // On a phone the parents share one line that scrolls sideways (#1165). The nearest parent
  // matters most, so the line starts at its end. A smart name, a late font or a turned screen
  // changes the widths after the first paint, so the line goes to its end again each time.
  const trailKey = parentCrumbs.map((crumb) => crumb.shown.name).join("/");
  useEffect(() => {
    const line = trail.current;
    if (line === null) return;
    const toEnd = (): void => {
      line.scrollLeft = line.scrollWidth;
    };
    toEnd();
    const watcher = new ResizeObserver(toEnd);
    watcher.observe(line);
    for (const crumb of line.children) watcher.observe(crumb);
    return () => watcher.disconnect();
  }, [trailKey]);
  useEffect(() => {
    setLarge(false);
    setEditOnOpen((current) => (current === path ? current : null));
    // The open path reads again each time, so a file shows its newest text. A parent column reads once.
    for (const crumb of pathCrumbs(path).slice(0, -1))
      if (known.current.get(crumb.path)?.state !== "shown") read(crumb.path);
    read(path);
  }, [path, attempt, read]);

  // The newest column is at the right, so a deep path scrolls there.
  const shownCount = crumbs.filter((crumb) => answers.has(crumb.path)).length;
  useEffect(() => {
    const element = columns.current;
    if (element !== null) element.scrollLeft = element.scrollWidth;
  }, [path, shownCount]);

  const onSaved = (saved: BrowsedPath): void => {
    setAnswers((current) => new Map(current).set(path, { state: "shown", answer: saved }));
    // The folder shows the new size.
    const parent = parentOf(path);
    if (parent !== null) read(parent);
  };

  const notify = (text: string): void => setNotice((current) => ({ text, count: (current?.count ?? 0) + 1 }));

  const rename = async (from: string, name: string): Promise<void> => {
    const renamed = (await api.renameFile(from, name)).path;
    if (renamed === from) return;
    moveDrafts(from, renamed);
    moved(from, renamed);
  };

  const decrypt = async (): Promise<void> => {
    const decrypted = (await api.decryptFile(path)).path;
    // The draft's version belongs to the encrypted bytes. The confirmation said that it goes.
    keepDraft(path, null, "");
    moved(path, decrypted);
  };

  /**
   * Opens the new place of the open path when its entry left `from`. The old address names nothing now, so Back must
   * not go there. The work can end after the person opened another page: that page stays, and the Files entry of the
   * navigation gets the new place.
   */
  const leaveGonePath = (from: string, placeOf: (gone: string) => string): void => {
    const shown = filePathOf(window.location.hash);
    const last = shown ?? filePathOf(lastAddressOf("files"));
    if (last === null || !isUnder(last, from)) return;
    const next = fileAddressOf(placeOf(last));
    if (shown === null) rememberPage(next);
    else window.location.replace(next);
  };

  /**
   * Shows the new path of an entry after a rename or an encryption. When the open path was the entry
   * or inside it, the page opens its new path.
   */
  const moved = (from: string, to: string): void => {
    // A renamed folder keeps the width that the person gave it.
    setWidths(
      (current) =>
        new Map(
          [...current].map(([known, width]) => [isUnder(known, from) ? to + known.slice(from.length) : known, width]),
        ),
    );
    // The old answers name a path that is gone, so the new path and its folder read again.
    setAnswers((current) => new Map([...current].filter(([known]) => !isUnder(known, from))));
    read(parentOf(to) ?? "");
    // The core moves each favorite with its entry, and the open path may stay, so the star reads them again.
    api.favorites().then(setFavorites, () => undefined);
    leaveGonePath(from, (gone) => to + gone.slice(from.length));
  };

  const encrypt = async (entryPath: string, name: string): Promise<void> => {
    // The question says what the git history keeps before the change, not after it (#1110).
    const plain = await api.plainHistory(entryPath).catch(() => null);
    const history =
      plain === true
        ? " Its old plain versions stay on the vault remote: change each key or password in it."
        : plain === false
          ? ""
          : " Its old versions stay in the git history.";
    const unsaved = draftOf(entryPath) === undefined ? "" : " Your unsaved changes are lost.";
    const question = `Encrypt ${name}? It becomes ${name}.eva-secret, and only the vault password opens it.${history}${unsaved}`;
    if (!window.confirm(question)) return;
    setWorking("Encrypting and saving the file…");
    try {
      const encrypted = (await api.encryptFile(entryPath)).path;
      // An unsaved edit is plain text with no mark of an encrypted file. The confirmation said that it goes.
      keepDraft(entryPath, null, "");
      moved(entryPath, encrypted);
    } catch (caught) {
      showError(caught);
    } finally {
      setWorking(null);
    }
  };

  const remove = async (entryPath: string, name: string, folder: boolean): Promise<void> => {
    const what = folder ? `the folder ${name} and everything in it` : name;
    const unsaved = hasDraftUnder(entryPath);
    const question = `Delete ${what}? The vault's history keeps the last saved version.${unsaved ? " Your unsaved changes are lost." : ""}`;
    if (!window.confirm(question)) return;
    setWorking(`Deleting ${name}…`);
    try {
      await api.deleteFile(entryPath);
    } catch (caught) {
      showError(caught);
      return;
    } finally {
      setWorking(null);
    }
    dropDrafts(entryPath);
    setAnswers((current) => new Map([...current].filter(([known]) => !isUnder(known, entryPath))));
    const folderPath = parentOf(entryPath) ?? "";
    read(folderPath);
    api.favorites().then(setFavorites, () => undefined);
    notify(`Deleted ${name}.`);
    leaveGonePath(entryPath, () => folderPath);
  };

  const actions: EntryActions = {
    newEntry: (folder, kind) => setAsking({ kind: "new", folder, entry: kind }),
    rename: (entryPath, name) => setAsking({ kind: "rename", path: entryPath, name }),
    duplicate: (entryPath) => {
      // A second tap while a copy runs would make a second copy.
      if (working !== null) return;
      setWorking("Making a copy…");
      api
        .duplicateFile(entryPath)
        .then(
          (copy) => {
            read(parentOf(copy.path) ?? "");
            notify(`Made ${copy.path.split("/").pop() ?? copy.path}.`);
          },
          (caught: unknown) => showError(caught),
        )
        .finally(() => setWorking(null));
    },
    remove: (entryPath, name, folder) => void remove(entryPath, name, folder),
    copy: (text) => {
      copyText(text).then(
        () => notify("Copied."),
        (caught: unknown) => showError(caught),
      );
    },
    copyUrl: (address) => actions.copy(new URL(address, window.location.href).href),
    openTab: (address) => openInBrowserTab(address),
    download: (entryPath, folder) => setDownloading({ path: entryPath, folder, key: Date.now() }),
    encrypt: (entryPath, name) => void encrypt(entryPath, name),
    favorite: (entryPath, on) => {
      api.setFavorite(entryPath, on).then(setFavorites, (caught: unknown) => showError(caught));
    },
  };

  /** The facts of an entry for its menu. The favorites are null until read, so no star shows. */
  const factsOf = (entryPath: string, name: string, kind: EntryFacts["kind"]): EntryFacts => ({
    path: entryPath,
    name,
    kind,
    favorite: favorites === null ? null : favorites.some((favorite) => favorite.path === entryPath),
    vaultFolder,
  });

  const menuOf: MenuOf = (entryPath, name, kind, open) => entryMenuItems(factsOf(entryPath, name, kind), actions, open);

  const createSecret = async (folder: string, name: string): Promise<{ path: string }> => {
    // Eva also saves the vault, which can take a while.
    setWorking("Encrypting and saving the file…");
    try {
      return await api.createSecretFile(folder, name);
    } finally {
      setWorking(null);
    }
  };

  const create = async (folder: string, name: string, kind: NewEntryKind): Promise<void> => {
    const made = (await (kind === "secret" ? createSecret(folder, name) : api.createFile(folder, name, kind))).path;
    read(folder);
    if (kind !== "folder") setEditOnOpen(made);
    goTo(fileAddressOf(made));
  };

  const parent = parentOf(path);
  const last = answers.get(path);
  const fileIsOpen = last?.state === "shown" && last.answer.kind !== "folder";
  // The answer's path is the tidy one that the core stores, so the star matches the favorite.
  const shownPath = last?.state === "shown" ? last.answer.path : null;
  const openName = crumbs[crumbs.length - 1]?.name ?? "";
  // A text file, a media file and an encrypted file show their menu in their own bar. A folder and
  // an unreadable file show it here.
  const headerKind: EntryFacts["kind"] | null =
    last?.state !== "shown"
      ? null
      : last.answer.kind === "folder"
        ? "folder"
        : last.answer.kind === "unreadable" && shownMediaOf(path, last.answer) === null
          ? "file"
          : null;
  // A secrets file that Eva shows as unreadable does not download either.
  const downloadable = last?.state !== "shown" || last.answer.kind !== "unreadable" || last.answer.downloadable;
  const headerItems =
    headerKind === null
      ? []
      : entryMenuItems({ ...factsOf(shownPath ?? path, openName, headerKind), downloadable }, actions);
  const headerLabel = headerKind === "folder" ? "Folder actions" : "File actions";
  // With a mouse, the name opens this menu and the button hides (#1579). The vault folder has no row.
  const nameMenu = useContextMenu(headerItems, headerLabel);
  return (
    <div className="main">
      <div className={large ? "files-page large" : "files-page"}>
        <div className="files-header">
          {parent !== null && (
            <a className="files-up icon-button" href={fileAddressOf(parent)} aria-label="Up one folder">
              <Icon name="back" />
            </a>
          )}
          <nav className="files-crumbs" aria-label="Folder path">
            {parentCrumbs.length > 0 && (
              <span ref={trail} className="files-trail">
                {parentCrumbs.map((crumb) => (
                  <span key={crumb.path} className="files-crumb">
                    <a
                      href={fileAddressOf(crumb.path)}
                      data-tooltip={crumb.shown.name === crumb.name ? undefined : crumb.name}
                    >
                      {crumb.shown.name}
                    </a>
                    <span aria-hidden="true">/</span>
                  </span>
                ))}
              </span>
            )}
            {lastCrumb !== undefined && (
              // The keyboard reaches the name, so the menu key and Shift+F10 open the menu too.
              <h1 aria-current="page" {...(headerKind === null ? {} : { ...nameMenu.props, tabIndex: 0 })}>
                {lastCrumb.shown.name}
              </h1>
            )}
            {lastDate !== null && <span className="pill files-date">{lastDate}</span>}
            {/* A touch screen shows no tooltip, so the real name stays in view under the smart one. */}
            {lastCrumb !== undefined && lastCrumb.shown.name !== lastCrumb.name && (
              <span className="files-real-name">
                <span className="visually-hidden">Real name: </span>
                {lastCrumb.name}
              </span>
            )}
          </nav>
          {shownPath !== null && shownPath !== "" && (
            <StarButton key={`star:${shownPath}`} path={shownPath} favorites={favorites} onChange={setFavorites} />
          )}
          {headerKind !== null && <MoreMenu items={headerItems} label={headerLabel} />}
          {nameMenu.menu}
        </div>
        {asking !== null && (
          <RenameDialog
            key={asking.kind === "new" ? `new:${asking.folder}:${asking.entry}` : `rename:${asking.path}`}
            heading={asking.kind === "new" ? newHeadings[asking.entry] : `Rename ${asking.name}`}
            label={asking.kind === "new" ? "Name" : "New name"}
            hint={
              asking.kind === "new" && asking.entry === "secret"
                ? "Eva encrypts the file and adds .eva-secret to its name. Only the vault password opens it."
                : undefined
            }
            original={asking.kind === "new" ? "" : asking.name}
            onSave={(name) =>
              asking.kind === "new" ? create(asking.folder, name, asking.entry) : rename(asking.path, name)
            }
            onEnd={() => setAsking(null)}
            onChanged={() => Promise.resolve()}
          />
        )}
        {downloading !== null && (
          <MenuDownload
            key={downloading.key}
            path={downloading.path}
            folder={downloading.folder}
            onEnd={() => setDownloading(null)}
          />
        )}
        {working !== null && (
          <Toast message={working} role={null}>
            <ProgressBar label={working} />
          </Toast>
        )}
        {notice !== null && <Toast key={notice.count} message={notice.text} onClose={() => setNotice(null)} />}
        {/* The large file gets the whole page, so the search and the favorites step aside. */}
        {!large && (
          <div className="files-search">
            {/* A button must not sit in a label, so only the icon and the text box share the label. */}
            <div className="search-field">
              <label className="files-search-text">
                <Icon name="search" />
                <input
                  type="search"
                  aria-label="Search the vault"
                  placeholder="Search the vault"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              {/* A chip read as plain words when it was off, so the option is a switch (#1165).
                  A tap on the words turns it on too, as on any label. */}
              <label className="files-search-inside">
                <span aria-hidden="true">Inside files</span>
                {/* The tooltip sits on the button, which takes the keyboard focus. */}
                <button
                  type="button"
                  className="toggle"
                  role="switch"
                  aria-label="Search inside files"
                  data-tooltip="Also search the text of each file"
                  aria-checked={inside}
                  onClick={() => setInside((on) => !on)}
                />
              </label>
            </div>
          </div>
        )}
        {query.trim() !== "" ? (
          <SearchResults
            query={query.trim()}
            inside={inside}
            smart={smart}
            onOpen={(found) => {
              setQuery("");
              goTo(fileAddressOf(found));
            }}
          />
        ) : (
          <>
            {!large && <FavoriteBar favorites={favorites} openPath={shownPath} smart={smart} onChange={setFavorites} />}
            <div className="files-columns" ref={columns}>
              {crumbs.map((crumb, index) => (
                <Column
                  key={crumb.path}
                  path={crumb.path}
                  name={crumb.name}
                  answer={answers.get(crumb.path)}
                  // Only the open path is the person's choice: a parent that is not a folder shows nothing.
                  isLast={index === crumbs.length - 1}
                  openChild={crumbs[index + 1]?.name ?? null}
                  smart={smart}
                  large={large}
                  onLarge={setLarge}
                  wrap={wrap}
                  onWrap={setWrap}
                  onSaved={onSaved}
                  onDecrypt={decrypt}
                  onTryAgain={() => setAttempt((count) => count + 1)}
                  menuOf={menuOf}
                  backgroundMenu={folderBackgroundItems(crumb.path, actions)}
                  startEditing={editOnOpen === crumb.path}
                  width={widths.get(crumb.path) ?? null}
                  onWidth={(width) =>
                    setWidths((current) => {
                      const next = new Map(current);
                      if (width === null) next.delete(crumb.path);
                      else next.set(crumb.path, width);
                      return next;
                    })
                  }
                />
              ))}
              {!fileIsOpen && (
                <div className="files-pane files-placeholder" aria-hidden="true">
                  <Icon name="file" />
                  Open a file to see it here.
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * A download that a menu started. The menu closes at once, so the wait and a problem show in a
 * toast at the bottom of the screen.
 */
function MenuDownload({
  path,
  folder,
  onEnd,
}: {
  readonly path: string;
  readonly folder: boolean;
  readonly onEnd: () => void;
}): ReactElement | null {
  const download = useDownload(path);
  // A ref, not state: a second run of the effect in the same render must not start a second download.
  const started = useRef(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void download.start().finally(() => setDone(true));
  }, [download]);
  // A download that worked needs no message, so the toast goes.
  useEffect(() => {
    if (done && download.problem === null) onEnd();
  }, [done, download.problem, onEnd]);
  if (download.problem !== null) return <Toast message={download.problem} role="alert" onClose={onEnd} />;
  if (!done) {
    const label = folder ? "Packing the folder…" : "Downloading…";
    return (
      <Toast message={label} role={null}>
        <ProgressBar label={label} share={download.share} />
      </Toast>
    );
  }
  return null;
}
