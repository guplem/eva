import { describe, expect, test } from "bun:test";
import { approvalReasonTitle, approvalTitle } from "../../../../src/engines/pi/pi-approval-extension.ts";
import { answerDialog, extensionNotice } from "../../../../src/engines/pi/pi-dialogs.ts";
import { mcpNoticePrefix } from "../../../../src/engines/pi/pi-mcp-extension.ts";
import type { TurnRequest } from "../../../../src/shared/engine-port.ts";
import { FakePi, type PiRecord } from "../../../support/fake-pi.ts";
import { piRequest } from "./pi-request-support.ts";

test("extensionNotice reads only the notices of Eva's own extensions", () => {
  expect(extensionNotice({ method: "notify", message: `${mcpNoticePrefix}No server.` })).toBe("No server.");
  expect(extensionNotice({ method: "notify", message: "Another extension." })).toBeNull();
  expect(extensionNotice({ method: "confirm", message: `${mcpNoticePrefix}No server.` })).toBeNull();
});

describe("answerDialog", () => {
  /** What Eva sends for a dialog, once each pending answer is out. */
  async function answersTo(record: PiRecord, given: Partial<TurnRequest> = {}): Promise<unknown[]> {
    const fake = new FakePi([{ records: [] }]);
    answerDialog(fake.start(["pi"], { cwd: "/demo-vault", environment: {} }), piRequest(given), record);
    await Bun.sleep(0);
    return fake.runs[0]?.sent ?? [];
  }
  const approval = (toolName: string): PiRecord => ({
    id: "d1",
    method: "confirm",
    title: approvalTitle,
    message: JSON.stringify({ toolName, input: { path: "a.md" } }),
  });

  test("cancels the dialog of another extension, and leaves a record that is no dialog alone", async () => {
    expect(await answersTo({ id: "d1", method: "select", title: "Pick" })).toEqual([
      { type: "extension_ui_response", id: "d1", cancelled: true },
    ]);
    expect(await answersTo({ id: "d1", method: "setStatus" })).toEqual([]);
    expect(await answersTo({ method: "confirm", title: approvalTitle })).toEqual([]);
  });

  test("a model call gets no tool, and a Project chat asks nothing", async () => {
    const reply = (confirmed: boolean): unknown => ({ type: "extension_ui_response", id: "d1", confirmed });
    expect(await answersTo(approval("read"), { mode: "model-call" })).toEqual([reply(false)]);
    expect(await answersTo(approval("read"), { mode: "project" })).toEqual([reply(true)]);
  });

  test("a call that Eva cannot read has no reason to give", async () => {
    const record = { id: "d1", method: "editor", title: approvalReasonTitle, prefill: "{ not JSON" };
    expect(await answersTo(record)).toEqual([{ type: "extension_ui_response", id: "d1", value: "" }]);
  });
});
