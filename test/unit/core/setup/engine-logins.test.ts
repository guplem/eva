import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertCenter } from "../../../../src/core/alerts/alert-center.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { LiveSettings } from "../../../../src/core/settings/live-settings.ts";
import { EngineLogins, type EngineLoginsOptions } from "../../../../src/core/setup/engine-logins.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { idlePiLogin, type PiLogins, type PiLoginState } from "../../../../src/shared/pi-login.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-engine-logins-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

/** A pi login that is always in `state`, and keeps its calls. */
function piIn(state: PiLoginState, calls: string[] = []): PiLogins {
  return {
    providers: (place) => {
      calls.push(`providers in ${place.cwd}`);
      return Promise.resolve([]);
    },
    start: (_place, provider, method) => {
      calls.push(`start ${provider} ${method}`);
      return Promise.resolve(state);
    },
    answer: (text) => {
      calls.push(`answer ${text}`);
      return Promise.resolve(state);
    },
    state: () => state,
    stop: () => {
      calls.push("stop pi");
    },
    models: (place) => {
      calls.push(`models in ${place.cwd}`);
      return Promise.resolve([]);
    },
    logout: (_place, provider) => {
      calls.push(`logout ${provider}`);
      return Promise.resolve();
    },
  };
}

function make(overrides: Partial<EngineLoginsOptions> = {}): { logins: EngineLogins; alerts: AlertCenter } {
  const paths = homePaths(home);
  const redactor = new Redactor();
  const alerts = new AlertCenter({ now: () => new Date("2026-10-14T10:30:00Z"), redactor });
  const logins = new EngineLogins({
    piLogin: null,
    startTerminal: () => {
      throw new Error("no terminal");
    },
    claudeProgram: () => null,
    cwd: home,
    facts: { paths, processEnvironment: {} },
    live: new LiveSettings({
      paths,
      config: defaultConfig,
      secrets: {},
      redactor,
      readVaultRemote: () => Promise.resolve(null),
      engines: [],
    }),
    alerts,
    redact: (text) => text.replaceAll("example-key", "[redacted]"),
    ...overrides,
  });
  return { logins, alerts };
}

const expired = { level: "error", message: "The pi login expired.", resolvedMessage: "pi works again." } as const;

describe("EngineLogins", () => {
  test("an Eva with no pi login says so, and its state is idle", async () => {
    const { logins } = make();
    const error = await logins.startPi("example", "oauth").catch((caught: unknown) => caught);
    expect(isEvaError(error, "pi_login_failed")).toBe(true);
    expect(logins.piState()).toEqual(idlePiLogin);
    logins.stop();
  });

  test("a pi login that worked ends the alert of the expired one, and a waiting one keeps it", async () => {
    const waiting = make({ piLogin: piIn({ ...idlePiLogin, status: "waiting" }) });
    waiting.alerts.report("engine_login:pi", expired);
    await waiting.logins.startPi("example", "oauth");
    expect(waiting.alerts.openProblems()).toHaveLength(1);

    const done = make({ piLogin: piIn({ ...idlePiLogin, status: "done" }) });
    done.alerts.report("engine_login:pi", expired);
    await done.logins.answerPi("code");
    expect(done.alerts.openProblems()).toEqual([]);
  });

  test("the error and the progress of pi leave redacted", () => {
    const { logins } = make({
      piLogin: piIn({ ...idlePiLogin, status: "failed", error: "refused example-key", progress: "sent example-key" }),
    });
    expect(logins.piState()).toMatchObject({ error: "refused [redacted]", progress: "sent [redacted]" });
  });

  test("a stop ends the Claude login first, then the pi login", async () => {
    const calls: string[] = [];
    const url = "https://claude.com/cai/oauth/authorize?client_id=example-client&state=example-state";
    const screen = `${url}\r\nPaste code here if prompted >\r\n`;
    const { logins } = make({
      piLogin: piIn(idlePiLogin, calls),
      claudeProgram: () => "/bin/claude",
      startTerminal: () => ({
        output: () => screen,
        received: () => screen.length,
        onOutput: () => () => undefined,
        write: () => undefined,
        exited: new Promise(() => undefined),
        stop: () => {
          calls.push("stop claude");
        },
      }),
    });
    expect(await logins.startClaude()).toEqual({ url });
    logins.stop();
    expect(calls).toEqual(["stop claude", "stop pi"]);
  });

  test("pi runs in the folder of the instance", async () => {
    const calls: string[] = [];
    const { logins } = make({ piLogin: piIn(idlePiLogin, calls) });
    await logins.piProviders();
    await logins.piModels();
    await logins.logOutOfPi("example");
    logins.stop();
    expect(calls).toEqual([`providers in ${home}`, `models in ${home}`, "logout example", "stop pi"]);
  });
});
