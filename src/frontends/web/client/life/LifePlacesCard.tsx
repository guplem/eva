/**
 * The places of the About me note and of each Life kind (#1182). The person can move them. `.eva/`
 * and `Projects/` stay fixed, so this card has no field for them.
 */
import { useEffect, useState, type ReactElement } from "react";
import {
  cleanVaultPath,
  defaultLifePlaces,
  lifePlaceKeys,
  lifePlacesProblem,
  type LifePlaceKey,
  type LifePlaces,
} from "../../../../shared/life-places.ts";
import { describeVaultPlaces, type MissingVaultPlace } from "../../../../shared/vault-places.ts";
import { api } from "../api/api.ts";
import { ButtonSpinner, ProgressBar } from "../ui/Loading.tsx";
import { Card, errorText, type SettingsContext } from "../settings/SettingsParts.tsx";
import { SaveButton } from "../ui/SaveButton.tsx";
import { useLeaveGuard } from "../ui/UnsavedChangesDialog.tsx";

const labels: Readonly<Record<LifePlaceKey, string>> = {
  aboutMe: "About me note",
  cases: "Cases folder",
  periods: "Periods folder",
  people: "People folder",
  inventory: "Inventory folder",
  pets: "Pets folder",
};

const order = lifePlaceKeys;

export function LifePlacesCard({ context }: { readonly context: SettingsContext }): ReactElement {
  const saved = context.settings.config.lifePlaces;
  const [draft, setDraft] = useState<LifePlaces>(saved);
  const cleaned = Object.fromEntries(
    order.map((key) => [key, cleanVaultPath(draft[key]) ?? draft[key]]),
  ) as unknown as LifePlaces;
  const problem = lifePlacesProblem(cleaned);
  const changed = order.some((key) => cleaned[key] !== saved[key]);

  const save = async (): Promise<boolean> => {
    if (problem !== null) {
      context.notify(problem);
      return false;
    }
    return context.saveNow({ lifePlaces: cleaned });
  };
  useLeaveGuard(changed, save);
  // Read again after each save, and when the warning opens or closes, such as after a sync (#1183).
  const warned = context.status?.problemDetails.some((detail) => detail.key === "vault_places") ?? false;
  const missing = useMissingPlaces(saved, warned);

  return (
    <Card
      item="life-places"
      title="Where your notes live"
      description="Choose where Eva looks for your About me note and each kind of Life note. Eva never moves your notes herself: when the old folder still holds notes, she offers to move them. .eva and Projects stay where they are."
    >
      <MissingPlaces context={context} missing={missing.places} onCreated={missing.set} />
      {order.map((key) => (
        <label className="field" key={key}>
          <span className="field-label">{labels[key]}</span>
          <input
            value={draft[key]}
            placeholder={defaultLifePlaces[key]}
            onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
          />
        </label>
      ))}
      {changed && problem !== null && <div className="callout warning">{problem}</div>}
      <div className="save-bar">
        <SaveButton className="primary" disabled={!changed || problem !== null} onSave={save}>
          Save the places
        </SaveButton>
        <button
          disabled={order.every((key) => draft[key] === defaultLifePlaces[key])}
          onClick={() => setDraft(defaultLifePlaces)}
        >
          Use the usual places
        </button>
      </div>
    </Card>
  );
}

/** The essential places that the vault lacks now, read again when the saved places change. */
function useMissingPlaces(
  saved: LifePlaces,
  warned: boolean,
): {
  readonly places: readonly MissingVaultPlace[];
  readonly set: (places: readonly MissingVaultPlace[]) => void;
} {
  const [places, setPlaces] = useState<readonly MissingVaultPlace[]>([]);
  useEffect(() => {
    let current = true;
    api.vaultPlaces().then(
      (answer) => {
        if (current) setPlaces(answer.missing);
      },
      // An older Eva has no such route: the card then shows no notice.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [saved, warned]);
  return { places, set: setPlaces };
}

/** The places that Eva needs and the vault lacks, with Create them (#1183). A complete vault shows nothing. */
function MissingPlaces({
  context,
  missing,
  onCreated,
}: {
  readonly context: SettingsContext;
  readonly missing: readonly MissingVaultPlace[];
  readonly onCreated: (missing: readonly MissingVaultPlace[]) => void;
}): ReactElement | null {
  const [busy, setBusy] = useState(false);
  if (missing.length === 0) return null;
  const create = async (): Promise<void> => {
    setBusy(true);
    try {
      const result = await api.createVaultPlaces();
      onCreated(result.missing);
      context.notify(describeVaultPlaces(result));
      // The warning of the notification center closes with it.
      context.reloadSetup();
    } catch (error) {
      context.notify(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="callout warning" role="status">
      <p>
        Your vault lacks places that Eva needs: {missing.map((place) => place.path).join(", ")}. They are essential:
        their pages stay empty without them. Create them, or type another location below for a Life folder or the About
        me note.
      </p>
      <button className="primary" disabled={busy} aria-busy={busy} onClick={() => void create()}>
        {busy && <ButtonSpinner />} Create them
      </button>
      {busy && <ProgressBar label="Eva creates the places and saves the vault." />}
    </div>
  );
}
