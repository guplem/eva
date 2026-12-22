/** Tests of the runner of Eva's work inside the core (#1415, #1417). */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Alert } from "../../../src/core/alerts/alert-center.ts";
import type { ThingsChangedEvent } from "../../../src/core/things/things-changed.ts";
import { FakeEngine } from "../../support/fake-engine.ts";
import { useEvaTestbed, sandbox, start, vault, waitFor } from "../../support/eva-testbed.ts";

useEvaTestbed();

const thingPath = ".eva/Things/Check the mail.thing.md";

function writeEvaThing(header = ""): void {
  sandbox.write(vault, thingPath, `---\nid: mail\nmodel: haiku\n${header}---\n\nCheck the mail.\n`);
}

describe("Eva's work", () => {
  test("a round runs a Thing of Eva in a fresh chat with its model, and completes it", async () => {
    const engine = new FakeEngine((request) =>
      FakeEngine.answer(request, request.mode === "model-call" ? "FINISHED" : "Nothing new.\n[[quiet]]"),
    );
    writeEvaThing();
    const instance = start(engine);
    instance.startBackgroundWork();
    await waitFor(() => readFileSync(join(vault, thingPath), "utf-8").includes("completionDates"));
    await instance.idle();
    const run = engine.requests.find((request) => request.mode !== "model-call");
    expect(run?.prompt).toContain("Check the mail.\n\n[A run of Eva's own work.");
    expect(run?.model).toBe("haiku");
    // A quiet run leaves no chat behind.
    expect(instance.sessions.list()).toEqual([]);
  });

  test("a Thing of Eva that is turned off never runs", async () => {
    const engine = new FakeEngine();
    writeEvaThing("enabled: false\n");
    const instance = start(engine);
    instance.startBackgroundWork();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await instance.idle();
    expect(engine.requests).toEqual([]);
    expect(readFileSync(join(vault, thingPath), "utf-8")).not.toContain("completionDates");
  });

  test("a satellite runs no Thing of Eva", async () => {
    const engine = new FakeEngine();
    writeEvaThing();
    sandbox.write(vault, ".eva/hub.json", JSON.stringify({ machine: "other-pc", since: "" }));
    const instance = start(engine, { machineName: "example-pc" });
    instance.startBackgroundWork();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await instance.idle();
    expect(engine.requests).toEqual([]);
  });
});

describe("a failed Thing of Eva", () => {
  test("it raises the alert of Eva's work, and stays not completed", async () => {
    writeEvaThing();
    const instance = start(new FakeEngine(() => [{ kind: "turn_failed", reason: "You hit the usage limit." }]));
    const alerts: Alert[] = [];
    instance.problems.onAlert((alert) => {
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

describe("the Things of Eva from a front end (#1417)", () => {
  test("a page lists, shows and changes Eva's work, and hears each change", async () => {
    writeEvaThing("startDate: 2099-01-01\n");
    const instance = start(new FakeEngine());
    const heard: ThingsChangedEvent[] = [];
    instance.things.onChanged((event) => heard.push(event));
    expect(instance.things.list(".eva/Things", false, "eva").things.map((thing) => thing.evaWork)).toEqual([
      { model: "haiku", enabled: true, text: null, file: null, standard: null, standardEdited: false },
    ]);
    const changed = await instance.things.change({
      owner: "eva",
      action: "edit",
      reference: "mail",
      form: { enabled: false, text: "The mail check is off." },
    });
    expect(changed.thing.evaWork).toEqual({
      model: "haiku",
      enabled: false,
      text: "The mail check is off.",
      file: null,
      standard: null,
      standardEdited: false,
    });
    expect(instance.things.details("mail", "eva").thing.evaWork?.enabled).toBe(false);
    await waitFor(() => heard.length > 0);
    // The person's Things never hold Eva's work.
    expect(() => instance.things.details("mail")).toThrow();
  });

  test("a change of Eva's work by eva things tells each page", async () => {
    writeEvaThing("startDate: 2099-01-01\n");
    const instance = start(new FakeEngine());
    const heard: ThingsChangedEvent[] = [];
    instance.things.onChanged((event) => heard.push(event));
    instance.things.reportChanged({ paths: [thingPath] });
    await waitFor(() => heard.length === 1);
  });
});
