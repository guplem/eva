/** The words of the Location card and the Status card, and the per-device choice to share the location while Eva is open. */
import type { CurrentPlaceView } from "../api/api.ts";
import type { StatusFact } from "../settings/status-overview.ts";

/** Where this device keeps the person's choice. Only this browser reads it. */
export const shareLocationKey = "eva-share-location";

/** The event of this tab when Eva saved this device's point, so the cards load it. */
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

function radiusWords(meters: number): string {
  return meters < 1000 ? `${String(Math.round(meters))} m` : `${(meters / 1000).toFixed(1)} km`;
}

/**
 * The location rows of the Status card on the Settings home page (#1251). The location is a state
 * of Eva, so it sits there and not under the home page's greeting.
 */
export function locationFacts(place: CurrentPlaceView | null, nearHome: boolean | null, now: Date): StatusFact[] {
  if (place === null) return [{ label: "Location", value: "Not known yet" }];
  // Four decimals are about 10 m: finer than a phone's point, so they hide nothing that it knows.
  const coordinates = { label: "Coordinates", value: `${place.latitude.toFixed(4)}, ${place.longitude.toFixed(4)}` };
  if (place.source === "home" || place.at === null) {
    return [
      { label: "Location", value: "Home place of Life/About me.md. No phone sent a location in the last day." },
      coordinates,
    ];
  }
  const where = nearHome === null ? "" : nearHome ? "At home. " : "Away from home. ";
  const from = place.source === "telegram" ? "Telegram" : "this web app";
  const within = place.accuracy === null ? "" : `, within ${radiusWords(place.accuracy)}`;
  return [{ label: "Location", value: `${where}From ${from}, ${ago(place.at, now)}${within}.` }, coordinates];
}

/** Reads the choice of this browser. A blocked storage reads as no. */
export function readShareChoice(storage: Pick<Storage, "getItem"> | null): boolean {
  try {
    return storage?.getItem(shareLocationKey) === "on";
  } catch {
    return false;
  }
}
