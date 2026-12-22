import { expect, test } from "bun:test";
import { SyncState } from "../../../../src/core/vault/vault-sync-state.ts";

test("an update changes only its fields, and hides a secret in the error", () => {
  const state = new SyncState((text) => text.replace("token", "***"));
  state.update({ withheldFiles: [{ path: "a.key", reason: "secret" }] });
  expect(state.update({ status: "error", lastError: "a token" })).toEqual({
    status: "error",
    lastCommitAt: null,
    lastPushAt: null,
    lastError: "a ***",
    withheldFiles: [{ path: "a.key", reason: "secret" }],
  });
  expect(state.update({ status: "ok", lastError: null }).lastError).toBeNull();
});

test("a failed step reports every line of git's reason", () => {
  const state = new SyncState();
  expect(state.failStep("merge", { exitCode: 1, stdout: "", stderr: "error: overwrites\n\tPlan.md\n" })).toBe(false);
  expect(state.current).toMatchObject({ status: "error", lastError: "git merge failed: error: overwrites Plan.md" });
});
