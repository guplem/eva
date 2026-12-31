import { useEffect, useState, type ReactElement } from "react";
import { api, type SearchResult } from "../api/api.ts";
import { fileAddressOf, parentOf } from "../text/file-paths.ts";
import { FileIcon } from "./FileIcon.tsx";
import { Icon } from "../ui/icons.tsx";
import { ListSkeleton } from "../ui/Loading.tsx";
import { opensNewTab } from "../ui/new-tab.ts";
import { shownNameOf, FileName } from "./FileName.tsx";

type SearchMatch = SearchResult["matches"][number];

type Search =
  | { readonly state: "waiting" }
  | { readonly state: "shown"; readonly result: SearchResult }
  | { readonly state: "failed"; readonly reason: string };

/** The wait after the last key, so a search runs once per word and not once per letter. */
const searchPause = 300;

/** The matches of the search, each a link that opens the file or the folder. */
export function SearchResults({
  query,
  inside,
  smart,
  onOpen,
}: {
  readonly query: string;
  readonly inside: boolean;
  readonly smart: boolean;
  /** Opens a match. The link alone does nothing when its file is already open behind the results. */
  readonly onOpen: (path: string) => void;
}): ReactElement {
  const [search, setSearch] = useState<Search>({ state: "waiting" });
  useEffect(() => {
    setSearch({ state: "waiting" });
    // A slow answer for an old query never replaces the answer for the new one.
    let current = true;
    const timer = setTimeout(() => {
      api.searchFiles(query, inside).then(
        (result) => current && setSearch({ state: "shown", result }),
        (error: unknown) =>
          current && setSearch({ state: "failed", reason: error instanceof Error ? error.message : String(error) }),
      );
    }, searchPause);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, inside]);
  if (search.state === "waiting")
    return (
      <div className="files-pane">
        <ListSkeleton label="Searching the vault…" rows={6} />
      </div>
    );
  if (search.state === "failed")
    return (
      <div role="alert" className="callout danger">
        {search.reason}
      </div>
    );
  const { matches, complete } = search.result;
  return (
    <div className="files-pane files-search-results">
      {matches.length === 0 ? (
        <div className="empty">
          {!complete
            ? "Eva found no match in the part of the vault that she searched."
            : inside
              ? "No file or folder holds this text."
              : "No file or folder has this name. Try a search inside files."}
        </div>
      ) : (
        <ul className="files-list" aria-label="Search results">
          {matches.map((match) => (
            <MatchRow key={match.path} match={match} smart={smart} onOpen={() => onOpen(match.path)} />
          ))}
        </ul>
      )}
      {!complete && (
        <div role="status" className="callout">
          Eva stopped before the end of the vault, so more files can match. Type more words to find fewer.
        </div>
      )}
    </div>
  );
}

/** One found file or folder: its name, its folder and the line that matched, as a link that opens it. */
export function MatchRow({
  match,
  smart,
  onOpen,
}: {
  readonly match: SearchMatch;
  readonly smart: boolean;
  /** Opens the match instead of the plain link, such as from a dialog that must close first. */
  readonly onOpen?: () => void;
}): ReactElement {
  const shown = shownNameOf(match.name, smart, { title: match.title, badge: match.kind === "file" });
  const spoken = shownNameOf(match.name, smart, { title: match.title }).name;
  const folder = parentOf(match.path) ?? "";
  return (
    <li>
      <a
        className="files-entry"
        href={fileAddressOf(match.path)}
        data-tooltip={match.path}
        onClick={
          onOpen === undefined
            ? undefined
            : (event) => {
                // A Ctrl click keeps the link of the browser, so the note opens in a new tab.
                if (opensNewTab(event)) return;
                event.preventDefault();
                onOpen();
              }
        }
      >
        {match.kind === "folder" ? <Icon name="folder" /> : <FileIcon name={match.name} path={match.path} />}
        <span className="files-search-match">
          <span className="files-search-name">
            <FileName shown={shown} spoken={spoken} />
          </span>
          {folder !== "" && <span className="files-search-path">{folder}</span>}
          {match.line !== undefined && (
            <span className="files-search-line">
              <span className="visually-hidden">Line {match.line.number}: </span>
              {match.line.text}
            </span>
          )}
        </span>
      </a>
    </li>
  );
}
