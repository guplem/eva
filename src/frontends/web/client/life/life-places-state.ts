/**
 * Keeps the places of the About me note and the Life kinds that the page reads from the status
 * (#1182). The page links vault paths and opens widget paths by them.
 */
import { defaultLifePlaces, lifePlacesFrom, type LifePlaces } from "../../../../shared/life-places.ts";
import { setClosedAboutMe } from "../../../../core/widgets/widget-places.ts";
import { setLifePlaces } from "../text/vault-text-links.ts";
import { setWidgetLifePlaces } from "../widgets/widget-asks.ts";

let current: LifePlaces = defaultLifePlaces;
const listeners = new Set<() => void>();

/** Calls the listener when the places change, so the page draws its links again. Returns the way to stop. */
export function onLifePlacesChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Sets the places from the status. A missing or bad value reads as the defaults. True when they changed. */
export function applyLifePlaces(value: unknown): boolean {
  const next = lifePlacesFrom(value);
  if (JSON.stringify(next) === JSON.stringify(current)) return false;
  current = next;
  setLifePlaces(next);
  setWidgetLifePlaces(next);
  setClosedAboutMe(next.aboutMe);
  for (const listener of listeners) listener();
  return true;
}
