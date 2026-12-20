import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homePaths, type HomePaths } from "../../../../src/core/settings/home.ts";
import { runMigrations } from "../../../../src/core/migrations/migration-runner.ts";
import { migrations } from "../../../../src/core/migrations/migrations.ts";
import { standardBriefing } from "../../../../src/core/migrations/standard-briefing.ts";
import {
  briefingPromptInVault,
  frozenBriefingPrompt,
} from "../../../../src/core/migrations/briefing-prompt-in-vault.ts";
import { contentHash, templateHistory } from "../../../../src/core/vault/template-alignment.ts";

let root: string;
let paths: HomePaths;
let vault: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "eva-briefing-prompt-"));
  paths = homePaths(join(root, "home"));
  vault = join(root, "vault");
  mkdirSync(join(vault, ".eva", "Things"), { recursive: true });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const thingPath = (name: string): string => join(vault, ".eva", "Things", `${name}.thing.md`);
const header = "---\nid: morning\nstandard: morning-briefing\nmodel: sonnet\n---\n";

function migrate(list = [briefingPromptInVault]): { applied: string[]; later: string[] } {
  const now = new Date("2026-12-20T09:00:00Z");
  const result = runMigrations({
    store: "vault",
    migrations: list,
    paths,
    vaultPath: vault,
    version: "7.1.0",
    now: () => now,
  });
  if (result.kind !== "done") throw new Error(`unexpected ${result.kind}: ${JSON.stringify(result)}`);
  return { applied: result.applied, later: result.later };
}

test("an empty briefing gets the standard prompt as its body, and keeps its header", () => {
  writeFileSync(thingPath("Morning briefing"), header);
  expect(migrate().applied).toEqual([briefingPromptInVault.id]);
  expect(readFileSync(thingPath("Morning briefing"), "utf-8")).toBe(`${header}${frozenBriefingPrompt}\n`);
});

test("a briefing with the person's additions gets the standard prompt, then the additions", () => {
  writeFileSync(thingPath("Briefing"), `${header}\nAdd the football results.\n`);
  migrate();
  expect(readFileSync(thingPath("Briefing"), "utf-8")).toBe(
    `${header}${frozenBriefingPrompt}\n\nThe person adds:\n\nAdd the football results.\n`,
  );
});

test("a briefing that already holds the prompt keeps its body", () => {
  const full = `${header}${frozenBriefingPrompt}\n\nMy line.\n`;
  writeFileSync(thingPath("Morning briefing"), full);
  migrate();
  expect(readFileSync(thingPath("Morning briefing"), "utf-8")).toBe(full);
});

test("a briefing with Windows line ends keeps them", () => {
  writeFileSync(thingPath("Morning briefing"), header.replaceAll("\n", "\r\n"));
  migrate();
  const text = readFileSync(thingPath("Morning briefing"), "utf-8");
  expect(text.replaceAll("\r\n", "\n")).toBe(`${header}${frozenBriefingPrompt}\n`);
  expect(text.replaceAll("\r\n", "")).not.toContain("\n");
});

test("a Thing without the key standard keeps its body", () => {
  const own = "---\nid: morning\n---\nMy own briefing.\n";
  writeFileSync(thingPath("Morning briefing"), own);
  expect(migrate().applied).toEqual([briefingPromptInVault.id]);
  expect(readFileSync(thingPath("Morning briefing"), "utf-8")).toBe(own);
});

test("a briefing whose header YAML cannot read waits for its repair", () => {
  writeFileSync(thingPath("Morning briefing"), "---\nid: morning\nstandard: morning-briefing\nbad: [\n---\n");
  expect(migrate().later).toEqual([briefingPromptInVault.id]);
});

test("it waits while the schedules are not Things yet", () => {
  writeFileSync(join(vault, ".eva", "schedules.json"), "[]");
  expect(migrate().later).toEqual([briefingPromptInVault.id]);
});

test("a new vault gets the briefing with the standard prompt in its body", () => {
  migrate([standardBriefing, briefingPromptInVault]);
  expect(readFileSync(thingPath("Morning briefing"), "utf-8")).toEndWith(`---\n${frozenBriefingPrompt}\n`);
});

test("it runs after the standard briefing, and the template alignment knows its text", () => {
  expect(migrations.indexOf(briefingPromptInVault)).toBe(migrations.indexOf(standardBriefing) + 1);
  expect(templateHistory["standard:morning-briefing"]).toContain(contentHash(frozenBriefingPrompt));
});
