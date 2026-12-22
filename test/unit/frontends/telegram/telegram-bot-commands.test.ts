import { beforeEach, describe, expect, test } from "bun:test";
import { FakeTailscale, needsLoginStatus, runningStatus } from "../../../support/fake-tailscale.ts";
import { join } from "node:path";
import { type ProcessRunner, systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import {
  owner,
  sandbox,
  home,
  telegram,
  engine,
  eva,
  sleeps,
  createEva,
  createBot,
  settle,
  useTelegramBot,
} from "./telegram-bot-support.ts";

let clock: Date;
// A chat name is one more model call after a turn, which a test that counts calls would see (#1288).
let chatNamesOn: boolean;
/** The answer to the explanation of an approval. Null fails the call. */
let explanation: FakeTurnScript | null;

beforeEach(() => {
  chatNamesOn = false;
  explanation = null;
  clock = new Date("2026-10-14T10:30:00Z");
});
useTelegramBot({ clock: () => clock, chatNamesOn: () => chatNamesOn, explanation: () => explanation });

describe("approvals and commands", () => {
  test("/status, /projects and /help answer without the engine (lesson 43)", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/status");
    telegram.sendText(owner, "/projects");
    telegram.sendText(owner, "/help");
    await settle(bot, () => telegram.sentTexts().length >= 3);
    const texts = telegram.sentTexts().join("\n");
    expect(texts).toContain("Vault sync");
    expect(texts).toContain("No project matches");
    expect(texts).toContain("/new");
    const help = telegram.sentTexts().find((text) => text.includes("/help: "));
    expect(help).toContain("/logs");
    expect(help).toContain("/restart");
    expect(engine.requests).toEqual([]);
  });

  test("/projects reads the filter words, and shows the tags and the warnings", async () => {
    const vault = join(sandbox.root, "vault");
    sandbox.write(
      vault,
      "Projects/2025-02-01-0900-tax-report/AGENTS.md",
      "---\ncreated: 2025-02-01T09:00\nstatus: active\ntags: [life]\n---\n# Taxes\n",
    );
    sandbox.write(
      vault,
      "Projects/2024-01-01-0900-photo-sorter/AGENTS.md",
      "---\ncreated: 2024-01-01T09:00\ntags: [life]\n---\n",
    );
    const bot = createBot();
    telegram.sendText(owner, "/projects status:active");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    telegram.sendText(owner, "/projects #life sorter");
    await settle(bot, () => telegram.sentTexts().length >= 2);
    expect(telegram.sentTexts()).toEqual([
      "2025-02-01-0900-tax-report  active  Taxes  #life",
      "2024-01-01-0900-photo-sorter  ?  photo-sorter  #life\n  ⚠ status must be active, paused or closed",
    ]);
  });

  test("/projects drops whole projects from a list too long for one message, and says so", async () => {
    const vault = join(sandbox.root, "vault");
    for (let day = 10; day < 30; day += 1) {
      sandbox.write(
        vault,
        `Projects/2025-02-${String(day)}-0900-project-${String(day)}/AGENTS.md`,
        `---\ncreated: 2025-02-${String(day)}T09:00\nstatus: active\n---\n# ${"Long title ".repeat(25)}\n`,
      );
    }
    const bot = createBot();
    telegram.sendText(owner, "/projects");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    const text = telegram.sentTexts()[0] ?? "";
    expect(text.length).toBeLessThanOrEqual(4_096);
    expect(text).toMatch(/\n…and \d+ more\. Add words to narrow the search\.$/);
    expect(
      text
        .split("\n")
        .slice(0, -1)
        .every((line) => line.endsWith("Long title")),
    ).toBe(true);
  });

  test("/projects still shows the first project when it alone is too long for the limit", async () => {
    sandbox.write(
      join(sandbox.root, "vault"),
      "Projects/2025-02-10-0900-huge/AGENTS.md",
      `---\ncreated: 2025-02-10T09:00\nstatus: active\n---\n# ${"Huge ".repeat(800)}\n`,
    );
    const bot = createBot();
    telegram.sendText(owner, "/projects");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.sentTexts()[0]).toStartWith("2025-02-10-0900-huge  active  Huge");
  });

  test("/conflicts shows each conflicted note with three buttons, and a pick after a restart resolves it", async () => {
    const vault = join(sandbox.root, "vault");
    const other = sandbox.clone("other");
    sandbox.write(other, "Notes/plan.md", "theirs\n");
    sandbox.git(other, "add", "-A");
    sandbox.git(other, "commit", "-q", "-m", "other");
    sandbox.git(other, "push", "-q", "origin", "main");
    sandbox.write(vault, "Notes/plan.md", "mine\n");
    expect(await eva.vault.sweep()).toBe("conflict");

    const bot = createBot();
    telegram.sendText(owner, "/conflicts");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Notes/plan.md")));
    expect(telegram.sentTexts().join("\n")).toContain("Keep both");
    // A person on a phone may not know git: no "remote" and no "stash".
    expect(telegram.sentTexts().join("\n")).not.toMatch(/remote|stash/);
    const question = telegram
      .callsTo("sendMessage")
      .find((call) => String(call.params["text"]).includes("Notes/plan.md"));
    const markup = JSON.stringify(question?.params["reply_markup"]);
    expect(markup).toContain("Keep mine");
    expect(markup).toContain("Keep theirs");
    const data = /"(c:[0-9a-f]+:m)"/.exec(markup)?.[1] ?? "";
    expect(data).not.toBe("");

    // The button id lives on disk, so a new bot still knows the note (lesson 124).
    const restarted = createBot();
    telegram.pressButton(owner, data);
    await settle(restarted, () => telegram.sentTexts().some((text) => text.includes("The vault syncs again.")));
    expect(sandbox.git(sandbox.remote, "show", "main:Notes/plan.md")).toBe("mine");
  });

  test("/conflicts lists the notes without a pick first, so a long list reaches every note", async () => {
    const vault = join(sandbox.root, "vault");
    const other = sandbox.clone("other");
    const names = Array.from({ length: 11 }, (_, index) => `Notes/n${String(index).padStart(2, "0")}.md`);
    for (const name of names) sandbox.write(other, name, "theirs\n");
    sandbox.git(other, "add", "-A");
    sandbox.git(other, "commit", "-q", "-m", "other");
    sandbox.git(other, "push", "-q", "origin", "main");
    for (const name of names) sandbox.write(vault, name, "mine\n");
    expect(await eva.vault.sweep()).toBe("conflict");
    await eva.vault.resolve("Notes/n00.md", "mine");

    const bot = createBot();
    telegram.sendText(owner, "/conflicts");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Pick these first")));
    const texts = telegram.sentTexts().join("\n");
    expect(texts).toContain("Notes/n10.md");
    expect(texts).not.toContain("Notes/n00.md");
  });

  test("/conflicts says so when the vault has none, and a stale button says the note has no conflict", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/conflicts");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.sentTexts()[0]).toBe("The vault has no conflict.");
    telegram.pressButton(owner, "c:000000000000:t");
    await settle(bot, () => telegram.sentTexts().length >= 2);
    expect(telegram.sentTexts()[1]).toContain("no conflict anymore");
  });

  test("/sync syncs the vault, and /update says when this Eva cannot update herself", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/sync");
    telegram.sendText(owner, "/update");
    telegram.sendText(owner, "/link");
    await settle(bot, () => telegram.sentTexts().length >= 5);
    const texts = telegram.sentTexts().join("\n");
    expect(texts).toContain("Syncing…");
    expect(texts).toContain("Checking for updates…");
    expect(texts).toContain("Vault sync:");
    expect(texts).toContain("This Eva cannot update herself.");
    // A phone has no terminal, so /link names no command.
    expect(texts).not.toContain("eva open");
    expect(engine.requests).toEqual([]);
  });

  test("/sync hides a secret that git names in its error (#447)", async () => {
    const secret = "github-token-value-for-tests";
    createEva(undefined, systemProcessRunner, { secrets: { githubToken: secret } });
    // Git names the remote in its error, and a remote address can hold a token.
    sandbox.git(sandbox.root + "/vault", "remote", "set-url", "origin", join(home, secret, "missing.git"));
    const bot = createBot();
    telegram.sendText(owner, "/sync");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Vault sync:")));
    const texts = telegram.sentTexts().join("\n");
    expect(texts).toContain("[redacted]");
    expect(texts).not.toContain(secret);
  });

  test("/link shows the setup steps, and its buttons install Tailscale and sign the machine in", async () => {
    const tailscale = new FakeTailscale();
    let release = (): void => undefined;
    let installs = 0;
    const watcher = tailscale.watcher({
      install: () => {
        installs += 1;
        return new Promise<void>((resolve) => {
          release = () => {
            tailscale.status = needsLoginStatus;
            resolve();
          };
        });
      },
    });
    await watcher.refresh();
    createEva(undefined, systemProcessRunner, { remoteAccess: watcher });
    // A sleep that takes real time, so the install wait is still running when the install ends.
    const waits: number[] = [];
    const bot = createBot(owner, {
      sleep: (ms) => {
        waits.push(ms);
        return Bun.sleep(1);
      },
    });
    telegram.sendText(owner, "/link");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.sentTexts()[0]).toContain("Install Tailscale on this machine");
    expect(JSON.stringify(telegram.callsTo("sendMessage")[0]?.params["reply_markup"])).toContain("t:install");
    expect(JSON.stringify(telegram.callsTo("sendMessage")[0]?.params["reply_markup"])).toContain(
      '"t:install","style":"success"',
    );

    // The install takes a while: the bot waits apart, and a second tap starts no second wait.
    telegram.pressButton(owner, "t:install");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Installing Tailscale")));
    await settle(bot, () => installs > 0);
    telegram.pressButton(owner, "t:install");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("on it already")));
    expect(waits).toContain(3_000);
    release();
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Sign in to Tailscale on this machine")));
    expect(installs).toBe(1);
    const signInMessage = telegram.callsTo("sendMessage").at(-1);
    expect(JSON.stringify(signInMessage?.params["reply_markup"])).toContain("t:sign_in");

    telegram.pressButton(owner, "t:sign_in");
    // A whole line, not a part of the text: a link check by substring would also pass a look-alike host.
    const signInLine = "- Sign in to Tailscale: open this link on any device. https://login.tailscale.com/a/fresh";
    await settle(bot, () => telegram.sentTexts().some((text) => text.split("\n").includes(signInLine)));
    expect(telegram.sentTexts()).toContain("Asking Tailscale for a sign-in link…");

    // Only the paired owner may press the buttons.
    const upCalls = tailscale.commands.filter((verb) => verb === "up").length;
    telegram.pressButton(owner + 1, "t:sign_in");
    await settle(bot, () => telegram.callsTo("answerCallbackQuery").length >= 4);
    expect(tailscale.commands.filter((verb) => verb === "up")).toHaveLength(upCalls);
  });

  test("an old install button on a ready machine shows the address and installs nothing", async () => {
    const tailscale = new FakeTailscale();
    tailscale.status = runningStatus(true);
    let installs = 0;
    const watcher = tailscale.watcher({
      install: () => {
        installs += 1;
        return Promise.resolve();
      },
    });
    await watcher.refresh();
    createEva(undefined, systemProcessRunner, { remoteAccess: watcher });
    const bot = createBot();
    telegram.pressButton(owner, "t:install");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.sentTexts()[0]).toStartWith("Open Eva: https://server.example-tailnet.ts.net");
    expect(installs).toBe(0);
  });

  test("an install button does nothing when phone access is off", async () => {
    createEva();
    const bot = createBot();
    telegram.pressButton(owner, "t:install");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.sentTexts()[0]).toBe("Phone access is off on this machine. Send /link to turn it on.");
  });

  test("/update offers each newer version; a button shows what it brings, and a second one installs it", async () => {
    const applied: (string | undefined)[] = [];
    createEva(undefined, systemProcessRunner, {
      updateChannel: {
        kind: "executable",
        check: () =>
          Promise.resolve({
            current: "0.2.0",
            latest: "1.0.0",
            available: true,
            releases: [
              { version: "1.0.0", notes: "## Breaking changes\n\n- feat!: rename the keys\n" },
              { version: "0.3.0", notes: "## New features\n\n- feat: voice notes\n" },
            ],
          }),
        apply: (version) => {
          applied.push(version);
          return Promise.resolve({ current: "0.2.0", latest: version ?? "?", available: false, releases: [] });
        },
      },
      restartForUpdate: () => undefined,
    });
    eva.settings.update({ updates: { install: "patch" } });
    const bot = createBot();
    const sent = (): { text: string; buttons: string }[] =>
      telegram.callsTo("sendMessage").map((call) => ({
        text: String(call.params["text"]),
        buttons: JSON.stringify(call.params["reply_markup"] ?? null),
      }));
    telegram.sendText(owner, "/update");
    await settle(bot, () => sent().some((message) => message.buttons.includes("u:1.0.0")));
    const offer = sent().find((message) => message.buttons.includes("u:1.0.0"));
    expect(offer?.text).toContain("1.0.0 is held back");
    expect(offer?.buttons).not.toContain("u:next:go");
    // The held-back news reaches the chat as news, not as a problem.
    expect(telegram.sentTexts().some((text) => text.startsWith("Eva 1.0.0 is out."))).toBe(true);
    expect(offer?.buttons).toContain("u:0.3.0");
    expect(applied).toEqual([]);
    telegram.pressButton(owner, "u:1.0.0");
    await settle(bot, () => sent().some((message) => message.buttons.includes("u:1.0.0:go")));
    const details = sent().find((message) => message.buttons.includes("u:1.0.0:go"));
    expect(details?.text).toContain("feat!: rename the keys (1.0.0)");
    expect(details?.text).toContain("feat: voice notes (0.3.0)");
    expect(details?.text).toContain("can break");
    telegram.pressButton(owner, "u:9.9.9");
    await settle(bot, () => sent().some((message) => message.text.includes("9.9.9 is not a newer release")));
    telegram.pressButton(owner, "u:1.0.0:go");
    await settle(bot, () => applied.length > 0);
    expect(applied).toEqual(["1.0.0"]);
  });

  test("/update offers the update, and its button installs after the running chat ends (lesson 92)", async () => {
    let release: () => void = () => undefined;
    const restarts: string[] = [];
    createEva(
      async function* (request) {
        await new Promise<void>((resolve) => (release = resolve));
        yield* FakeEngine.answer(request, "done");
      },
      systemProcessRunner,
      {
        updateChannel: {
          kind: "executable",
          check: () => Promise.resolve({ current: "0.1.0", latest: "0.2.0", available: true, releases: null }),
          apply: () => Promise.resolve({ current: "0.1.0", latest: "0.2.0", available: false, releases: null }),
        },
        restartForUpdate: () => restarts.push("restart"),
      },
    );
    const bot = createBot();
    const session = eva.chats.createAssistant({ source: "cli" });
    const turn = eva.sessions.send(session.id, "work");
    for (let round = 0; round < 400 && engine.requests.length === 0; round += 1) await Bun.sleep(5);
    telegram.sendText(owner, "/update");
    await settle(bot, () =>
      telegram.callsTo("sendMessage").some((call) => JSON.stringify(call.params).includes("u:next:go")),
    );
    // /update only looks; the button installs.
    expect(eva.updates.status()?.phase).toBe("idle");
    telegram.pressButton(owner, "u:next:go");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("installs when")));
    expect(restarts).toEqual([]);
    release();
    await turn;
    await eva.backgroundTick();
    expect(restarts).toEqual(["restart"]);
    expect(eva.updates.status()?.phase).toBe("restarting");
  });

  test("a slow /sync runs apart from the poll loop, so other commands still answer", async () => {
    let releaseSync: () => void = () => undefined;
    const syncGate = new Promise<void>((resolve) => {
      releaseSync = resolve;
    });
    let gateOpen = true;
    const gatedRunner: ProcessRunner = {
      run: async (command, options) => {
        if (!gateOpen && command.includes("fetch")) await syncGate;
        return systemProcessRunner.run(command, options);
      },
    };
    createEva(undefined, gatedRunner);
    const bot = createBot();
    gateOpen = false;
    telegram.sendText(owner, "/sync");
    telegram.sendText(owner, "/help");
    // "Syncing…" goes out apart from the poll loop, so it can reach Telegram after the /help answer.
    await settle(
      bot,
      () => telegram.sentTexts().includes("Syncing…") && telegram.sentTexts().some((text) => text.includes("/new")),
    );
    expect(telegram.sentTexts().some((text) => text.startsWith("Vault sync:"))).toBe(false);
    releaseSync();
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Vault sync:")));
  });

  test("the commands are registered with Telegram", async () => {
    const bot = createBot();
    await bot.registerCommands();
    expect(JSON.stringify(telegram.callsTo("setMyCommands")[0]?.params)).toContain("new");
  });

  test("the commands wait out a long 429 at the start, so the menu shows with no restart", async () => {
    const bot = createBot();
    telegram.failNext("setMyCommands", 429, "Too Many Requests: retry after 60", 1, 60);
    await bot.registerCommands();
    expect(sleeps).toEqual([60_000]);
    // The paired chat's menu goes again after the wait, then the menu for everyone.
    expect(
      telegram.callsTo("setMyCommands").map((call) => (call.params["scope"] as { type?: string } | undefined)?.type),
    ).toEqual(["chat", "chat", undefined]);
  });
});
