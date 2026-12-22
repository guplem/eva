/**
 * Contract tests for the pi adapter on records captured from pi 0.73.1 against a fake model
 * server (test/fixtures/pi/). A live run with a real login is issue #59.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PiEngine } from "../../../../src/engines/pi/pi-adapter.ts";
import { mcpNoticePrefix } from "../../../../src/engines/pi/pi-mcp-extension.ts";
import type { PiProcessStarter } from "../../../../src/engines/pi/pi-process.ts";
import type { EngineEventPayload } from "../../../../src/shared/events.ts";
import { deafPi, FakePi, loadPiFixture } from "../../../support/fake-pi.ts";
import { request, engine, drain, folder, usePiFolder } from "./pi-adapter-support.ts";

usePiFolder();

describe("PiEngine", () => {
  test("a dialog from another extension is cancelled, and a notice needs no answer", async () => {
    const records = loadPiFixture("approval-allowed").map((record) =>
      record["type"] === "extension_ui_request" ? { ...record, method: "select", title: "Pick one" } : record,
    );
    records.splice(1, 0, { type: "extension_ui_request", id: "n1", method: "notify", message: "hi" });
    const fake = new FakePi([{ records }]);
    const events = await drain(engine(fake).runTurn(request()));
    const answers = fake.runs[0]?.sent.filter((record) => record["type"] === "extension_ui_response");
    expect(answers).toEqual([{ type: "extension_ui_response", id: expect.any(String) as string, cancelled: true }]);
    // Only the MCP bridge's own lines reach the person.
    expect(events.map((event) => event.kind)).not.toContain("notice");
  });

  test("a problem line of the MCP bridge becomes a notice, and the turn goes on", async () => {
    const records = loadPiFixture("plain");
    const line = 'Eva could not start the MCP server "google": spawn uvx ENOENT';
    records.splice(1, 0, {
      type: "extension_ui_request",
      id: "n1",
      method: "notify",
      message: `${mcpNoticePrefix}${line}`,
      notifyType: "error",
    });
    const fake = new FakePi([{ records }]);
    const events = await drain(engine(fake).runTurn(request()));
    expect(events[0]).toEqual({ kind: "notice", text: line });
    expect(events.at(-1)?.kind).toBe("turn_finished");
    expect(fake.runs[0]?.sent.filter((record) => record["type"] === "extension_ui_response")).toEqual([]);
  });

  test("a broken approval message is read as an unknown local tool", async () => {
    const records = loadPiFixture("approval-allowed").map((record) =>
      record["type"] === "extension_ui_request" ? { ...record, message: "not json" } : record,
    );
    const fake = new FakePi([{ records }]);
    await drain(engine(fake).runTurn(request()));
    expect(fake.runs[0]?.sent[1]).toMatchObject({ type: "extension_ui_response", confirmed: true });
  });

  test("a retried 500 that fails again ends the turn once, with pi's error (lesson 47)", async () => {
    const fake = new FakePi([{ records: loadPiFixture("error-500") }]);
    const events = await drain(engine(fake).runTurn(request()));
    const ends = events.filter((event) => event.kind === "turn_finished" || event.kind === "turn_failed");
    expect(ends).toEqual([{ kind: "turn_failed", reason: "500 fake upstream exploded" }]);
    expect(fake.runs[0]?.sent.filter((record) => record["type"] === "get_state")).toHaveLength(2);
  });

  test("a 401 is not retried and fails the turn", async () => {
    const ready = { records: [{ status: "ready", provider: "fake", authType: "api_key" }], oneShot: true };
    const fake = new FakePi([{ records: loadPiFixture("error-401") }, ready]);
    const events = await drain(engine(fake).runTurn(request()));
    expect(events.at(-1)).toMatchObject({ kind: "turn_failed", reason: expect.stringContaining("401") as string });
    expect(events.at(-1)).not.toHaveProperty("loginExpired");
  });

  test("a failed turn whose provider has no working login says so, as a Claude Code chat does (#815)", async () => {
    const missing = {
      records: [{ status: "not_ready", provider: "fake", reason: "credentials_not_configured" }],
      oneShot: true,
    };
    const fake = new FakePi([{ records: loadPiFixture("error-401") }, missing]);
    const events = await drain(
      engine(fake).runTurn(request({ environment: { PI_CODING_AGENT_DIR: "/eva/pi-agent" } })),
    );
    expect(events.at(-1)).toEqual({
      kind: "turn_failed",
      reason: 'The pi login of "fake" expired or is missing. Log in again in Settings, AI engines, pi.',
      loginExpired: true,
    });
    expect(fake.runs[1]?.command).toEqual(["pi", "auth", "check", "--provider", "fake", "--json"]);
    expect(fake.runs[1]?.environment).toEqual({ PI_CODING_AGENT_DIR: "/eva/pi-agent" });
  });

  test("a pi that dies with no answer checks the login of the tier's model", async () => {
    const missing = {
      records: [{ status: "not_ready", provider: "openai", reason: "credentials_not_configured" }],
      oneShot: true,
    };
    const fake = new FakePi([
      { records: [{ type: "agent_start" }], stderr: "No API key for provider openai\n" },
      missing,
    ]);
    const events = await drain(
      engine(fake, { models: { opus: "openai/gpt-5", sonnet: null, haiku: null } }).runTurn(request()),
    );
    expect(fake.runs[1]?.command).toEqual(["pi", "auth", "check", "--model", "openai/gpt-5", "--json"]);
    expect(events.at(-1)).toMatchObject({ loginExpired: true });
  });

  test("a good turn and a failed model call run no check", async () => {
    const good = new FakePi([{ records: loadPiFixture("plain") }]);
    await drain(engine(good).runTurn(request()));
    expect(good.runs).toHaveLength(1);
    const call = new FakePi([{ records: loadPiFixture("error-401") }]);
    await drain(engine(call).runTurn(request({ mode: "model-call" })));
    expect(call.runs).toHaveLength(1);
  });

  test("a check that never answers counts as a working login, and pi gets time to close", async () => {
    const stuck = deafPi();
    let runs = 0;
    const fake = new FakePi([{ records: loadPiFixture("error-401") }]);
    const start: PiProcessStarter = (command, options) => {
      runs += 1;
      return runs === 1 ? fake.start(command, options) : stuck.start(command, options);
    };
    const events = await drain(engine(fake, { start, loginCheckMs: 20, closeTimeoutMs: 7 }).runTurn(request()));
    expect(events.at(-1)).toMatchObject({ kind: "turn_failed", reason: expect.stringContaining("401") as string });
    expect(stuck.closeTimeouts).toEqual([7]);
  });

  test("a stopped turn, or a provider that pi does not know, checks nothing more", async () => {
    const unknown = {
      records: [{ status: "not_ready", provider: "fake", reason: "provider_not_found" }],
      oneShot: true,
    };
    const fake = new FakePi([{ records: loadPiFixture("error-401") }, unknown]);
    expect((await drain(engine(fake).runTurn(request()))).at(-1)).not.toHaveProperty("loginExpired");
    const aborted = new FakePi([{ records: loadPiFixture("abort") }]);
    const controller = new AbortController();
    controller.abort();
    await drain(engine(aborted).runTurn(request({ signal: controller.signal })));
    expect(aborted.runs).toHaveLength(1);
  });

  test("a stop sends abort to pi, and the aborted answer fails the turn", async () => {
    const controller = new AbortController();
    const fake = new FakePi([{ records: loadPiFixture("abort") }]);
    const events: EngineEventPayload[] = [];
    for await (const event of engine(fake).runTurn(request({ signal: controller.signal }))) {
      events.push(event);
      controller.abort();
    }
    expect(fake.runs[0]?.sent).toContainEqual({ type: "abort" });
    expect(events.at(-1)).toEqual({ kind: "turn_failed", reason: "The turn was stopped." });
  });

  test("a stop before pi's run starts is sent again when the run starts", async () => {
    const controller = new AbortController();
    controller.abort();
    const fake = new FakePi([{ records: loadPiFixture("abort") }]);
    const events = await drain(engine(fake).runTurn(request({ signal: controller.signal })));
    expect(fake.runs[0]?.sent.filter((record) => record["type"] === "abort")).toHaveLength(2);
    expect(events.at(-1)).toEqual({ kind: "turn_failed", reason: "The turn was stopped." });
  });

  test("a stop on a pi that ignores the abort stops the process after a grace time", async () => {
    const deaf = deafPi();
    const controller = new AbortController();
    const turn = drain(
      engine(new FakePi([]), { start: deaf.start, stopGraceMs: 20 }).runTurn(request({ signal: controller.signal })),
    );
    await Bun.sleep(10);
    controller.abort();
    expect(await turn).toEqual([{ kind: "turn_failed", reason: "The turn was stopped." }]);
    expect(deaf.sent).toContainEqual({ type: "abort" });
    expect(deaf.closeTimeouts[0]).toBe(0);
  });

  test("a close that fails still ends the turn with one event", async () => {
    const deaf = deafPi();
    const failingClose: PiProcessStarter = (command, options) => {
      const pi = deaf.start(command, options);
      return {
        send: (record) => {
          pi.send(record);
        },
        records: pi.records,
        close: async (timeoutMs) => {
          await pi.close(timeoutMs);
          throw new Error("taskkill failed");
        },
        stderrTail: () => pi.stderrTail(),
      };
    };
    const controller = new AbortController();
    controller.abort();
    const events = await drain(
      engine(new FakePi([]), { start: failingClose, stopGraceMs: 20 }).runTurn(request({ signal: controller.signal })),
    );
    expect(events).toEqual([{ kind: "turn_failed", reason: "The turn was stopped." }]);
  });

  test("a caller that leaves the stream early still stops pi", async () => {
    const deaf = deafPi({ deltas: 20 });
    for await (const event of engine(new FakePi([]), { start: deaf.start }).runTurn(request())) {
      if (event.kind === "text_delta") break;
    }
    expect(deaf.closeTimeouts).toEqual([0]);
  });

  test("a stopped turn that pi ends in time leaves no stop timer behind", async () => {
    const controller = new AbortController();
    const fake = new FakePi([{ records: loadPiFixture("abort") }]);
    const closeTimeouts: number[] = [];
    const counted: PiProcessStarter = (command, options) => {
      const pi = fake.start(command, options);
      return {
        send: (record) => {
          pi.send(record);
        },
        records: pi.records,
        close: (timeoutMs) => {
          closeTimeouts.push(timeoutMs);
          return pi.close(timeoutMs);
        },
        stderrTail: () => pi.stderrTail(),
      };
    };
    for await (const _event of engine(fake, { start: counted, stopGraceMs: 20, closeTimeoutMs: 7 }).runTurn(
      request({ signal: controller.signal }),
    )) {
      controller.abort();
    }
    await Bun.sleep(60);
    expect(closeTimeouts).toEqual([7]);
  });

  test("a refused prompt, a dead process and a failed start each end the turn once", async () => {
    const refused = new FakePi([
      { records: [{ type: "response", command: "prompt", success: false, error: "Agent is already processing." }] },
    ]);
    expect(await drain(engine(refused).runTurn(request()))).toEqual([
      { kind: "turn_failed", reason: "Agent is already processing." },
    ]);
    const dead = new FakePi([{ records: [{ type: "agent_start" }], stderr: "No API key for provider openai\n" }]);
    expect(await drain(engine(dead).runTurn(request()))).toEqual([
      { kind: "turn_failed", reason: "pi stopped before the turn ended. No API key for provider openai" },
    ]);
    const missing = new PiEngine({
      command: ["pi"],
      workFolder: join(folder, "pi"),
      models: { opus: null, sonnet: null, haiku: null },
      start: () => {
        throw new Error("pi is not installed");
      },
    });
    expect(await drain(missing.runTurn(request()))).toEqual([
      { kind: "turn_failed", reason: "pi could not start: pi is not installed" },
    ]);
    const google = { command: "uvx", args: [], environment: { SECRET: "s" } };
    await drain(missing.runTurn(request({ mcpServers: { google } })));
    expect(readdirSync(join(folder, "pi", "mcp-servers"))).toEqual([]);
    // A specs file that cannot be written fails the turn once, like a pi that cannot start.
    rmSync(join(folder, "pi", "mcp-servers"), { recursive: true });
    writeFileSync(join(folder, "pi", "mcp-servers"), "not a folder");
    const blocked = await drain(engine(new FakePi([])).runTurn(request({ mcpServers: { google } })));
    expect(blocked).toHaveLength(1);
    expect(blocked[0]?.kind).toBe("turn_failed");
    expect(JSON.stringify(blocked[0])).toContain("Eva could not write the MCP server list");
  });
});
