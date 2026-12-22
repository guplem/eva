import { afterEach, beforeEach } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Project } from "../../../../src/core/projects/project-catalog.ts";
import type { LastLocation } from "../../../../src/core/vault/about-me.ts";
import { WidgetApprovals } from "../../../../src/core/widgets/widget-approvals.ts";
import { WidgetCopies } from "../../../../src/core/widgets/widget-copies.ts";
import { widgetTheme } from "../../../../src/core/widgets/widget-policy.ts";
import type { Widgets } from "../../../../src/core/widgets/widgets.ts";
import { type WidgetsOptions } from "../../../../src/core/widgets/widgets.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { createGitSandbox, gitEnvironment, gitHookTimeoutMs, type GitSandbox } from "../../../support/git-sandbox.ts";

export const habitsId = "example-owner/habits";

export const ownHosts = ["127.0.0.1", "localhost"];

export const theme = widgetTheme("dark", { "--bg": "#000000" });

export const manifest = {
  contract: 1,
  name: "Habits",
  size: "medium",
  inputs: [
    {
      id: "title",
      type: "text",
      label: "Title",
      description: "The heading.",
      why: "The widget shows it.",
      required: false,
    },
    {
      id: "habits",
      type: "folder",
      label: "Habits folder",
      description: "One file for each habit.",
      why: "The widget shows and checks your habits.",
      required: true,
      access: "write",
      schema: "schemas/habits.json",
      files: "*.json",
    },
    {
      id: "location",
      type: "eva-location",
      label: "Location",
      description: "Your last location.",
      why: "The widget shows where you are.",
      required: false,
    },
  ],
  hosts: [{ url: "https://api.example.com", why: "The widget reads the weather." }],
};

export const habitSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: { name: { type: "string" }, checks: { type: "array" } },
};

export function commit(files: Readonly<Record<string, string>>): string {
  for (const [path, content] of Object.entries(files)) sandbox.write(work, path, content);
  sandbox.git(work, "add", "-A");
  sandbox.git(work, "commit", "-q", "-m", "widget");
  sandbox.git(work, "push", "-q", "origin", "main");
  return sandbox.git(work, "rev-parse", "HEAD");
}

export function vaultFile(path: string, content: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), content);
}

export function text(body: string | Uint8Array | undefined): string {
  return typeof body === "string" ? body : Buffer.from(body ?? new Uint8Array()).toString();
}

export function project(repos: readonly string[], types: Readonly<Record<string, string>>): Project {
  return { frontMatter: { repos, repoTypes: types } } as unknown as Project;
}

export async function approveHabits(
  values: Record<string, string | number | boolean> = { habits: "Life/Habits" },
): Promise<string> {
  const review = await knobs.widgets().review(habitsId, ownHosts);
  await knobs.widgets().approve(habitsId, review.commit, values, ownHosts);
  const token = knobs.widgets().frames(theme, [])[0]?.token;
  if (token === null || token === undefined) throw new Error("The widget must have a token.");
  return token;
}

/** What each test file keeps for itself, since its tests change it. */
export interface WidgetsKnobs {
  now: () => Date;
  location: () => LastLocation | null;
  projects: () => Project[];
  widgets: () => Widgets;
}

let knobs: WidgetsKnobs;
export let sandbox: GitSandbox;
export let work: string;
export let folder: string;
export let vault: string;

/** The options of the widgets under test; the file passes its own clock, location and projects. */
export function createWidgetsOptions(): WidgetsOptions {
  return {
    vaultPath: vault,
    approvals: new WidgetApprovals(join(folder, "state", "widget-approvals.json")),
    copies: new WidgetCopies({
      folder: join(folder, "widgets"),
      runner: systemProcessRunner,
      environment: gitEnvironment,
      remoteOf: () => sandbox.remote,
    }),
    projects: () => knobs.projects(),
    baseWidgets: [
      { url: "https://github.com/example-owner/base-widget", name: "Base" },
      { url: "not an address", name: "Broken" },
    ],
    location: () => knobs.location(),
    exclusive: (work) => Promise.resolve().then(work),
    redact: (value) => value.replaceAll("ghp_secret", "[hidden]"),
    now: () => knobs.now(),
  };
}

/** Gives each test a widget repository, and a vault folder; `given` is the state that the file keeps. */
export function useWidgetsFolders(given: WidgetsKnobs): void {
  beforeEach(() => {
    knobs = given;
    sandbox = createGitSandbox();
    work = sandbox.clone("work");
    commit({
      "eva-widget.json": JSON.stringify(manifest),
      "schemas/habits.json": JSON.stringify(habitSchema),
      "index.html": "<p>habits</p>",
      "main.js": "console.log(1);",
      "config.json": '{"habits":"mock"}',
      "data/habits/index.json": '["mock.json"]',
      "eva/theme.css": ":root{}",
    });
    folder = mkdtempSync(join(tmpdir(), "eva-widgets-"));
    vault = join(folder, "vault");
    vaultFile("Life/Habits/walk.json", JSON.stringify({ name: "Walk", checks: [], streak: 2 }));
    vaultFile("Life/About me.md", "# About me\n");
    vaultFile("Notes/other.json", "{}");
    mkdirSync(join(vault, ".eva"), { recursive: true });
  }, gitHookTimeoutMs);
  afterEach(() => {
    sandbox.dispose();
    rmSync(folder, { recursive: true, force: true });
  });
}
