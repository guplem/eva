/** Tests of the runner of Eva's work inside the core (#1415). */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Alert } from "../../../src/core/alerts/alert-center.ts";
import { FakeEngine } from "../../support/fake-engine.ts";
import { useEvaTestbed, sandbox, start, vault, waitFor } from "../../support/eva-testbed.ts";

useEvaTestbed();

const thingPath = ".eva/Things/Check the mail.thing.md";

function writeEvaThing(): void {
  sandbox.write(vault, thingPath, "---\nid: mail\nmodel: haiku\n---\n\nCheck the mail.\n");
}

describe("Eva's work", () => {
  test("turned on, a round runs a Thing of Eva in a fresh chat with its model, and completes it", async () => {
    const engine = new FakeEngine((request) =>
      FakeEngine.answer(request, request.mode === "model-call" ? "FINISHED" : "Nothing new.\n[[quiet]]"),
    );
    writeEvaThing();
    const instance = start(engine, {}, { evaWork: true });
    instance.startBackgroundWork();
    await waitFor(() => readFileSync(join(vault, thingPath), "utf-8").includes("completionDates"));
    await instance.idle();
    const run = engine.requests.find((request) => request.mode !== "model-call");
    expect(run?.prompt).toContain("Check the mail.\n\n[A scheduled run.");
    expect(run?.model).toBe("haiku");
    // A quiet run leaves no chat behind.
    expect(instance.sessions.list()).toEqual([]);
  });

  test("by default, the runner runs no Thing", async () => {
    const engine = new FakeEngine();
    writeEvaThing();
    const instance = start(engine);
    instance.startBackgroundWork();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await instance.idle();
    expect(engine.requests).toEqual([]);
    expect(readFileSync(join(vault, thingPath), "utf-8")).not.toContain("completionDates");
  });
});

describe("a failed Thing of Eva", () => {
  test("it raises the alert of Eva's work, and stays not completed", async () => {
    writeEvaThing();
    const instance = start(
      new FakeEngine(() => [{ kind: "turn_failed", reason: "You hit the usage limit." }]),
      {},
      { evaWork: true },
    );
    const alerts: Alert[] = [];
    instance.onAlert((alert) => {
      alerts.push(alert);
    });
    instance.startBackgroundWork();
    await waitFor(() => alerts.some((alert) => alert.key === "eva_work:mail"));
    await instance.idle();
    expect(alerts.find((alert) => alert.key === "eva_work:mail")?.message).toBe(
      'Eva\'s work "Check the mail" failed: You hit the usage limit. The next round tries again. Send /logs to see more.',
    );
    expect(readFileSync(join(vault, thingPath), "utf-8")).not.toContain("completionDates");
  });
});
