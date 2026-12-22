import { afterEach, beforeEach, expect, test } from "bun:test";
import { WidgetFrames } from "../../../../src/core/widgets/widget-frames.ts";
import { widgetTheme } from "../../../../src/core/widgets/widget-policy.ts";
import { habitsApproval, habitsId, widgetParts, type WidgetParts } from "../../../support/widget-parts.ts";

const theme = widgetTheme("dark", { "--bg": "#000000" });
const hourMs = 60 * 60_000;
let parts: WidgetParts;
let now: number;
let frames: WidgetFrames;

beforeEach(() => {
  parts = widgetParts();
  now = 0;
  frames = new WidgetFrames({ ...parts, now: () => new Date(now) });
});
afterEach(() => {
  parts.dispose();
});

const tokenOf = (keep: readonly string[] = []): string => frames.frames(theme, keep)[0]?.token ?? "";

test("a token works for its approved widget, until the widget is revoked or released", () => {
  const token = tokenOf();
  expect(frames.liveSession(token)?.record).toEqual(habitsApproval);
  expect(frames.hostsOf(token)).toEqual(["https://api.example.com"]);
  frames.revoke(habitsId);
  expect(frames.liveSession(token)).toBeNull();
  expect(frames.hostsOf(token)).toEqual([]);
  const next = tokenOf();
  frames.release([next]);
  expect(frames.liveSession(next)).toBeNull();
});

test("keeps the token of a page, but replaces one that ends within an hour", () => {
  const token = tokenOf();
  expect(tokenOf([token])).toBe(token);
  now = 5 * hourMs;
  expect(tokenOf([token])).not.toBe(token);
  now = 6 * hourMs;
  expect(frames.liveSession(token)).toBeNull();
});

test("a new approved commit ends the token of the old one", () => {
  const token = tokenOf();
  parts.approvals.save(habitsId, { ...habitsApproval, commit: "b".repeat(40) });
  expect(tokenOf([token])).not.toBe(token);
  expect(frames.liveSession(token)).toBeNull();
});

test("a widget with no approval on this computer has a card with no token", () => {
  parts.approvals.remove(habitsId);
  expect(frames.frames(theme, [])).toEqual([
    { id: habitsId, name: "habits", size: "small", layout: {}, src: null, token: null, asks: [] },
  ]);
});
