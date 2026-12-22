import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import type { AlertProblem } from "../../../../src/core/alerts/alert-center.ts";
import { WidgetFormats } from "../../../../src/core/widgets/widget-formats.ts";
import { WidgetInstalls } from "../../../../src/core/widgets/widget-installs.ts";
import { WidgetReviews } from "../../../../src/core/widgets/widget-reviews.ts";
import { WidgetUpdateChecks } from "../../../../src/core/widgets/widget-update-checks.ts";
import { WidgetUpdates } from "../../../../src/core/widgets/widget-updates.ts";
import { habitsApproval, habitsId, widgetParts, type WidgetParts } from "../../../support/widget-parts.ts";

const newer = "b".repeat(40);
const dayMs = 24 * 60 * 60_000;
let parts: WidgetParts;
let state: WidgetUpdates;
let now: number;
let newest: () => Promise<string>;
let hosts: string[];
let installed: string[];
let revoked: string[];
let reports: { key: string; problem: AlertProblem | null }[];
let checks: WidgetUpdateChecks;

beforeEach(() => {
  parts = widgetParts();
  state = new WidgetUpdates(join(parts.vaultPath, "..", "widget-updates.json"));
  now = 0;
  newest = () => Promise.resolve(newer);
  hosts = [...habitsApproval.hosts];
  installed = [];
  revoked = [];
  reports = [];
  const copies = {
    newestCommit: () => newest(),
    fetchNewest: () => newest(),
    readAt: (_address: unknown, _commit: string, path: string) =>
      Promise.resolve(
        path === "eva-widget.json"
          ? JSON.stringify({
              contract: 1,
              name: "Habits",
              size: "medium",
              inputs: [],
              hosts: hosts.map((url) => ({ url, why: "The widget reads it." })),
            })
          : path === "index.html"
            ? "<p></p>"
            : null,
      ),
    install: (_address: unknown, commit: string) => {
      installed.push(commit);
      return Promise.resolve();
    },
    serveFile: () => ({ status: 404 as const }),
  };
  const shared = { ...parts, copies, now: () => new Date(now) };
  const exclusive = <Result>(work: () => Result): Promise<Result> => Promise.resolve().then(work);
  checks = new WidgetUpdateChecks({
    ...shared,
    reviews: new WidgetReviews(shared),
    installs: new WidgetInstalls(shared),
    formats: new WidgetFormats({ ...shared, exclusive, record: null, isHub: () => false, notify: () => undefined }),
    updates: {
      state,
      ownMinutes: () => 5,
      report: (key, problem) => {
        reports.push({ key, problem });
      },
      dismiss: () => undefined,
      log: () => undefined,
    },
    revoke: (id) => {
      revoked.push(id);
    },
    syncFormats: () => Promise.resolve(),
    prunePreviews: () => undefined,
  });
});
afterEach(() => {
  parts.dispose();
});

test("installs an update that asks for nothing new, and ends the old tokens", async () => {
  await checks.checkUpdates();
  expect(installed).toEqual([newer]);
  expect(parts.approvals.get(habitsId)?.commit).toBe(newer);
  expect(revoked).toEqual([habitsId]);
  expect(checks.waitingOf(habitsId)).toBeNull();
});

test("an update with a new permission waits, and a refusal ends the wait for that commit", async () => {
  hosts.push("https://new.example.com");
  await checks.checkUpdates();
  expect(installed).toEqual([]);
  expect(checks.waitingOf(habitsId)?.permissions.join(" ")).toContain("https://new.example.com");
  expect(reports.at(-1)?.problem?.message).toContain("asks for new permissions");
  checks.refuseUpdate(habitsId);
  await checks.checkUpdates(true);
  expect(checks.waitingOf(habitsId)).toBeNull();
});

test("a check that fails for a day opens a problem, and a check that works closes it", async () => {
  newest = () => Promise.reject(new Error("no network"));
  await checks.checkUpdates();
  expect(checks.failureOf(habitsId)).toBe("no network");
  expect(reports).toEqual([]);
  now = dayMs;
  await checks.checkUpdates();
  expect(reports.at(-1)).toMatchObject({ key: `widget_check:${habitsId}`, problem: { level: "warn" } });
  newest = () => Promise.resolve(habitsApproval.commit);
  await checks.checkUpdates(true);
  expect(checks.failureOf(habitsId)).toBeNull();
  expect(reports.at(-1)).toEqual({ key: `widget_check:${habitsId}`, problem: null });
});
