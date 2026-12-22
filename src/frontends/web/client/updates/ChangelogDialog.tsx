/**
 * The changelog: the newest releases of Eva, each with what it changed. It reads them when it
 * opens, so a phone gets them with no terminal. It has the look of the "Update to a version" dialog.
 */
import { useEffect, useRef, useState, type ReactElement } from "react";
import { api, type ChangelogEntry } from "../api/api.ts";
import { ListSkeleton } from "../ui/Loading.tsx";
import { errorText } from "../settings/SettingsParts.tsx";
import { pullRequestPage, releaseDay, releasePage } from "./update-words.ts";
import { VersionRowText } from "./UpdateVersionDialog.tsx";
import { Visor } from "../visor/Visor.tsx";
import { stateFaces } from "../visor/visor-faces.ts";
import { useBackLayer } from "../ui/back-layer-hook.ts";
import { dialogBackdropClass } from "../ui/Dialog.tsx";
import { exitFade } from "../ui/exit-fade.ts";

export function ChangelogDialog({ onClose }: { readonly onClose: () => void }): ReactElement {
  const [entries, setEntries] = useState<readonly ChangelogEntry[] | "loading" | { failed: string }>("loading");
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.changelog().then(setEntries, (error: unknown) => {
      setEntries({ failed: errorText(error) });
    });
  }, []);

  // On close, the focus goes back to the button that opened the dialog, so a keyboard user keeps their place.
  useEffect(() => {
    const opener = document.activeElement;
    dialog.current?.querySelector<HTMLElement>("button")?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  useBackLayer(true, onClose);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const now = new Date();
  return (
    <div
      ref={exitFade}
      className={dialogBackdropClass("update-backdrop")}
      // A click inside the dialog also reaches the scrim, so only a click on the scrim itself closes it.
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div ref={dialog} className="dialog update-version" role="dialog" aria-modal="true" aria-label="Changelog">
        <div className="update-version-title">
          <Visor size={28} face={stateFaces.news} />
          <h2>Changelog</h2>
        </div>
        {entries === "loading" ? (
          <ListSkeleton label="Reading the releases…" rows={4} />
        ) : "failed" in entries ? (
          <div role="status" className="callout warning">
            Eva could not read the releases: {entries.failed}
          </div>
        ) : entries.length === 0 ? (
          <p>No release exists yet.</p>
        ) : (
          <div className="version-list">
            {entries.map((entry) => (
              <div key={entry.version} className="version-row">
                <VersionRowText
                  version={entry.version}
                  day={releaseDay(entry.publishedAt, now)}
                  href={releasePage(entry.version)}
                />
                {entry.installed && <span className="status-pill ok">Installed</span>}
                <ChangelogChanges entry={entry} />
              </div>
            ))}
          </div>
        )}
        <div className="update-version-actions">
          <button className="ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Every change of one release, in full: a release made on each merge has few, and a folded list
 * hid a change that a person looked for (#1214). Each pull request number opens that pull request.
 */
function ChangelogChanges({ entry }: { readonly entry: ChangelogEntry }): ReactElement {
  if (entry.sections.length === 0) return <p className="release-changes">No listed changes.</p>;
  return (
    <div className="release-changes">
      {entry.sections.map((section) => (
        <section key={section.title} aria-label={`${section.title} in v${entry.version}`}>
          <h3>{section.title}</h3>
          <ul>
            {section.changes.map((change, index) => (
              <li key={`${String(index)}-${change.text}`}>
                {change.text}
                {change.pullRequest !== null && (
                  <>
                    {" "}
                    <a
                      href={pullRequestPage(change.pullRequest)}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Pull request #${String(change.pullRequest)}, in a new tab`}
                    >
                      #{change.pullRequest}
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
