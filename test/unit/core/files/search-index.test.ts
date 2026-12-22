import { describe, expect, test } from "bun:test";
import { SearchIndex } from "../../../../src/core/files/search-index.ts";
import type { AlertProblem } from "../../../../src/core/alerts/alert-center.ts";
import type { ProcessRunner } from "../../../../src/shared/process-runner.ts";

const runner = {} as ProcessRunner;

function indexOf(
  sync: Parameters<typeof build>[0],
  reports: [string, AlertProblem | null][],
  started: string[],
): SearchIndex {
  return build(sync, reports, started);
}

function build(
  sync: ConstructorParameters<typeof SearchIndex>[0]["sync"],
  reports: [string, AlertProblem | null][],
  started: string[],
): SearchIndex {
  return new SearchIndex({
    vaultPath: "/vault",
    ...(sync === undefined ? {} : { sync }),
    runner,
    gitEnvironment: {},
    alerts: { report: (key, problem) => reports.push([key, problem]) },
    inBackground: (what, task) => {
      started.push(what);
      void task();
    },
  });
}

describe("SearchIndex", () => {
  test("does nothing with no sync", () => {
    const started: string[] = [];
    indexOf(undefined, [], started).request();
    expect(started).toEqual([]);
  });

  test("reports a problem when the sync fails", async () => {
    const reports: [string, AlertProblem | null][] = [];
    const started: string[] = [];
    const index = indexOf(() => Promise.resolve({ kind: "failed", reason: "boom" }), reports, started);
    index.request();
    await Bun.sleep(10);
    expect(started).toEqual(["The Windows Search sync"]);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.[0]).toBe("windows_search");
    expect(reports[0]?.[1]).not.toBeNull();
  });
});
