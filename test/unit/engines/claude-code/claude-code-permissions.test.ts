import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeCodeEngine } from "../../../../src/engines/claude-code/claude-code-adapter.ts";
import { describeClaudePermissions } from "../../../../src/engines/claude-code/claude-code-permissions.ts";
import {
  defaultOutwardActionLevels,
  outwardActionWordsByLevel,
  outwardLevelChangeWords,
} from "../../../../src/shared/outward-actions.ts";
import type { ChatPermissions, EnginePermissions } from "../../../../src/shared/permissions.ts";

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-claude-permissions-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function chat(permissions: EnginePermissions, kind: ChatPermissions["chat"]): ChatPermissions {
  const found = permissions.chats.find((entry) => entry.chat === kind);
  if (found === undefined) throw new Error(`No ${kind} chat.`);
  return found;
}

const noRules = { vaultFolder: null, environment: {}, outwardActionLevels: defaultOutwardActionLevels };

describe("describeClaudePermissions", () => {
  test("in auto mode, an Assistant chat asks before each action that reaches other people", () => {
    const permissions = describeClaudePermissions("auto", noRules);
    expect(permissions.mode).toEqual({ value: "auto", words: "Auto" });
    expect(chat(permissions, "assistant").asks).toEqual(outwardActionWordsByLevel(defaultOutwardActionLevels).ask);
    expect(chat(permissions, "assistant").blocks.join(" ")).toContain("safety check");
    expect(chat(permissions, "assistant").runs.join(" ")).toContain(".eva/");
    // Issue #451: curl sends data without -X too, so the words name the data flags.
    expect(chat(permissions, "assistant").asks.join(" ")).toContain("curl or gh api with data");
    // Issue #440: Eva's work runs a turn later on its own, so a change to it asks first (#1417).
    expect(chat(permissions, "assistant").asks.join(" ")).toContain(".eva/Things/");
  });

  test("the levels move each category between runs, asks and blocks (#914)", () => {
    const levels = { ...defaultOutwardActionLevels, pushCode: "allow", sendData: "deny" } as const;
    const assistant = chat(describeClaudePermissions("auto", { ...noRules, outwardActionLevels: levels }), "assistant");
    expect(assistant.runs).toContain("Push code: git push");
    expect(assistant.asks.join(" ")).not.toContain("Push code");
    expect(assistant.asks).toContain(outwardLevelChangeWords);
    expect(assistant.blocks.join(" ")).toContain("Send data over the network");
    expect(assistant.asks.join(" ")).not.toContain("Send data over the network");
  });

  test("in bypass mode, a trusted chat asks nothing, an Assistant chat keeps the levels, and an untrusted clone uses auto", () => {
    const permissions = describeClaudePermissions("bypassPermissions", noRules);
    expect(permissions.mode?.value).toBe("bypassPermissions");
    expect(chat(permissions, "assistant").asks).toEqual(outwardActionWordsByLevel(defaultOutwardActionLevels).ask);
    expect(chat(permissions, "assistant").runs.join(" ")).not.toContain("reaches other people");
    expect(chat(permissions, "trusted-project").asks).toEqual([]);
    expect(chat(permissions, "untrusted-project").asks).not.toEqual([]);
    expect(chat(permissions, "untrusted-project").note).toContain("Auto");
  });

  test("reads the person's own rules from the machine and the vault, and tolerates a bad file", () => {
    const configFolder = join(folder, "claude");
    mkdirSync(configFolder);
    writeFileSync(
      join(configFolder, "settings.json"),
      JSON.stringify({ permissions: { allow: ["Bash(npm test:*)", 7], deny: ["Read(./.env)"], defaultMode: "plan" } }),
    );
    const vault = join(folder, "vault");
    mkdirSync(join(vault, ".claude"), { recursive: true });
    writeFileSync(join(vault, ".claude", "settings.json"), "{ not json");

    const permissions = describeClaudePermissions("auto", {
      vaultFolder: vault,
      environment: { CLAUDE_CONFIG_DIR: configFolder },
      outwardActionLevels: defaultOutwardActionLevels,
    });

    expect(permissions.personRules).toEqual([
      {
        place: "machine",
        file: join(configFolder, "settings.json"),
        state: "ok",
        allow: ["Bash(npm test:*)"],
        ask: [],
        deny: ["Read(./.env)"],
      },
      { place: "vault", file: ".claude/settings.json", state: "invalid", allow: [], ask: [], deny: [] },
    ]);
  });

  test("lists a missing file, so the person sees where a rule would go", () => {
    const permissions = describeClaudePermissions("auto", {
      vaultFolder: join(folder, "vault"),
      environment: { CLAUDE_CONFIG_DIR: join(folder, "claude") },
      outwardActionLevels: defaultOutwardActionLevels,
    });
    expect(permissions.personRules?.map((rules) => rules.state)).toEqual(["missing", "missing"]);
  });

  test("the engine describes the mode it runs with", () => {
    const engine = new ClaudeCodeEngine({ executable: "claude", permissionMode: "bypassPermissions" });
    expect(engine.describePermissions(noRules).mode?.value).toBe("bypassPermissions");
    expect(new ClaudeCodeEngine({ executable: "claude" }).describePermissions(noRules).mode?.value).toBe("auto");
  });
});
