/**
 * The places of the About me note and of each Life kind (#1182). The person can move them. `.eva/`
 * and `Projects/` stay fixed, so this card has no field for them.
 */
import { useState, type ReactElement } from "react";
import { lifeKinds } from "../../../shared/life-kinds.ts";
import {
  cleanVaultPath,
  defaultLifePlaces,
  lifePlacesProblem,
  type LifePlaceKey,
  type LifePlaces,
} from "../../../shared/life-places.ts";
import { Card, type SettingsContext } from "./SettingsParts.tsx";
import { SaveButton } from "./SaveButton.tsx";
import { useLeaveGuard } from "./UnsavedChangesDialog.tsx";

const labels: Readonly<Record<LifePlaceKey, string>> = {
  aboutMe: "About me note",
  cases: "Cases folder",
  periods: "Periods folder",
  people: "People folder",
  inventory: "Inventory folder",
  pets: "Pets folder",
};

const order: readonly LifePlaceKey[] = ["aboutMe", ...lifeKinds];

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
  useLeaveGuard(changed && problem === null, save);

  return (
    <Card
      item="life-places"
      title="Where your notes live"
      description="Choose where Eva looks for your About me note and each kind of Life note. Eva never moves your notes herself: when the old folder still holds notes, she offers to move them. .eva and Projects stay where they are."
    >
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
