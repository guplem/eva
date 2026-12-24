/** The time zone that Eva gives to her parts when the setting is empty or wrong (#1513). */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { FakeEngine } from "../../support/fake-engine.ts";
import { setClock, start, useEvaTestbed } from "../../support/eva-testbed.ts";

useEvaTestbed();

// The zone of this computer, so the test does not depend on it.
let machineZone: string | undefined;
beforeEach(() => {
  machineZone = process.env.TZ;
  process.env.TZ = "Asia/Tokyo";
});
afterEach(() => {
  if (machineZone === undefined) delete process.env.TZ;
  else process.env.TZ = machineZone;
});

describe("the time zone setting", () => {
  for (const [name, timeZone] of [
    ["empty", null],
    ["no real zone", "Europe/Nowhere"],
  ] as const) {
    test(`${name}: a backup, a project and a chat use the zone of this computer`, async () => {
      setClock(new Date("2026-07-14T16:30:00Z"));
      const engine = new FakeEngine();
      const instance = start(engine, { timeZone });
      const rules = instance.assistantRules;
      if (rules === null) throw new Error("The test vault has rules.");
      // 16:30 UTC is 01:30 of the next day in Tokyo.
      expect(rules.restoreDefault(rules.read().version, true).backup).toBe(".eva/assistant.backup-2026-07-15-0130.md");
      const project = await instance.projects.create({
        name: "Garden",
        description: "",
        status: "active",
        tags: [],
        drive: false,
        type: "general",
        repository: null,
      });
      expect(project.projectId).toBe("2026-07-15-0130-garden");
      const chat = instance.chats.createAssistant({ source: "web" });
      await instance.sessions.send(chat.id, "Hello");
      await instance.idle();
      expect(engine.requests[0]?.prompt).toContain("[Local time: 2026-07-15 01:30, Asia/Tokyo]");
    });
  }
});
