import { describe, expect, test } from "bun:test";
import { AlertCenter } from "../../../../src/core/alerts/alert-center.ts";
import { EngineUpdates } from "../../../../src/core/updates/engine-updates.ts";
import { backgroundRunner } from "../../../../src/shared/background.ts";

interface Harness {
  readonly updates: EngineUpdates;
  readonly alerts: AlertCenter;
  readonly setIdle: (idle: boolean) => void;
}

/** A `claude update` that fails with a text that holds a token. */
function harness(executable: string | null = "/opt/claude"): Harness {
  const now = (): Date => new Date("2026-10-17T10:00:00Z");
  const alerts = new AlertCenter({ now });
  let idle = true;
  const updates = new EngineUpdates({
    executable,
    runner: {
      run: (command) =>
        Promise.resolve(
          command[1] === "update"
            ? { exitCode: 1, stdout: "", stderr: "refused token-value\n" }
            : { exitCode: 0, stdout: "2.1.0\n", stderr: "" },
        ),
    },
    environment: {},
    isIdle: () => idle,
    now,
    alerts,
    redact: (text) => text.replaceAll("token-value", "[redacted]"),
    inBackground: backgroundRunner(undefined),
  });
  return {
    updates,
    alerts,
    setIdle: (value) => {
      idle = value;
    },
  };
}

/** The update runs apart, so the test waits for its end. */
async function finished(updates: EngineUpdates): Promise<void> {
  while (updates.status()?.last === null) await Bun.sleep(1);
  await Bun.sleep(1);
}

describe("EngineUpdates", () => {
  test("does nothing with no claude program", () => {
    const { updates } = harness(null);
    updates.tick();
    expect(updates.updateNow()).toBeNull();
    expect(updates.status()).toBeNull();
    expect(updates.phase).toBeNull();
  });

  test("answers at once, then reports a failure with no secret in its detail", async () => {
    const { updates, alerts } = harness();
    expect(updates.updateNow()?.phase).toBe("updating");
    await finished(updates);
    expect(updates.phase).toBe("idle");
    expect(updates.status()?.last?.outcome).toBe("failed");
    expect(updates.status()?.last?.detail).toContain("refused [redacted]");
    expect(alerts.openProblems()).toHaveLength(1);
  });

  test("a tick that runs nothing does not report the old failure again", async () => {
    const { updates, alerts } = harness();
    updates.updateNow();
    await finished(updates);
    alerts.dismiss("engine_update");
    updates.tick();
    await Bun.sleep(1);
    expect(alerts.openProblems()).toEqual([]);
  });

  test("an update that waits runs at a tick when Eva is idle", async () => {
    const { updates, alerts, setIdle } = harness();
    setIdle(false);
    updates.updateNow();
    updates.tick();
    expect(updates.phase).toBe("waiting_for_idle");
    expect(alerts.openProblems()).toEqual([]);
    setIdle(true);
    updates.tick();
    await finished(updates);
    expect(alerts.openProblems()).toHaveLength(1);
  });
});
