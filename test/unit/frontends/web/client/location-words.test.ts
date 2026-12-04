import { describe, expect, test } from "bun:test";
import { placeChip, placeWords, readShareChoice } from "../../../../../src/frontends/web/client/location-words.ts";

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

describe("placeChip (#1232)", () => {
  const at = (minutes: number): string => new Date(now.getTime() - minutes * 60_000).toISOString();
  const place = { latitude: 1, longitude: 2, accuracy: null, source: "telegram" as const, at: at(12) };

  test("says home or away, and how old the point is", () => {
    expect(placeChip(place, true, now)).toEqual({ where: "At home", age: "12 min ago" });
    expect(placeChip({ ...place, at: at(0) }, false, now)).toEqual({ where: "Away from home", age: "just now" });
    expect(placeChip({ ...place, at: at(185) }, null, now)).toEqual({ where: "Location shared", age: "3 h ago" });
    // An hour and a half is still "1 h", and a phone clock ahead of this one says "just now".
    expect(placeChip({ ...place, at: at(90) }, true, now)?.age).toBe("1 h ago");
    expect(placeChip({ ...place, at: at(-5) }, true, now)?.age).toBe("just now");
  });

  test("names the home place when the phone sent nothing recent, and shows nothing with no place", () => {
    const home = { latitude: 1, longitude: 2, accuracy: null, source: "home" as const, at: null };
    expect(placeChip(home, null, now)).toEqual({ where: "Home place", age: "no recent location" });
    expect(placeChip(null, null, now)).toBeNull();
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
