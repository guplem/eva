import { describe, expect, test } from "bun:test";
import {
  locationFacts,
  placeWords,
  readShareChoice,
} from "../../../../../../src/frontends/web/client/location/location-words.ts";

const now = new Date("2026-10-22T08:00:00.000Z");

describe("placeWords", () => {
  test("says where the location came from, and how old it is", () => {
    const at = (minutes: number): string => new Date(now.getTime() - minutes * 60_000).toISOString();
    const place = { latitude: 1, longitude: 2, accuracy: null, source: "telegram" as const, at: at(0) };
    expect(placeWords(place, now)).toBe("Eva knows your location from Telegram, just now.");
    expect(placeWords({ ...place, at: at(1) }, now)).toBe("Eva knows your location from Telegram, 1 minute ago.");
    expect(placeWords({ ...place, source: "web", at: at(14) }, now)).toBe(
      "Eva knows your location from this web app, 14 minutes ago.",
    );
    expect(placeWords({ ...place, at: at(60) }, now)).toContain("1 hour ago");
    expect(placeWords({ ...place, at: at(300) }, now)).toContain("5 hours ago");
  });

  test("names the home place, and an unknown place", () => {
    expect(placeWords({ latitude: 1, longitude: 2, accuracy: null, source: "home", at: null }, now)).toContain(
      "home place",
    );
    expect(placeWords(null, now)).toBe("Eva does not know where you are yet.");
  });
});

describe("locationFacts (#1251)", () => {
  const at = (minutes: number): string => new Date(now.getTime() - minutes * 60_000).toISOString();
  const place = { latitude: 40.41678, longitude: -3.70379, accuracy: 20, source: "telegram" as const, at: at(4) };

  test("says home or away, the source, the age and the error radius, then the coordinates", () => {
    expect(locationFacts(place, true, now)).toEqual([
      { label: "Location", value: "At home. From Telegram, 4 minutes ago, within 20 m." },
      { label: "Coordinates", value: "40.4168, -3.7038" },
    ]);
    expect(locationFacts({ ...place, source: "web", accuracy: 1480.4, at: at(0) }, false, now)[0]?.value).toBe(
      "Away from home. From this web app, just now, within 1.5 km.",
    );
  });

  test("leaves out what Eva does not know: home or away, and the error radius", () => {
    expect(locationFacts({ ...place, accuracy: null, at: at(185) }, null, now)[0]?.value).toBe(
      "From Telegram, 3 hours ago.",
    );
  });

  test("names the home place when the phone sent nothing recent", () => {
    const home = { latitude: 40.4, longitude: -3.7, accuracy: null, source: "home" as const, at: null };
    expect(locationFacts(home, null, now)).toEqual([
      { label: "Location", value: "Home place of Life/About me.md. No phone sent a location in the last day." },
      { label: "Coordinates", value: "40.4000, -3.7000" },
    ]);
  });

  test("says that Eva knows no place, with no coordinates", () => {
    expect(locationFacts(null, null, now)).toEqual([{ label: "Location", value: "Not known yet" }]);
  });
});

describe("readShareChoice", () => {
  test("is on only when this browser said so", () => {
    expect(readShareChoice({ getItem: () => "on" })).toBe(true);
    expect(readShareChoice({ getItem: () => null })).toBe(false);
    expect(readShareChoice(null)).toBe(false);
    expect(
      readShareChoice({
        getItem: () => {
          throw new Error("blocked");
        },
      }),
    ).toBe(false);
  });
});
