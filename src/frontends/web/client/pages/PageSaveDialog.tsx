/**
 * The chooser of Save (#1379): where a page of a chat goes. It starts at Eva's own folder, or at
 * the folder of the older version, so one more tap saves. It suggests the project of the chat, the
 * folders of the last saves and the favorites, and the vault picker reaches each other folder.
 */
import { useEffect, useState, type ReactElement } from "react";
import { api } from "../api/api.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/icons.tsx";
import { ButtonSpinner, ProgressBar } from "../ui/Loading.tsx";
import { pageName, placeChoices, startPlace, withPickedPlace, type PlaceChoice } from "./page-frames.ts";
import { errorText } from "../settings/SettingsParts.tsx";
import { VaultPicker } from "../widgets/VaultPicker.tsx";

/** The choices before Eva answers, and when she cannot: Eva's own folder alone, so Save always works. */
const noPlaces = { current: null, project: null, recent: [], favorites: [] };

export function PageSaveDialog({
  marker,
  chat,
  onSaved,
  onClose,
}: {
  readonly marker: string;
  /** The chat that shows the page, so Eva suggests the folder of its project. */
  readonly chat: string | null;
  readonly onSaved: (path: string) => void;
  readonly onClose: () => void;
}): ReactElement {
  const name = pageName(marker);
  const [choices, setChoices] = useState<readonly PlaceChoice[] | null>(null);
  const [chosen, setChosen] = useState(startPlace(noPlaces));
  const [picked, setPicked] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api
      .pagePlaces(marker, chat)
      .then((places) => {
        if (!current) return;
        setChoices(placeChoices(places));
        setChosen(startPlace(places));
      })
      // The suggestions are a help only: without them, the person still saves or browses.
      .catch(() => current && setChoices(placeChoices(noPlaces)));
    return () => {
      current = false;
    };
  }, [marker, chat]);

  const save = async (): Promise<void> => {
    if (saving || choices === null) return;
    setSaving(true);
    setProblem(null);
    try {
      onSaved((await api.savePage(marker, chosen)).path);
    } catch (caught) {
      // The dialog stays, so the person picks another folder.
      setProblem(errorText(caught));
      setSaving(false);
    }
  };

  const shown = choices === null ? null : withPickedPlace(choices, picked);
  return (
    <Dialog label={`Save ${name}`} closeLabel="Cancel" closeDisabled={saving} onClose={onClose}>
      <h2>Save {name}</h2>
      <p className="muted">Pick the folder for this page. Eva then keeps it until you remove it.</p>
      {shown === null ? (
        <ProgressBar label="Eva looks for your folders." />
      ) : (
        <div className="place-choices" role="radiogroup" aria-label="Folder">
          {shown.map((choice) => (
            <label key={choice.path} className="place-row">
              <input
                type="radio"
                name="page-place"
                value={choice.path}
                checked={choice.path === chosen}
                disabled={saving}
                onChange={() => setChosen(choice.path)}
              />
              <Icon name="folder" />
              <span className="place-text">
                <span className="place-name">{choice.name}</span>
                <span className="place-path">
                  {choice.path} · {choice.hint}
                </span>
              </span>
              {/* A shape beside the colour of the chosen row. */}
              {choice.path === chosen && <Icon name="check" />}
            </label>
          ))}
        </div>
      )}
      {problem !== null && (
        <p className="callout danger" role="alert">
          {problem}
        </p>
      )}
      <div className="button-row">
        <button
          type="button"
          className="primary"
          aria-busy={saving}
          aria-disabled={shown === null ? "true" : undefined}
          onClick={() => void save()}
        >
          {saving ? <ButtonSpinner /> : <Icon name="bookmark" />}
          Save here
        </button>
        {/* Off until the suggestions arrive: they set the folder at the start, and would undo a pick made before. */}
        <button
          type="button"
          className="ghost"
          aria-disabled={shown === null || saving ? "true" : undefined}
          onClick={() => shown !== null && !saving && setBrowsing(true)}
        >
          <Icon name="folder" />
          Another folder
        </button>
      </div>
      {saving && <ProgressBar label="Eva saves the page." />}
      {browsing && (
        <VaultPicker
          label={`A folder for ${name}`}
          kind="folder"
          start={chosen.startsWith(".") ? "" : chosen}
          onPick={(path) => {
            setPicked(path);
            setChosen(path);
            setProblem(null);
            setBrowsing(false);
          }}
          onClose={() => setBrowsing(false)}
        />
      )}
    </Dialog>
  );
}
