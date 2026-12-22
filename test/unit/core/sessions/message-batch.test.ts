import { describe, expect, test } from "bun:test";
import { createBatch, redactReport, senderOf } from "../../../../src/core/sessions/message-batch.ts";
import type { ProjectReport } from "../../../../src/shared/project-report.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";
import { secret } from "../../../support/session-parts.ts";

const redactor = new Redactor();
redactor.addSecret(secret);
const report: ProjectReport = {
  projectId: "p",
  projectTitle: `Title ${secret}`,
  projectSessionId: "s",
  request: secret,
  clone: "clone-0",
  repositories: [
    { name: "example-app", branch: secret, pullRequest: 4 },
    { name: "example-api", branch: null, pullRequest: null },
  ],
  failed: false,
  result: `Done ${secret}`,
  resultCut: false,
};

describe("senderOf", () => {
  test("the person sent every message", () => {
    const batch = createBatch();
    batch.texts.push("one", "two");
    batch.messages.push({ text: "one", origin: "api" }, { text: "two", origin: "eva", fromPerson: true });
    expect(senderOf(batch, redactor)).toEqual({ fromEva: false, projectReports: [], personText: null });
  });

  test("a follow-up of the mode has no message, so Eva sent it", () => {
    const batch = createBatch();
    batch.texts.push("Fix the widget.");
    expect(senderOf(batch, redactor)).toEqual({ fromEva: true, projectReports: [], personText: null });
  });

  test("a mixed batch keeps the person's own words apart, without a secret", () => {
    const batch = createBatch();
    batch.texts.push("result", `mine ${secret}`);
    batch.messages.push(
      { text: "result", origin: "eva", projectReport: report },
      { text: `mine ${secret}`, origin: "api" },
    );
    const sender = senderOf(batch, redactor);
    expect(sender.fromEva).toBe(false);
    expect(sender.projectReports).toEqual([report]);
    expect(sender.personText).toStartWith("mine ");
    expect(sender.personText).not.toContain(secret);
  });

  test("a message alone keeps the stored sender of its turn", () => {
    const sender = { fromEva: true, projectReports: [report], personText: "kept" };
    const batch = createBatch();
    batch.texts.push("again");
    batch.messages.push({ text: "again", origin: "eva", sender });
    expect(senderOf(batch, redactor)).toBe(sender);
  });
});

test("redactReport hides a secret in each text and keeps the facts", () => {
  const redacted = redactReport(report, redactor);
  expect(JSON.stringify(redacted)).not.toContain(secret);
  expect(redacted.repositories.map((repository) => repository.pullRequest)).toEqual([4, null]);
  expect(redactReport({ ...report, clone: null }, redactor).clone).toBeNull();
});

test("a new batch settles when the queue resolves it", async () => {
  const batch = createBatch();
  batch.resolve();
  await batch.done;
  expect(batch.outcome).toEqual({ failure: null, stopped: false });
});
