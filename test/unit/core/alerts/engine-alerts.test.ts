import { describe, expect, test } from "bun:test";
import { AlertCenter, type Alert } from "../../../../src/core/alerts/alert-center.ts";
import { EngineAlerts } from "../../../../src/core/alerts/engine-alerts.ts";
import { defaultConfig } from "../../../../src/core/settings/home.ts";
import { claudeProviderPresets } from "../../../../src/shared/claude-provider.ts";
import type { EngineName } from "../../../../src/shared/engine-port.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";

type LoginEvent = Extract<SessionEvent, { kind: "turn_failed" | "turn_finished" }>;

function make(
  options: {
    engineNames?: readonly EngineName[];
    locate?: (engine: EngineName) => string | null;
    defaultEngine?: EngineName;
    chatEngine?: EngineName;
    providerKey?: string;
  } = {},
): { alerts: AlertCenter; heard: Alert[]; engineAlerts: EngineAlerts } {
  const alerts = new AlertCenter({ now: () => new Date("2026-10-17T10:00:00Z") });
  const heard: Alert[] = [];
  alerts.onAlert((alert) => {
    heard.push(alert);
  });
  const startEngines = {
    ...defaultConfig.engines,
    default: options.defaultEngine ?? "claude-code",
    claudeCode: {
      ...defaultConfig.engines.claudeCode,
      provider: options.providerKey === undefined ? null : (claudeProviderPresets[0]?.provider ?? null),
    },
  };
  const engineAlerts = new EngineAlerts({
    alerts,
    sessions: { list: () => [{ id: "s1", engine: options.chatEngine ?? "claude-code" }] },
    startEngines,
    startSecrets: options.providerKey === undefined ? {} : { claudeProviderKey: options.providerKey },
    engineNames: options.engineNames ?? [],
    ...(options.locate === undefined ? {} : { locateEngine: options.locate }),
    platform: "linux",
  });
  return { alerts, heard, engineAlerts };
}

const failed = (sessionId: string, loginExpired: boolean): LoginEvent => ({
  kind: "turn_failed",
  sessionId,
  seq: 1,
  at: "2026-10-17T10:00:00Z",
  reason: "x",
  ...(loginExpired ? { loginExpired: true as const } : {}),
});

const finished: LoginEvent = {
  kind: "turn_finished",
  sessionId: "s1",
  seq: 2,
  at: "2026-10-17T10:00:00Z",
  engineSessionId: "e1",
  lastMessageId: null,
  usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  costUsd: null,
  contextTokens: null,
  contextWindow: null,
  model: null,
};

describe("EngineAlerts", () => {
  test("noticeDefault raises a problem while the default engine has no program, and clears it", () => {
    let program: string | null = null;
    const { heard, engineAlerts, alerts } = make({ locate: () => program });
    engineAlerts.noticeDefault();
    expect(heard.map((alert) => alert.key)).toEqual(["default_engine"]);
    expect(alerts.openAlerts().map((alert) => alert.key)).toEqual(["default_engine"]);
    // An install since the start asks for a restart instead.
    program = "/usr/bin/claude";
    engineAlerts.noticeDefault();
    expect(alerts.openAlerts().map((alert) => alert.key)).toEqual(["default_engine_restart"]);
  });

  test("a loaded default engine has no problem", () => {
    const { engineAlerts, alerts } = make({ engineNames: ["claude-code"] });
    engineAlerts.noticeDefault();
    expect(alerts.openAlerts()).toEqual([]);
  });

  test("an expired login of a turn raises the login problem, and a finished turn clears it", () => {
    const { engineAlerts, alerts } = make();
    engineAlerts.reportLogin(failed("s1", true));
    expect(alerts.openAlerts().map((alert) => alert.key)).toEqual(["engine_login:claude-code"]);
    engineAlerts.reportLogin(finished);
    expect(alerts.openAlerts()).toEqual([]);
  });

  test("another failure, and a chat that is gone, say nothing about the login", () => {
    const { engineAlerts, alerts } = make();
    engineAlerts.reportLogin(failed("s1", false));
    engineAlerts.reportLogin(failed("deleted", true));
    expect(alerts.openAlerts()).toEqual([]);
  });

  test("a provider key of the start changes the text of the login problem", () => {
    const plain = make();
    plain.engineAlerts.reportLogin(failed("s1", true));
    const provider = make({ providerKey: "key" });
    provider.engineAlerts.reportLogin(failed("s1", true));
    expect(provider.heard[0]?.message).not.toBe(plain.heard[0]?.message);
  });
});
