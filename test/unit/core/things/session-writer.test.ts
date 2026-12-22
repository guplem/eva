import { afterEach, beforeEach, expect, test } from "bun:test";
import { thingsParts, type ThingsParts } from "../../../support/things-parts.ts";

let parts: ThingsParts;

beforeEach(() => {
  parts = thingsParts();
});
afterEach(() => {
  parts.dispose();
});

test("adds a Need once, in the spelling of the list, and tells each write", () => {
  parts.sessions.saveNeed("By phone", "I can call.");
  parts.sessions.saveNeed("by phone", "I can call now.");
  expect(parts.reader.readNeeds()).toEqual([{ name: "By phone", sentence: "I can call now." }]);
  expect(parts.sessions.spelledNeeds(["BY PHONE", "Dry", "dry", " "])).toEqual({
    names: ["By phone", "Dry"],
    newNeeds: ["Dry"],
  });
  expect(parts.told).toEqual(["session", "session"]);
});

test("a removed Need leaves the unmet Needs too", () => {
  parts.sessions.addNeeds(["Dry", "Awake"]);
  parts.sessions.writeUnmet(parts.reader.read(), ["Dry", "Awake"]);
  expect(parts.sessions.removeNeed("dry").map((need) => need.name)).toEqual(["Awake"]);
  expect(parts.reader.read().session.unmetNeeds).toEqual(["Awake"]);
});

test("the removal of an unknown Need keeps the others and writes nothing", () => {
  parts.sessions.addNeeds(["Dry", "Awake"]);
  const told = parts.told.length;
  expect(parts.sessions.removeNeed("By phone").map((need) => need.name)).toEqual(["Dry", "Awake"]);
  expect(parts.reader.readNeeds().map((need) => need.name)).toEqual(["Dry", "Awake"]);
  expect(parts.told).toHaveLength(told);
});

test("leaves the active Thing only when it is this Thing", () => {
  parts.put("Life/Things/Call.thing.md", "---\nid: call\n---\n");
  parts.put("Life/Things/Walk.thing.md", "---\nid: walk\n---\n");
  parts.sessions.writeSession(parts.reader.read(), { activeThing: "call" });
  const state = parts.reader.read();
  parts.sessions.leaveActive(state, parts.reader.find(state, "walk"));
  expect(parts.reader.read().session.activeThing).toBe("call");
  parts.sessions.leaveActive(state, parts.reader.find(state, "call"));
  expect(parts.reader.read().session.activeThing).toBeNull();
});
