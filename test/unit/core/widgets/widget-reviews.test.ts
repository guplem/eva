import { afterEach, beforeEach, expect, test } from "bun:test";
import { WidgetReviews } from "../../../../src/core/widgets/widget-reviews.ts";
import { habitsApproval, habitsId, widgetParts, type WidgetParts } from "../../../support/widget-parts.ts";

const commit = "b".repeat(40);
const manifest = {
  contract: 1,
  name: "Habits",
  size: "medium",
  inputs: [],
  hosts: [
    { url: "https://api.example.com", why: "The widget reads the weather." },
    { url: "https://new.example.com", why: "The widget reads the news." },
  ],
};
let parts: WidgetParts;
let now: number;
let fetches: number;
let reachable: boolean;
let text: string;
let reviews: WidgetReviews;

beforeEach(() => {
  parts = widgetParts();
  now = 0;
  fetches = 0;
  reachable = true;
  text = JSON.stringify(manifest);
  reviews = new WidgetReviews({
    ...parts,
    now: () => new Date(now),
    copies: {
      fetchNewest: () => {
        fetches += 1;
        return reachable ? Promise.resolve(commit) : Promise.reject(new Error("no network"));
      },
      readAt: (_address, _commit, path) =>
        Promise.resolve(path === "eva-widget.json" ? text : path === "index.html" ? "<p></p>" : null),
    },
  });
});
afterEach(() => {
  parts.dispose();
});

test("compares the manifest with the approval, and keeps the review", async () => {
  const review = await reviews.review(habitsId, []);
  expect(review).toMatchObject({ commit, installed: habitsApproval.commit, problems: [] });
  expect(review.added?.join(" ")).toContain("https://new.example.com");
  expect(review.added?.join(" ")).not.toContain("https://api.example.com");
  expect(reviews.get(habitsId)).toBe(review);
  reviews.forget(habitsId);
  expect(reviews.get(habitsId)).toBeUndefined();
});

test("a broken manifest gives its problems and no permissions", async () => {
  text = "{";
  const review = await reviews.review(habitsId, []);
  expect(review.manifest).toBeNull();
  expect(review.problems).not.toEqual([]);
  expect(review.added).toBeNull();
});

test("reviewAll reads again only after 10 minutes, and a failure is a problem", async () => {
  const list = (): { id: string }[] => [{ id: habitsId }];
  await reviews.reviewAll(list, []);
  await reviews.reviewAll(list, []);
  expect(fetches).toBe(1);
  now = 11 * 60_000;
  reachable = false;
  await reviews.reviewAll(list, []);
  expect(fetches).toBe(2);
  expect(reviews.get(habitsId)).toMatchObject({ problems: ["no network"], manifest: null });
});
