import { useEffect, useState, type ReactElement } from "react";
import { api, type BacklinksResult } from "../api/api.ts";
import { goTo } from "../ui/back-layers.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { fileAddressOf } from "../text/file-paths.ts";
import { Icon } from "../ui/icons.tsx";
import { ButtonSpinner, ListSkeleton } from "../ui/Loading.tsx";
import { MatchRow } from "./FileSearch.tsx";

type Backlinks =
  | { readonly state: "waiting" }
  | { readonly state: "shown"; readonly result: BacklinksResult }
  | { readonly state: "failed"; readonly reason: string };

/**
 * The button with the number of notes that link to the open file (#992). A press lists them in a
 * dialog, which a phone shows as a sheet. A press on a note opens it.
 */
export function BacklinksButton({ path, smart }: { readonly path: string; readonly smart: boolean }): ReactElement {
  const [backlinks, setBacklinks] = useState<Backlinks>({ state: "waiting" });
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // A slow answer for a file that the person left never shows.
    let current = true;
    api.fileBacklinks(path).then(
      (result) => current && setBacklinks({ state: "shown", result }),
      (error: unknown) =>
        current && setBacklinks({ state: "failed", reason: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      current = false;
    };
  }, [path]);
  const count =
    backlinks.state === "shown"
      ? `${String(backlinks.result.links.length)}${backlinks.result.complete ? "" : "+"}`
      : backlinks.state === "failed"
        ? "!"
        : "";
  const label =
    backlinks.state === "shown"
      ? `Notes that link here: ${count}`
      : backlinks.state === "failed"
        ? "Notes that link here: Eva could not find them"
        : "Finding the notes that link here";
  return (
    <>
      <button
        className="files-backlinks"
        aria-label={label}
        data-tooltip={label}
        aria-busy={backlinks.state === "waiting"}
        onClick={() => setOpen(true)}
      >
        {backlinks.state === "waiting" ? <ButtonSpinner /> : <Icon name="link" />}
        {count}
      </button>
      {open && (
        <Dialog label="Linked from" onClose={() => setOpen(false)} scrimCloses={true}>
          <h2>Linked from</h2>
          {backlinks.state === "waiting" && <ListSkeleton label="Finding the notes that link here…" rows={3} />}
          {backlinks.state === "failed" && (
            <div role="alert" className="callout danger">
              {backlinks.reason}
            </div>
          )}
          {backlinks.state === "shown" &&
            (backlinks.result.links.length === 0 ? (
              <p className="empty">
                {backlinks.result.complete
                  ? "No note links to this file."
                  : "Eva found no link in the part of the vault that she searched."}
              </p>
            ) : (
              <ul className="files-list files-backlinks-list" aria-label="Notes that link here">
                {backlinks.result.links.map((link) => (
                  <MatchRow
                    key={link.path}
                    match={{ ...link, kind: "file" }}
                    smart={smart}
                    onOpen={() => {
                      setOpen(false);
                      goTo(fileAddressOf(link.path));
                    }}
                  />
                ))}
              </ul>
            ))}
          {backlinks.state === "shown" && !backlinks.result.complete && (
            <div role="status" className="callout">
              Eva stopped at the first notes. More notes can link here.
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}
