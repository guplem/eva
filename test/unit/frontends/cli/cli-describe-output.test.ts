import { defaultLifePlaces } from "../../../../src/shared/life-places.ts";
import { describe, expect, test } from "bun:test";
import type { EvaStatus } from "../../../../src/core/eva-status.ts";
import {
  describeLogEntries,
  describeRemoteAccess,
  describeRole,
  describeEngineUpdate,
  describeStatusLines,
  statusText,
  describeToolVersions,
  describeSync,
  describeRelease,
  describeUpdate,
  downloadShare,
  describeUpdateWithHint,
  majorUpdateWarning,
  heldBackLines,
  refusalOf,
  startHint,
} from "../../../../src/frontends/cli/client.ts";
import type { UpdateStatus } from "../../../../src/core/updates/updater.ts";

describe("refusalOf", () => {
  test("keeps Eva's message and code, and names the status of an answer that is not hers", async () => {
    const coded = await refusalOf(
      Response.json({ error: "No such project.", code: "project_not_found" }, { status: 404 }),
    );
    expect([coded.code, coded.message]).toEqual(["project_not_found", "No such project."]);
    const plain = await refusalOf(Response.json({ error: "This Eva has no update channel." }, { status: 409 }));
    expect([plain.code, plain.message]).toEqual(["request_failed", "This Eva has no update channel."]);
    const page = await refusalOf(new Response(`<html>${"x".repeat(300)}</html>`, { status: 502 }));
    expect(page.code).toBe("request_failed");
    expect(page.message).toStartWith("Eva answered 502: <html>");
    expect(page.message).toEndWith(`\n${startHint}`);
    expect(page.message.length).toBeLessThan(270);
    const other = await refusalOf(Response.json({ message: "Bad" }, { status: 500 }));
    expect(other.message).toBe(`Eva answered 500: {"message":"Bad"}\n${startHint}`);
  });

  test("keeps the status and the start hint for a 401 or a 404 with no code: another program may answer", async () => {
    // Another Eva on the same port refuses this token; another program has no such path.
    const token = await refusalOf(Response.json({ error: "A valid token is required." }, { status: 401 }));
    expect(token.message).toBe(`Eva answered 401: A valid token is required.\n${startHint}`);
    const path = await refusalOf(Response.json({ error: "Not found." }, { status: 404 }));
    expect(path.message).toBe(`Eva answered 404: Not found.\n${startHint}`);
  });
});

describe("heldBackLines (lesson 26)", () => {
  test("names the files that the sync keeps out, with the reason, and says nothing when there are none", () => {
    expect(heldBackLines([])).toEqual([]);
    expect(
      heldBackLines([
        { path: "Notes/keys.md", reason: "secret" },
        { path: ".env", reason: "secret" },
        { path: "Media/video.mp4", reason: "too_large" },
      ]),
    ).toEqual([
      "Held back from the vault, as they look like secrets: Notes/keys.md, .env",
      "Held back from the vault, as they are over 50 MB: Media/video.mp4",
    ]);
  });
});

describe("describeEngineUpdate", () => {
  const result = { before: "2.1.0", after: "2.2.0", detail: null, at: "2026-10-17T10:00:00Z" };

  test("each state of the engine update reads as one line", () => {
    expect(describeEngineUpdate({ phase: "idle", last: null })).toBe("Claude Code: no update has run yet");
    expect(describeEngineUpdate({ phase: "waiting_for_idle", last: null })).toBe(
      "Claude Code: the update starts when the running chats and Eva's own update end",
    );
    expect(describeEngineUpdate({ phase: "updating", last: null })).toBe("Claude Code: updating…");
    expect(describeEngineUpdate({ phase: "idle", last: { ...result, outcome: "updated" } })).toBe(
      "Claude Code: updated from 2.1.0 to 2.2.0; the next turn uses it",
    );
    expect(
      describeEngineUpdate({ phase: "idle", last: { ...result, after: result.before, outcome: "up_to_date" } }),
    ).toBe("Claude Code: 2.1.0 is the latest");
  });

  test("a failed update says why", () => {
    expect(describeEngineUpdate({ phase: "idle", last: { ...result, outcome: "failed", detail: "No network." } })).toBe(
      "Claude Code: the update failed: No network.",
    );
    expect(describeEngineUpdate({ phase: "idle", last: { ...result, outcome: "failed" } })).toBe(
      "Claude Code: the update failed: unknown reason.",
    );
  });
});

describe("downloadShare", () => {
  test("is the share of the bytes, between 0 and 1, or null when the total is unknown", () => {
    expect(downloadShare({ receivedBytes: 25, totalBytes: 100 })).toBe(0.25);
    expect(downloadShare({ receivedBytes: 150, totalBytes: 100 })).toBe(1);
    expect(downloadShare({ receivedBytes: 5, totalBytes: null })).toBeNull();
    expect(downloadShare({ receivedBytes: 5, totalBytes: 0 })).toBeNull();
    expect(downloadShare(null)).toBeNull();
    expect(downloadShare(undefined)).toBeNull();
  });
});

describe("describeUpdate and describeSync", () => {
  const base: UpdateStatus = {
    kind: "source",
    frequency: "daily",
    install: "minor",
    target: null,
    heldBack: null,
    releases: [],
    phase: "idle",
    current: "aaa1111",
    latest: "aaa1111",
    available: false,
    lastCheckAt: "2026-10-17T10:00:00.000Z",
    lastError: null,
    failedStep: null,
    failingSince: null,
    download: null,
  };

  test("a failed install never reads as a failed check", () => {
    expect(describeUpdate({ ...base, lastError: "bun install failed", failedStep: "install" })).toBe(
      "Updates: checks daily; the last install failed: bun install failed",
    );
  });

  test("each state of the updates reads as one line", () => {
    expect(describeUpdate(base)).toBe("Updates: aaa1111 is the latest; checks daily");
    expect(describeUpdate({ ...base, latest: "bbb2222", available: true, frequency: "off" })).toBe(
      "Updates: bbb2222 is available (this is aaa1111); automatic updates off",
    );
    expect(describeUpdate({ ...base, current: null, latest: null })).toBe("Updates: checks daily; not checked yet");
    expect(describeUpdate({ ...base, lastError: "offline", failedStep: "check" })).toBe(
      "Updates: checks daily; the last check failed: offline",
    );
    expect(describeUpdate({ ...base, latest: "bbb2222", phase: "waiting_for_idle" })).toBe(
      "Updates: bbb2222 installs when the running chats end",
    );
    expect(describeUpdate({ ...base, latest: "bbb2222", phase: "updating" })).toBe("Updates: installing bbb2222");
    expect(
      describeUpdate({
        ...base,
        latest: "bbb2222",
        phase: "updating",
        download: { receivedBytes: 42, totalBytes: 100 },
      }),
    ).toBe("Updates: installing bbb2222 (42% downloaded)");
    // An older Eva sends no download.
    const { download: _download, ...older } = base;
    expect(describeUpdate({ ...older, latest: "bbb2222", phase: "updating" } as UpdateStatus)).toBe(
      "Updates: installing bbb2222",
    );
    expect(describeUpdate({ ...base, latest: "bbb2222", phase: "restarting" })).toBe(
      "Updates: bbb2222 is installed; Eva restarts when no chat runs",
    );
  });

  test("a release, the policy's pick and a held-back version each read clearly", () => {
    const release = { ...base, kind: "executable" as const, current: "1.2.0", latest: "2.0.0" };
    expect(describeUpdate({ ...release, available: true, target: "1.3.0", heldBack: "2.0.0" })).toBe(
      "Updates: 1.3.0 is available (this is 1.2.0); 2.0.0 is held back by the update policy (minor); checks daily",
    );
    expect(describeUpdate({ ...release, heldBack: "2.0.0", install: "patch" })).toBe(
      "Updates: this is 1.2.0; 2.0.0 is held back by the update policy (patch); checks daily",
    );
    expect(describeUpdate({ ...release, target: "1.3.0", phase: "waiting_for_idle" })).toBe(
      "Updates: 1.3.0 installs when the running chats end",
    );
  });

  test("a chosen release reads as the jump, with a warning for a major one", () => {
    const release = {
      ...base,
      kind: "executable" as const,
      current: "1.2.0",
      releases: [
        {
          version: "2.0.0",
          notes: "",
          level: "major" as const,
          summary: "Breaking changes:\n• feat!: x (2.0.0)",
          headline: "X.",
          publishedAt: null,
        },
        {
          version: "1.3.0",
          notes: "",
          level: "minor" as const,
          summary: "New features:\n• feat: y (1.3.0)",
          headline: "Y.",
          publishedAt: null,
        },
      ],
    };
    expect(describeRelease(release, "2.0.0")).toBe(
      `Eva 1.2.0 → 2.0.0\n\n${majorUpdateWarning}\n\nBreaking changes:\n• feat!: x (2.0.0)`,
    );
    expect(describeRelease(release, "1.3.0")).toBe("Eva 1.2.0 → 1.3.0\n\nNew features:\n• feat: y (1.3.0)");
    expect(describeRelease(release, "0.9.0")).toBeNull();
    // Below the policy pick, the next check after the restart moves Eva on again.
    expect(describeRelease({ ...release, install: "major", target: "2.0.0" }, "1.3.0")).toEndWith(
      "The update policy (major) installs 2.0.0 after the restart. To stay on 1.3.0, change the policy first.",
    );
  });

  test("in a terminal, a held-back version comes with the command that installs it", () => {
    expect(describeUpdateWithHint({ ...base, heldBack: "2.0.0" })).toEndWith("Run `eva update 2.0.0` to install it.");
    expect(describeUpdateWithHint(base)).toBe(describeUpdate(base));
  });

  test("the sync line names the reason of a problem", () => {
    const state = { status: "ok" as const, lastCommitAt: null, lastPushAt: null, lastError: null, withheldFiles: [] };
    expect(describeSync(state)).toBe("Vault sync: ok");
    expect(describeSync({ ...state, status: "offline", lastError: "Could not reach the remote." })).toBe(
      "Vault sync: offline (Could not reach the remote.)",
    );
  });
});

describe("describeStatusLines", () => {
  const status: EvaStatus = {
    version: "1.2.3",
    vaultPath: "/vault",
    role: "hub",
    machine: "server",
    hub: "server",
    vaultSync: { status: "ok", lastCommitAt: null, lastPushAt: null, lastError: null, withheldFiles: [] },
    vaultAutoSync: true,
    sessionCount: 2,
    busySessionIds: [],
    lastTurn: null,
    update: null,
    remoteAccess: null,
    localUrl: "http://127.0.0.1:7420",
    problems: [],
    problemDetails: [],
    setupMissing: 0,
    chatBlocker: null,
    voiceNotes: false,
    format: { clock: null, weekStart: null, units: null, language: null },
    lifePlaces: defaultLifePlaces,
  };

  test("eva status ends with a QR code of the phone address, as setup shows (Telegram does not)", () => {
    const url = "https://server.example-tailnet.ts.net:7421";
    const ready = statusText({ ...status, remoteAccess: { url, problem: null } }, [], null);
    const lines = ready.split("\n");
    // The plain address stays, for terminals that cannot draw the code.
    expect(lines).toContain(`Phone access: ${url}`);
    expect(lines.indexOf("Scan this code on a phone that has Tailscale:")).toBeGreaterThan(
      lines.indexOf("Tools: none found"),
    );
    expect(ready).toContain("▀");
    expect(describeStatusLines({ ...status, remoteAccess: { url, problem: null } }).join("\n")).not.toContain("▀");
    expect(statusText(status, [], null)).not.toContain("▀");
    expect(statusText({ ...status, remoteAccess: { url: null, problem: "Turn on HTTPS" } }, [], null)).not.toContain(
      "▀",
    );
  });
  test("eva status shows the pairing code on the hub, and names the hub that runs Telegram on a satellite", () => {
    expect(statusText(status, [], "EVA-1A2B3C4D")).toContain("Telegram pairing code: send EVA-1A2B3C4D to your bot");
    const satellite = statusText({ ...status, role: "satellite", hub: "laptop" }, [], "EVA-1A2B3C4D");
    expect(satellite).not.toContain("EVA-1A2B3C4D");
    expect(satellite).toContain("Telegram: the hub (laptop) runs it");
  });
  test("starts with All good when nothing is wrong", () => {
    expect(describeStatusLines(status).slice(0, 2)).toEqual(["All good", "Eva 1.2.3, hub: this machine (server)"]);
  });

  test("starts with the number of problems, then one line for each problem", () => {
    const lines = describeStatusLines({ ...status, problems: ["The vault sync failed.", "The update failed."] });
    expect(lines.slice(0, 3)).toEqual(["2 problems", "• The vault sync failed.", "• The update failed."]);
    expect(describeStatusLines({ ...status, problems: ["The vault sync failed."] })[0]).toBe("1 problem");
  });

  test("names the setup steps left, which are not problems", () => {
    const lines = describeStatusLines({ ...status, setupMissing: 2 });
    expect(lines[0]).toBe("All good");
    expect(lines).toContain("Setup: 2 steps left. Open Settings on Eva's page to see them.");
    expect(describeStatusLines(status).join("\n")).not.toContain("Setup:");
  });

  test("says that the automatic sync is off, and how to send the notes (#215)", () => {
    const off = "Automatic sync is off. Send /sync, or run eva sync, to send the notes.";
    const lines = describeStatusLines({ ...status, vaultAutoSync: false });
    expect(lines[0]).toBe("All good");
    expect(lines[lines.indexOf("Vault sync: ok") + 1]).toBe(off);
    expect(describeStatusLines(status)).not.toContain(off);
    // With no vault there is nothing to sync.
    expect(describeStatusLines({ ...status, vaultPath: null, vaultAutoSync: false })).not.toContain(off);
  });

  test("a phone gets the sync hint with no terminal command", () => {
    const lines = describeStatusLines({ ...status, vaultAutoSync: false }, null, {
      link: "Send /link for every step.",
      sync: "Send /sync to send the notes.",
    });
    expect(lines).toContain("Automatic sync is off. Send /sync to send the notes.");
    expect(lines.join("\n")).not.toContain("eva sync");
  });

  test("in a terminal, says that Eva runs and gives her local page", () => {
    const terminal = { pid: 4242, localUrl: "http://127.0.0.1:7420", color: false };
    const lines = statusText(status, [], null, terminal).split("\n");
    expect(lines.slice(0, 3)).toEqual([
      "All good",
      "Eva 1.2.3, hub: this machine (server)",
      "Running: yes, process 4242",
    ]);
    expect(lines).toContain("Local page: http://127.0.0.1:7420");
    // Telegram reaches only a running Eva, and the phone cannot open a local page.
    expect(describeStatusLines(status).join("\n")).not.toMatch(/Running:|Local page:/);
  });

  test("colors the terminal text only when asked", () => {
    const terminal = { pid: 4242, localUrl: "http://127.0.0.1:7420", color: true };
    const good = statusText(status, [], null, terminal);
    expect(good.split("\n")[0]).toBe("\u001b[1;32mAll good\u001b[0m");
    expect(good).toContain("\u001b[1mLocal page:\u001b[0m \u001b[36mhttp://127.0.0.1:7420\u001b[0m");
    const bad = statusText({ ...status, problems: ["The vault sync failed."] }, [], null, terminal).split("\n");
    expect(bad[0]).toBe("\u001b[1;31m1 problem\u001b[0m");
    expect(bad[1]).toBe("\u001b[33m• The vault sync failed.\u001b[0m");
    expect(statusText(status, [], null, { ...terminal, color: false })).not.toContain("\u001b[");
  });
});

describe("describeToolVersions", () => {
  test("names each tool that is there, with its version, on one line", () => {
    const tools = [
      { program: "git", feature: "the vault and clones", version: "2.50.0", installable: false, tooOld: false },
      { program: "claude", feature: "the Claude Code engine", version: "2.1.300", installable: true, tooOld: false },
      { program: "pi", feature: "the pi engine", version: null, installable: true, tooOld: false },
    ];
    expect(describeToolVersions(tools)).toBe("Tools: git 2.50.0, claude 2.1.300");
    expect(describeToolVersions([])).toBe("Tools: none found");
  });
});

describe("describeLogEntries", () => {
  test("puts each entry on one line: time, level, message and the details", () => {
    expect(
      describeLogEntries([
        { at: "2026-10-14T10:00:00.000Z", level: "warn", message: "Telegram poll failed.", summary: "reason: 502" },
        { at: "2026-10-14T10:05:00.000Z", level: "error", message: "A turn failed.", summary: "" },
      ]),
    ).toBe("2026-10-14 10:00 warn Telegram poll failed. (reason: 502)\n2026-10-14 10:05 error A turn failed.");
  });

  test("says so when the log has no warning or error", () => {
    expect(describeLogEntries([])).toBe("No warnings or errors in the log.");
  });
});

describe("describeRole", () => {
  test("names this machine and the hub", () => {
    expect(describeRole({ role: "hub", machine: "server", hub: "server" })).toBe("hub: this machine (server)");
    expect(describeRole({ role: "satellite", machine: "pc", hub: "server" })).toBe(
      "satellite: the hub is server; this machine is pc",
    );
    expect(describeRole({ role: "satellite", machine: "pc", hub: null })).toContain("the hub is unknown");
  });
});

describe("describeRemoteAccess", () => {
  test("shows the phone address, the next setup step, or nothing when phone access is off", () => {
    expect(describeRemoteAccess(null)).toEqual([]);
    expect(describeRemoteAccess({ url: "https://server.example-tailnet.ts.net", problem: null })).toEqual([
      "Phone access: https://server.example-tailnet.ts.net",
    ]);
    // An older running Eva sends no step: its problem is the reason.
    expect(describeRemoteAccess({ url: null, problem: "Turn on HTTPS" })).toEqual([
      "Phone access: not ready. Turn on HTTPS Run `eva link` for every step.",
    ]);
    expect(describeRemoteAccess({ url: null, problem: null, step: "install", canInstall: true })).toEqual([
      "Phone access: not ready. Install Tailscale on this machine. Eva can install it for you. Run `eva link` for every step.",
    ]);
    expect(describeRemoteAccess({ url: null, problem: null })).toEqual([
      "Phone access: not ready. Eva cannot publish her page. See the warnings in her log. Run `eva link` for every step.",
    ]);
  });

  test("a front end with no terminal gives its own hint for every step (#1073)", () => {
    expect(describeRemoteAccess({ url: null, problem: "Turn on HTTPS." }, "Send /link for every step.")).toEqual([
      "Phone access: not ready. Turn on HTTPS. Send /link for every step.",
    ]);
  });
});
