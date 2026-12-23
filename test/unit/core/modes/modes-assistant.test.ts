import { lifePlacesBlock } from "../../../../src/core/modes/life-places-block.ts";
import { defaultLifePlaces } from "../../../../src/shared/life-places.ts";
import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { vaultMigrationRecordPath } from "../../../../src/core/migrations/migration-runner.ts";
import { AssistantPreparer, type AssistantPreparerOptions } from "../../../../src/core/modes/assistant-mode.ts";
import { EvaCore } from "../../../../src/core/modes/eva-core.ts";
import { widgetsIntro } from "../../../../src/core/modes/widgets-block.ts";
import type { FormatSettings } from "../../../../src/core/modes/format-block.ts";
import {
  defaultOutwardActionLevels,
  outwardActionCategories,
  type OutwardActionLevels,
} from "../../../../src/shared/outward-actions.ts";
import { ChatPromptStore } from "../../../../src/core/sessions/chat-prompt-store.ts";
import { discoverProjects } from "../../../../src/core/projects/project-catalog.ts";
import type { TurnOutcome } from "../../../../src/core/sessions/turn-preparer.ts";
import type { SessionRecord } from "../../../../src/core/sessions/session-store.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import type { ProcessResult, ProcessRunner, ProcessRunOptions } from "../../../../src/shared/process-runner.ts";
import { FakeSync, session, finishedTurn, sandbox, vault, useModesVault } from "./modes-support.ts";

useModesVault();

class FakeRunner implements ProcessRunner {
  readonly runs: { command: readonly string[]; options: ProcessRunOptions }[] = [];
  constructor(private readonly reply: (command: readonly string[]) => ProcessResult) {}
  run(command: readonly string[], options: ProcessRunOptions): Promise<ProcessResult> {
    this.runs.push({ command, options });
    return Promise.resolve(this.reply(command));
  }
}

/** Eva's engines folder, beside the vault. */
function engines(): string {
  return join(sandbox.root, "engines");
}

function assistant(
  runner: ProcessRunner,
  sync = new FakeSync(),
  logged: string[] = [],
  extra: Partial<AssistantPreparerOptions> = {},
): AssistantPreparer {
  return new AssistantPreparer({
    logger: { log: (_level, message, details) => logged.push(`${message} ${JSON.stringify(details)}`) },
    vaultPath: vault,
    vaultSync: sync,
    basePrompt: "Base rules.",
    evaCore: new EvaCore(engines()),
    // A folder of its own, so a second preparer in a test does not know the chats of the first.
    prompts: new ChatPromptStore(join(sandbox.root, "prompts", crypto.randomUUID())),
    mcpServers: { google: { command: "uvx", args: ["workspace-mcp==2.1.0"], environment: {} } },
    runner,
    environment: { PATH: "/bin" },
    now: () => new Date("2026-10-14T10:30:00Z"),
    timeZone: "Europe/Madrid",
    projects: () => discoverProjects({ vaultPath: vault, extraRoots: [] }),
    ...extra,
  });
}

function addProject(id: string, status: string, body: string): void {
  mkdirSync(join(vault, "Projects", id), { recursive: true });
  writeFileSync(
    join(vault, "Projects", id, "AGENTS.md"),
    `---\ncreated: 2025-01-01T09:00\nstatus: ${status}\n---\n${body}`,
  );
}

const silentRunner = new FakeRunner(() => ({ exitCode: 0, stdout: "", stderr: "" }));

const stoppedTurn: TurnOutcome = { finished: false, addNote: () => undefined };

/** The block that every Assistant chat gets for the places of the About me note and the Life kinds (#1182). */
function defaultPlacesBlock(): string {
  return lifePlacesBlock(vault, defaultLifePlaces);
}

describe("Assistant mode", () => {
  test("the prompt stays fixed for a session, even when the rules change during it (lesson 115)", async () => {
    const preparer = assistant(silentRunner);
    const first = await preparer.prepare(session());
    writeFileSync(join(vault, ".eva", "assistant.md"), "# Changed rules\n");
    expect((await preparer.prepare(session())).appendSystemPrompt).toBe(first.appendSystemPrompt);
    expect((await preparer.prepare(session({ id: "s2" }))).appendSystemPrompt).toContain("Changed rules");
  });

  test("after a restart, a chat sends and shows the prompt of its first turn, whatever changed (#1464)", async () => {
    addProject("2025-01-01-0900-website", "active", "# Website\n");
    let settings: FormatSettings = {
      language: "Spanish",
      timeZone: "Asia/Tokyo",
      units: null,
      clock: "12h",
      weekStart: null,
    };
    let structureLine: string | null = "A newer vault structure exists.";
    /** Eva after a start: only the folder of the prompts is the same. */
    const started = (basePrompt: string): AssistantPreparer =>
      assistant(silentRunner, new FakeSync(), [], {
        basePrompt,
        prompts: new ChatPromptStore(join(sandbox.root, "prompts")),
        formatSettings: () => settings,
        vaultStructureLine: () => structureLine,
        widgetLines: () => (basePrompt === "Base rules." ? ["- Training"] : []),
      });
    const before = started("Base rules.");
    const first = await before.prepare(session());
    const shown = (await before.describe(session())).parts;
    expect(first.appendSystemPrompt).toContain("A newer vault structure exists.");

    writeFileSync(join(vault, ".eva", "assistant.md"), "# Changed rules\n");
    addProject("2025-01-01-0900-website", "paused", "# Website\n");
    settings = { ...settings, language: "English", timeZone: "Europe/Madrid", clock: "24h" };
    structureLine = null;
    const after = started("New base rules.");
    expect((await after.describe(session())).parts).toEqual(shown);
    const next = await after.prepare(session());
    expect(next.appendSystemPrompt).toBe(first.appendSystemPrompt);
    expect(next.messagePrefix).toBe(first.messagePrefix);

    const fresh = (await after.prepare(session({ id: "s2" }))).appendSystemPrompt ?? "";
    expect(fresh).toStartWith("New base rules.\n\n# Changed rules\n");
    expect(fresh).toContain("Answer language: English");
    expect(fresh).not.toContain("Website");
  });

  test("a chat with a missing or damaged stored prompt gets a new one, and keeps that (#1464)", async () => {
    const folder = join(sandbox.root, "prompts");
    const started = (): AssistantPreparer =>
      assistant(silentRunner, new FakeSync(), [], { prompts: new ChatPromptStore(folder) });
    await started().prepare(session());
    writeFileSync(join(folder, "s1.json"), "{ not json");
    writeFileSync(join(vault, ".eva", "assistant.md"), "# Changed rules\n");
    const rebuilt = await started().prepare(session());
    expect(rebuilt.appendSystemPrompt).toContain("# Changed rules");
    writeFileSync(join(vault, ".eva", "assistant.md"), "# Changed again\n");
    expect((await started().prepare(session())).appendSystemPrompt).toBe(rebuilt.appendSystemPrompt);
  });

  test("describes Eva's prompt, the person's rules and the note before each message, and changes nothing", async () => {
    const sync = new FakeSync();
    const described = await assistant(silentRunner, sync).describe(session());
    expect(sync.calls).toEqual([]);
    expect(described.parts.map((part) => [part.group, part.title, part.text])).toEqual([
      ["prompt", "Eva's prompt", "Base rules."],
      ["prompt", "Your rules for Eva", "# You are Eva\n"],
      ["prompt", "Your places", defaultPlacesBlock()],
      ["message", "Before each message", "[Local time: 2026-10-14 12:30, Europe/Madrid]"],
    ]);
    expect(described.engine).toEqual({
      mode: "assistant",
      startFolder: vault,
      projectFolder: null,
      trusted: true,
      pluginFolders: [join(engines(), "eva-core"), join(vault, ".eva")],
      environment: { PATH: "/bin" },
    });
  });

  test("describes the rules that a running chat keeps, and a missing rules file", async () => {
    const preparer = assistant(silentRunner);
    await preparer.prepare(session());
    writeFileSync(join(vault, ".eva", "assistant.md"), "# Changed rules\n");
    const rules = async (id: string): Promise<unknown> =>
      (await preparer.describe(session({ id }))).parts.find((part) => part.title === "Your rules for Eva");
    expect(await rules("s1")).toMatchObject({ text: "# You are Eva\n", note: null });
    expect(await rules("s2")).toMatchObject({ text: "# Changed rules\n" });
    rmSync(join(vault, ".eva", "assistant.md"));
    const missing = "The file is missing, so a new message fails.";
    expect(await rules("s2")).toMatchObject({ text: null, note: missing });
    // A chat that keeps a copy still fails at its next message, so it gets the note too.
    expect(await rules("s1")).toMatchObject({ text: "# You are Eva\n", note: missing });
    // A folder in the file's place cannot be read. The details still show, with a note.
    mkdirSync(join(vault, ".eva", "assistant.md"));
    expect(await rules("s2")).toMatchObject({ text: null, note: "Eva cannot read the file." });
    expect(await rules("s1")).toMatchObject({ text: "# You are Eva\n", note: null });
  });

  test("pulls the vault, then joins the base prompt and the person's rules", async () => {
    const sync = new FakeSync();
    const prepared = await assistant(silentRunner, sync).prepare(session());
    expect(sync.calls).toEqual(["pull", "snapshot refs/eva/turns/s1/0/before"]);
    expect(prepared).toMatchObject({
      startFolder: vault,
      appendSystemPrompt: `Base rules.\n\n# You are Eva\n\n${defaultPlacesBlock()}`,
      pluginFolders: [join(engines(), "eva-core"), join(vault, ".eva")],
      mcpServers: { google: { command: "uvx", args: ["workspace-mcp==2.1.0"], environment: {} } },
      trusted: true,
      harnessMemory: false,
      folderHooks: false,
      // The Assistant keeps the whole vault: the outer level may know the inner ones (#711).
      fileWall: null,
      environment: { PATH: "/bin" },
    });
  });

  test("the prompt gives the pinned files after the rules, with the active projects and the ones in use (#769, #859)", async () => {
    addProject("2025-01-01-0900-website", "active", "# Website\n\nThe person's site.\n");
    addProject("2025-02-01-0900-recipes", "closed\nin-use: true", "# Recipes\n");
    addProject("2025-03-01-0900-old", "closed", "# Old\n");
    const prompt = (await assistant(silentRunner).prepare(session())).appendSystemPrompt ?? "";
    expect(prompt).toStartWith("Base rules.\n\n# You are Eva\n\n# Pinned files\n\n");
    expect(prompt).toContain(
      "- Website, `Projects/2025-01-01-0900-website/AGENTS.md` (project, active): The person's site.\n",
    );
    expect(prompt).toContain("- Recipes, `Projects/2025-02-01-0900-recipes/AGENTS.md` (project, closed, in use)\n");
    expect(prompt).not.toContain("2025-03-01-0900-old");
  });

  test("a case flag counts from the date in the person's time zone (#769)", async () => {
    mkdirSync(join(vault, "Life", "Cases", "claim"), { recursive: true });
    writeFileSync(
      join(vault, "Life", "Cases", "claim", "Case.md"),
      "---\nstatus: open\nnext:\n  date: 2026-10-15\n---\n",
    );
    const at = (now: string): AssistantPreparer =>
      assistant(silentRunner, new FakeSync(), [], { now: () => new Date(now), timeZone: "Asia/Tokyo" });
    // 2026-10-14T16:00Z is already 15 October in Tokyo.
    expect((await at("2026-10-14T16:00:00Z").prepare(session())).appendSystemPrompt).toContain("[DUE 2026-10-15]");
    expect((await at("2026-10-14T14:00:00Z").prepare(session())).appendSystemPrompt).not.toContain("DUE");
    // With no time zone setting, Eva passes UTC for the time but the computer's zone for "today".
    const computer = assistant(silentRunner, new FakeSync(), [], {
      now: () => new Date("2026-10-14T16:00:00Z"),
      timeZone: "UTC",
      todayTimeZone: "Asia/Tokyo",
    });
    expect((await computer.prepare(session())).appendSystemPrompt).toContain("[DUE 2026-10-15]");
  });

  test("the details say when the walk for pinned files stopped early, and the log warns (#769)", async () => {
    for (let index = 0; index < 250; index += 1) writeFileSync(join(vault, `${String(index)}.txt`), "");
    addProject("2025-01-01-0900-website", "active", "# Website\n");
    const logged: string[] = [];
    const part = (
      await assistant(silentRunner, new FakeSync(), logged, { pinnedWalkEntries: 200 }).describe(session())
    ).parts.find((each) => each.title === "Your pinned files");
    expect(part?.note).toContain("The search stopped before it saw the whole vault");
    expect(logged.some((line) => line.startsWith("The walk for pinned files stopped"))).toBe(true);
  });

  test("the pinned files stay fixed for a chat while Eva runs, and a new chat gets the change (#690, #769)", async () => {
    addProject("2025-01-01-0900-website", "active", "# Website\n");
    const preparer = assistant(silentRunner);
    const first = await preparer.prepare(session());
    addProject("2025-02-01-0900-recipes", "in-use", "# Recipes\n");
    addProject("2025-01-01-0900-website", "paused", "# Website\n");
    expect((await preparer.prepare(session())).appendSystemPrompt).toBe(first.appendSystemPrompt);
    const projectsPart = async (id: string): Promise<string | null | undefined> =>
      (await preparer.describe(session({ id }))).parts.find((part) => part.title === "Your pinned files")?.text;
    expect(await projectsPart("s1")).toContain("Website");
    const next = (await preparer.prepare(session({ id: "s2" }))).appendSystemPrompt ?? "";
    expect(next).toContain("Recipes");
    expect(next).not.toContain("Website");
    expect(await projectsPart("s2")).toContain("Recipes");
    expect(await projectsPart("s3")).toContain("Recipes");
  });

  test("with nothing pinned, the prompt and the details have no pinned part", async () => {
    addProject("2025-01-01-0900-someday", "idea", "# Someday\n");
    const preparer = assistant(silentRunner);
    expect((await preparer.prepare(session())).appendSystemPrompt).toBe(
      `Base rules.\n\n# You are Eva\n\n${defaultPlacesBlock()}`,
    );
    expect((await preparer.describe(session())).parts.map((part) => part.title)).not.toContain("Your pinned files");
  });

  test("the prompt sends the person's rules as they are, also before the hub migrates the vault (#771)", async () => {
    rmSync(vaultMigrationRecordPath(vault));
    expect((await assistant(silentRunner).prepare(session())).appendSystemPrompt).toBe(
      `Base rules.\n\n# You are Eva\n\n${defaultPlacesBlock()}`,
    );
    expect((await assistant(silentRunner).describe(session({ id: "s2" }))).parts[1]?.text).toBe("# You are Eva\n");
  });

  test("the prompt is byte-identical every turn, and the local time goes in the message (lesson 40)", async () => {
    const preparer = assistant(silentRunner);
    const first = await preparer.prepare(session());
    const second = await preparer.prepare(session());
    expect(second.appendSystemPrompt).toBe(first.appendSystemPrompt);
    expect(first.messagePrefix).toBe("[Local time: 2026-10-14 12:30, Europe/Madrid]");
  });

  test("the format settings follow the pinned files, fixed for the chat, and the clock shapes the local time (#770)", async () => {
    let settings: FormatSettings = {
      language: "Spanish",
      timeZone: "Europe/Madrid",
      units: null,
      clock: "12h",
      weekStart: "sunday",
    };
    const preparer = assistant(silentRunner, new FakeSync(), [], { formatSettings: () => settings });
    const first = await preparer.prepare(session());
    expect(first.appendSystemPrompt).toBe(
      [
        "Base rules.",
        "",
        "# You are Eva",
        "",
        "# The person's format settings",
        "",
        "- Answer language: Spanish",
        "- Time zone: Europe/Madrid",
        "- Units: not set",
        "- Clock: 12h",
        "- First day of the week: sunday",
        "",
        "These settings win over any older rule about the answer language, dates, times or units.",
        "",
        defaultPlacesBlock(),
      ].join("\n"),
    );
    expect(first.messagePrefix).toBe("[Local time: 2026-10-14 12:30 PM, Europe/Madrid]");
    settings = { ...settings, language: "English" };
    expect((await preparer.prepare(session())).appendSystemPrompt).toBe(first.appendSystemPrompt);
    const formatPart = async (id: string): Promise<string | null | undefined> =>
      (await preparer.describe(session({ id }))).parts.find((part) => part.title === "Your format settings")?.text;
    expect(await formatPart("s1")).toContain("Answer language: Spanish");
    expect(await formatPart("s2")).toContain("Answer language: English");
  });

  test("the block of the outward actions follows the format block, fixed for the chat, and the details show it (#914)", async () => {
    let levels: OutwardActionLevels = { ...defaultOutwardActionLevels, pushCode: "allow", sendData: "deny" };
    const preparer = assistant(silentRunner, new FakeSync(), [], { outwardActionLevels: () => levels });
    const first = await preparer.prepare(session());
    expect(first.appendSystemPrompt).toContain("# Actions that reach other people");
    expect(first.appendSystemPrompt).toContain("- Send an email:");
    expect(first.appendSystemPrompt).toContain("Do not do them, and do not try another way to do the same thing");
    expect(first.appendSystemPrompt).not.toContain("- Push code");
    levels = { ...levels, pushCode: "deny" };
    expect((await preparer.prepare(session())).appendSystemPrompt).toBe(first.appendSystemPrompt);
    const part = async (id: string): Promise<{ text: string | null; note: string | null } | undefined> =>
      (await preparer.describe(session({ id }))).parts.find((entry) => entry.title === "Your action levels");
    expect((await part("s1"))?.text).not.toContain("- Push code");
    expect((await part("s2"))?.text).toContain("- Push code");
    expect((await part("s2"))?.note).toContain("next chat");
  });

  test("with every outward action on Allow, the prompt gets no block", async () => {
    const allAllowed = Object.fromEntries(outwardActionCategories.map((category) => [category, "allow"]));
    const preparer = assistant(silentRunner, new FakeSync(), [], {
      outwardActionLevels: () => allAllowed as OutwardActionLevels,
    });
    expect((await preparer.prepare(session())).appendSystemPrompt).not.toContain("Actions that reach other people");
    expect((await preparer.describe(session())).parts.some((entry) => entry.title === "Your action levels")).toBe(
      false,
    );
  });

  test("the local time of a chat uses the zone and the clock of its format block (#770)", async () => {
    let settings: FormatSettings = {
      language: null,
      timeZone: "Asia/Tokyo",
      units: null,
      clock: "12h",
      weekStart: null,
    };
    const preparer = assistant(silentRunner, new FakeSync(), [], { formatSettings: () => settings });
    expect((await preparer.prepare(session())).messagePrefix).toBe("[Local time: 2026-10-14 7:30 PM, Asia/Tokyo]");
    // A later change reaches the next chat; this one keeps what its block says.
    settings = { ...settings, timeZone: "Europe/Madrid", clock: "24h" };
    expect((await preparer.prepare(session())).messagePrefix).toBe("[Local time: 2026-10-14 7:30 PM, Asia/Tokyo]");
    expect((await preparer.prepare(session({ id: "s2" }))).messagePrefix).toBe(
      "[Local time: 2026-10-14 12:30, Europe/Madrid]",
    );
  });

  test("a bad field in Life/About me.md adds a note to the message, so Eva fixes it", async () => {
    mkdirSync(join(vault, "Life"), { recursive: true });
    writeFileSync(join(vault, "Life", "About me.md"), "---\nhemisphere: up\n---\n\n# About Alex\n");
    const prepared = await assistant(silentRunner).prepare(session());
    expect(prepared.messagePrefix).toBe(
      "[Local time: 2026-10-14 12:30, Europe/Madrid]\n[Life/About me.md has problems: hemisphere must be north or south. Fix them with the about-me skill.]",
    );
  });

  test("a missing .eva/assistant.md fails the turn (lesson 11)", async () => {
    rmSync(join(vault, ".eva", "assistant.md"));
    const error: unknown = await assistant(silentRunner)
      .prepare(session())
      .catch((caught: unknown) => caught);
    expect(isEvaError(error, "vault_not_found")).toBe(true);
  });

  test("the vault's skills load with no plugin manifest, and no vault folder goes to the engine without .eva/skills/", async () => {
    const core = join(engines(), "eva-core");
    rmSync(join(vault, ".eva", ".claude-plugin"), { recursive: true });
    expect((await assistant(silentRunner).prepare(session())).pluginFolders).toEqual([core, join(vault, ".eva")]);
    rmSync(join(vault, ".eva", "skills"), { recursive: true });
    // A new vault has no skill of its own, and still gets Eva's (#771).
    expect((await assistant(silentRunner).prepare(session())).pluginFolders).toEqual([core]);
  });

  test("a vault skill with the name of one of Eva's replaces it, in the turn and in the details (#771)", async () => {
    const preparer = assistant(silentRunner);
    mkdirSync(join(vault, ".eva", "skills", "eva-work"));
    writeFileSync(join(vault, ".eva", "skills", "eva-work", "SKILL.md"), "---\nname: eva-work\n---\nMine.\n");
    const prepared = await preparer.prepare(session());
    const copy = prepared.pluginFolders[0] ?? "";
    expect(copy).toStartWith(join(engines(), "eva-core-without-eva-work-"));
    expect(prepared.pluginFolders).toEqual([copy, join(vault, ".eva")]);
    expect((await preparer.describe(session())).engine.pluginFolders).toEqual([copy, join(vault, ".eva")]);
    expect(readdirSync(join(copy, "skills")).sort()).toEqual([
      "about-me",
      "clarify",
      "eva-help",
      "eva-issue",
      "eva-rules",
      "maps-link",
      "show-page",
      "things",
      "things-migration",
      "vault-upgrade",
    ]);
    // A chat whose vault skill is gone again gets Eva's whole plugin; the copy stays for a running turn.
    rmSync(join(vault, ".eva", "skills", "eva-work"), { recursive: true });
    expect((await preparer.prepare(session({ id: "s2" }))).pluginFolders[0]).toBe(join(engines(), "eva-core"));
    expect(readdirSync(join(copy, "skills"))).toContain("about-me");
  });

  test("a vault skill replaces Eva's by its name or its folder, also through a link (#771)", async () => {
    const elsewhere = join(sandbox.root, "shared-skills", "about-me");
    mkdirSync(elsewhere, { recursive: true });
    writeFileSync(join(elsewhere, "SKILL.md"), "---\nname: about-me\n---\nMine.\n");
    // A junction needs no administrator rights on Windows; Linux ignores the type.
    symlinkSync(elsewhere, join(vault, ".eva", "skills", "about-me"), "junction");
    mkdirSync(join(vault, ".eva", "skills", "my-reminders"));
    writeFileSync(join(vault, ".eva", "skills", "my-reminders", "SKILL.md"), '---\nname: "eva-work"\n---\nMine.\n');
    const folders = (await assistant(silentRunner).prepare(session())).pluginFolders;
    expect(folders[0]).toStartWith(join(engines(), "eva-core-without-about-me-eva-work-"));
  });

  test("the details of each chat list the skills of its own last turn, while the vault changes (#771)", async () => {
    const preparer = assistant(silentRunner);
    const first = (await preparer.prepare(session())).pluginFolders;
    mkdirSync(join(vault, ".eva", "skills", "eva-work"));
    writeFileSync(join(vault, ".eva", "skills", "eva-work", "SKILL.md"), "---\nname: eva-work\n---\nMine.\n");
    const second = (await preparer.prepare(session({ id: "s2" }))).pluginFolders;
    expect(second).not.toEqual(first);
    expect((await preparer.describe(session())).engine.pluginFolders).toEqual(first);
    expect((await preparer.describe(session({ id: "s2" }))).engine.pluginFolders).toEqual(second);
    // A chat with no turn yet shows what its first turn would get.
    expect((await preparer.describe(session({ id: "s3" }))).engine.pluginFolders).toEqual(second);
  });

  test("a turn runs without Eva's skills when Eva cannot write them, and the log says why", async () => {
    writeFileSync(engines(), "a file where the folder goes");
    const logged: string[] = [];
    const prepared = await assistant(silentRunner, new FakeSync(), logged).prepare(session());
    expect(prepared.pluginFolders).toEqual([join(vault, ".eva")]);
    expect(logged.some((line) => line.startsWith("Eva could not write her own skills."))).toBe(true);
  });

  test("snapshots the vault after the pull and before the save, under the index of the turn (#525)", async () => {
    const sync = new FakeSync();
    const preparer = assistant(silentRunner, sync);
    const done = { userText: "hi", lastMessageId: "m1", at: "2026-10-14T10:00:00.000Z" };
    const earlier = session({ turns: [done as SessionRecord["turns"][number]] });
    await preparer.prepare(earlier);
    // The turn is in the record when its work ends.
    await preparer.afterTurn(session({ turns: [...earlier.turns, ...earlier.turns] }), stoppedTurn);
    expect(sync.calls).toEqual([
      "pull",
      "snapshot refs/eva/turns/s1/1/before",
      "snapshot refs/eva/turns/s1/1/after",
      "save",
    ]);
  });

  test("after a turn it saves the vault", async () => {
    const sync = new FakeSync();
    expect(await assistant(silentRunner, sync).afterTurn(session(), finishedTurn)).toBeNull();
    expect(sync.calls).toEqual(["save"]);
  });

  test("an open pskill run of this session continues with pskill's own message", async () => {
    sandbox.write(vault, ".pskill/pskill.py", "# runner\n");
    const runner = new FakeRunner(() => ({
      exitCode: 0,
      stdout:
        JSON.stringify({ hookSpecificOutput: { hookEventName: "Stop", additionalContext: "Continue run r1." } }) + "\n",
      stderr: "",
    }));
    const followUp = await assistant(runner).afterTurn(session(), finishedTurn);
    expect(followUp).toBe("Continue run r1.");
    expect(runner.runs[0]?.command).toEqual([
      "uv",
      "run",
      ".pskill/pskill.py",
      "hook",
      "stop",
      "--harness",
      "claude-code",
    ]);
    expect(JSON.parse(runner.runs[0]?.options.stdin ?? "{}")).toEqual({ session_id: "engine-1", cwd: vault });
  });

  test("pskill's empty answer lets the session stop; broken output is ignored", async () => {
    sandbox.write(vault, ".pskill/pskill.py", "# runner\n");
    expect(await assistant(silentRunner).afterTurn(session(), finishedTurn)).toBeNull();
    const broken = new FakeRunner(() => ({ exitCode: 0, stdout: "not json", stderr: "oops" }));
    const logged: string[] = [];
    expect(await assistant(broken, new FakeSync(), logged).afterTurn(session(), finishedTurn)).toBeNull();
    // Any stderr is logged, and a pskill that cannot start too.
    expect(logged).toEqual(['pskill wrote to stderr. {"stderr":"oops"}']);
    const missing = new FakeRunner(() => {
      throw new Error("uv is not installed");
    });
    const failures: string[] = [];
    expect(await assistant(missing, new FakeSync(), failures).afterTurn(session(), finishedTurn)).toBeNull();
    expect(failures[0]).toContain("pskill could not run");
  });

  test("a turn that did not finish saves the vault but asks pskill for no follow-up", async () => {
    sandbox.write(vault, ".pskill/pskill.py", "# runner\n");
    const runner = new FakeRunner(() => ({
      exitCode: 0,
      stdout: JSON.stringify({ hookSpecificOutput: { additionalContext: "Continue run r1." } }),
      stderr: "",
    }));
    const sync = new FakeSync();
    expect(await assistant(runner, sync).afterTurn(session(), stoppedTurn)).toBeNull();
    expect(sync.calls).toEqual(["save"]);
    expect(runner.runs).toEqual([]);
  });

  test("the prompt gives the widget lines after the pinned files, fixed for the chat (#692)", async () => {
    addProject("2025-01-01-0900-website", "active", "# Website\n");
    let lines = ["- Habits: Habits live in Life/Habits."];
    const preparer = assistant(silentRunner, new FakeSync(), [], { widgetLines: () => lines });
    const first = (await preparer.prepare(session())).appendSystemPrompt ?? "";
    expect(first).toContain("# Pinned files");
    expect(first).toEndWith(
      "\n# The person's widgets\n\n" + widgetsIntro + "\n\n- Habits: Habits live in Life/Habits.\n",
    );
    lines = ["- Training: Training data lives in Life/Training."];
    expect((await preparer.prepare(session())).appendSystemPrompt).toBe(first);
    const widgetsPart = async (id: string): Promise<string | null | undefined> =>
      (await preparer.describe(session({ id }))).parts.find((part) => part.title === "Your widgets")?.text;
    expect(await widgetsPart("s1")).toContain("Habits");
    expect(await widgetsPart("s2")).toContain("Training");
    expect((await preparer.prepare(session({ id: "s2" }))).appendSystemPrompt).toContain("Life/Training");
    lines = [];
    expect((await preparer.describe(session({ id: "s3" }))).parts.map((part) => part.title)).not.toContain(
      "Your widgets",
    );
  });

  test("only a new chat takes the vault structure line, at the end of its prompt, fixed for the chat (#773)", async () => {
    const line =
      "[Vault structure: version 3 is available. This vault is at version 2. Run the vault-upgrade skill when the person agrees.]";
    let left = 1;
    const takes: string[] = [];
    const preparer = assistant(silentRunner, new FakeSync(), [], {
      vaultStructureLine: () => {
        takes.push("take");
        left -= 1;
        return left === 0 ? line : null;
      },
    });
    // A chat with turns from before the alert never takes the line.
    const withTurns = session({ id: "older", turns: [{} as SessionRecord["turns"][number]] });
    expect((await preparer.prepare(withTurns)).appendSystemPrompt).not.toContain("[Vault structure");
    // A scheduled chat has nobody to agree, so it does not use up the line.
    const scheduled = session({ id: "scheduled", source: "schedule" });
    expect((await preparer.prepare(scheduled)).appendSystemPrompt).not.toContain("[Vault structure");
    expect(takes).toEqual([]);
    const first = (await preparer.prepare(session({ id: "s1" }))).appendSystemPrompt ?? "";
    expect(first).toEndWith(`\n\n${line}`);
    expect((await preparer.prepare(session({ id: "s1" }))).appendSystemPrompt).toBe(first);
    expect((await preparer.describe(session({ id: "s1" }))).parts.map((part) => part.title)).toContain(
      "Vault structure",
    );
    expect((await preparer.prepare(session({ id: "s2" }))).appendSystemPrompt).not.toContain("[Vault structure");
  });

  test("each new chat gets the missing places line while a place is missing, fixed for the chat (#1183)", async () => {
    const line = "[Vault places missing: Projects/. Run `eva vault-places create` when the person agrees.]";
    let current: string | null = line;
    const preparer = assistant(silentRunner, new FakeSync(), [], { vaultPlacesLine: () => current });
    const withTurns = session({ id: "older", turns: [{} as SessionRecord["turns"][number]] });
    expect((await preparer.prepare(withTurns)).appendSystemPrompt).not.toContain("[Vault places");
    const scheduled = session({ id: "scheduled", source: "schedule" });
    expect((await preparer.prepare(scheduled)).appendSystemPrompt).not.toContain("[Vault places");
    const first = (await preparer.prepare(session({ id: "s1" }))).appendSystemPrompt ?? "";
    expect(first).toEndWith(`\n\n${line}`);
    // Each new chat gets it, not only the first one.
    expect((await preparer.prepare(session({ id: "s2" }))).appendSystemPrompt).toContain(line);
    expect((await preparer.describe(session({ id: "s1" }))).parts.map((part) => part.title)).toContain(
      "Missing vault places",
    );
    // The vault is complete now: the chat keeps its prompt, and a new chat gets no line.
    current = null;
    expect((await preparer.prepare(session({ id: "s1" }))).appendSystemPrompt).toBe(first);
    expect((await preparer.prepare(session({ id: "s3" }))).appendSystemPrompt).not.toContain("[Vault places");
  });

  test("after a turn that breaks a widget's format, the agent gets the problems, then the chat gets a note (#692)", async () => {
    const sync = new FakeSync();
    sync.changed = ["Life/Habits/walk.json"];
    const checked: (readonly string[])[] = [];
    const problems = ['Life/Habits/walk.json does not fit the format of Habits: the field "name" is missing.'];
    const preparer = assistant(silentRunner, sync, [], {
      checkWidgetData: (paths) => {
        checked.push(paths);
        return problems;
      },
    });
    const notes: string[] = [];
    const outcome: TurnOutcome = { finished: true, addNote: (text) => notes.push(text) };
    await preparer.prepare(session());
    const followUp = await preparer.afterTurn(session(), outcome);
    expect(sync.asked).toEqual(["refs/eva/turns/s1/0/before refs/eva/turns/s1/0/after"]);
    expect(checked).toEqual([["Life/Habits/walk.json"]]);
    expect(followUp).toContain(problems[0] ?? "");
    expect(followUp).toContain("DATA_FORMAT.md");
    expect(notes).toEqual([]);
    // The fix turn still breaks the format: Eva says so in the chat, and asks the agent nothing more.
    await preparer.prepare(session());
    expect(await preparer.afterTurn(session(), outcome)).toBeNull();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(problems[0] ?? "");
    // A fixed file ends the fix.
    sync.changed = [];
    problems.length = 0;
    await preparer.prepare(session());
    expect(await preparer.afterTurn(session(), outcome)).toBeNull();
    expect(notes).toHaveLength(1);
  });

  test("a stopped turn that breaks a widget's format gets a note, and no follow-up (#692)", async () => {
    const sync = new FakeSync();
    sync.changed = ["Life/Habits/walk.json"];
    const notes: string[] = [];
    const preparer = assistant(silentRunner, sync, [], { checkWidgetData: () => ["walk.json is not valid JSON."] });
    await preparer.prepare(session());
    expect(await preparer.afterTurn(session(), { finished: false, addNote: (text) => notes.push(text) })).toBeNull();
    expect(notes).toHaveLength(1);
  });

  test("a turn with a failed snapshot, or no start, skips the check of widget data", async () => {
    const sync = new FakeSync();
    let checks = 0;
    const preparer = assistant(silentRunner, sync, [], {
      checkWidgetData: () => {
        checks += 1;
        return ["broken"];
      },
    });
    expect(await preparer.afterTurn(session(), finishedTurn)).toBeNull();
    await preparer.prepare(session());
    expect(await preparer.afterTurn(session(), finishedTurn)).toBeNull();
    expect(checks).toBe(0);
  });

  test("a check of widget data that throws never fails the turn", async () => {
    const sync = new FakeSync();
    sync.changed = ["Life/Habits/walk.json"];
    const logged: string[] = [];
    const preparer = assistant(silentRunner, sync, logged, {
      checkWidgetData: () => {
        throw new Error("The disk is gone.");
      },
    });
    await preparer.prepare(session());
    expect(await preparer.afterTurn(session(), finishedTurn)).toBeNull();
    expect(logged[0]).toContain("The disk is gone.");
  });

  test("a vault with no pskill runs no check", async () => {
    const runner = new FakeRunner(() => ({ exitCode: 0, stdout: "", stderr: "" }));
    await assistant(runner).afterTurn(session(), finishedTurn);
    expect(runner.runs).toEqual([]);
  });
});
