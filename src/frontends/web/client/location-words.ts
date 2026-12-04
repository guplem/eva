/** The words of the Location card, and the per-device choice to share the location while Eva is open. */
import type { CurrentPlaceView } from "./api.ts";

/** Where this device keeps the person's choice. Only this browser reads it. */
export const shareLocationKey = "eva-share-location";

/** The event of this tab when Eva saved this device's point, so the card and the chip load it. */
export const locationSentEvent = "eva-location-sent";

/** How often an open web app asks the browser for its location. */
export const shareEveryMs = 15 * 60_000;

function ago(at: string, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - Date.parse(at)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${String(minutes)} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  return `${String(hours)} hour${hours === 1 ? "" : "s"} ago`;
}

/** What Eva knows about where the person is, in one line. */
export function placeWords(place: CurrentPlaceView | null, now: Date): string {
  if (place === null) return "Eva does not know where you are yet.";
  if (place.source === "home" || place.at === null) {
    return "Your phone sent no location in the last day. Eva uses your home place from Life/About me.md.";
  }
  const from = place.source === "telegram" ? "Telegram" : "this web app";
  return `Eva knows your location from ${from}, ${ago(place.at, now)}.`;
}

/** How old a point is, short enough for a chip. */
function shortAgo(at: string, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - Date.parse(at)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${String(minutes)} min ago`;
  return `${String(Math.floor(minutes / 60))} h ago`;
}

/** The home page's location chip (#1232): where the person is, and how old that is. Null hides it. */
export function placeChip(
  place: CurrentPlaceView | null,
  nearHome: boolean | null,
  now: Date,
): { readonly where: string; readonly age: string } | null {
  if (place === null) return null;
  if (place.source === "home" || place.at === null) return { where: "Home place", age: "no recent location" };
  const where = nearHome === null ? "Location shared" : nearHome ? "At home" : "Away from home";
  return { where, age: shortAgo(place.at, now) };
}

/** Reads the choice of this browser. A blocked storage reads as no. */
export function readShareChoice(storage: Pick<Storage, "getItem"> | null): boolean {
  try {
    return storage?.getItem(shareLocationKey) === "on";
  } catch {
    return false;
  }
}
