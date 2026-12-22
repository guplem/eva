import { describe, expect, test } from "bun:test";
import { repositoryTypeInfo } from "../../../../../../src/core/projects/repository-catalog.ts";
import { defaultConfig } from "../../../../../../src/core/settings/home.ts";
import type { PublicSettings } from "../../../../../../src/core/settings/live-settings.ts";
import {
  repositoryNotes,
  stepProblems,
  unavailableSteps,
  unavailableTypes,
} from "../../../../../../src/frontends/web/client/projects/new-project-form.ts";

const secretsSet = {
  githubToken: true,
  telegramBotToken: false,
  claudeOauthToken: true,
  claudeProviderKey: false,
  googleOauthClientId: true,
  googleOauthClientSecret: true,
  localApiToken: true,
};
const ready: PublicSettings = {
  config: {
    ...defaultConfig,
    google: {
      ...defaultConfig.google,
      email: "person@example.com",
      access: { ...defaultConfig.google.access, drive: "full" },
    },
  },
  secretsSet,
};

describe("unavailableSteps", () => {
  test("offers both steps when GitHub and Drive with full access are set up", () => {
    expect(unavailableSteps(ready)).toEqual({ github: null, drive: null });
  });

  test("says what each missing setup is", () => {
    const google = ready.config.google;
    expect(unavailableSteps({ ...ready, secretsSet: { ...secretsSet, githubToken: false } }).github).toContain(
      "Log in to GitHub",
    );
    const withGoogle = (changes: Partial<typeof google>): string | null =>
      unavailableSteps({ ...ready, config: { ...ready.config, google: { ...google, ...changes } } }).drive;
    expect(withGoogle({ email: null })).toContain("Log in to Google");
    expect(withGoogle({ services: ["calendar"] })).toContain("Settings > Connections > Google");
    expect(withGoogle({ access: defaultConfig.google.access })).toContain("Read and change");
  });
});

describe("the repository choices", () => {
  test("a type that needs GitHub is unavailable, with the reason, until Eva has a GitHub login", () => {
    expect(unavailableTypes(ready)).toEqual({ standard: null, "vibe-coded": null, widget: null });
    const reasons = unavailableTypes({ ...ready, secretsSet: { ...secretsSet, githubToken: false } });
    expect(reasons["vibe-coded"]).toContain("Log in to GitHub");
  });

  test("only a private vibe-coded repository warns, and only a public one says that anyone reads it", () => {
    expect(repositoryNotes("standard", "private")).toEqual({ warning: null, note: null });
    expect(repositoryNotes("vibe-coded", "private").warning).toContain("CI minutes");
    expect(repositoryNotes("vibe-coded", "private").warning).toContain("paid plan");
    expect(repositoryNotes("vibe-coded", "public")).toEqual({
      warning: null,
      note: expect.stringContaining("Anyone can read") as string,
    });
    expect(repositoryNotes("standard", "public").warning).toBeNull();
  });

  test("a widget is public by default; a private one warns that Pages and the merge rules need a paid plan", () => {
    expect(repositoryTypeInfo("widget")?.defaultVisibility).toBe("public");
    expect(unavailableTypes({ ...ready, secretsSet: { ...secretsSet, githubToken: false } }).widget).toContain(
      "Log in to GitHub",
    );
    expect(repositoryNotes("widget", "private").warning).toContain("Pages");
    expect(repositoryNotes("widget", "private").warning).toContain("paid plan");
    expect(repositoryNotes("widget", "public").warning).toBeNull();
  });
});

describe("stepProblems", () => {
  test("names each failed step, and nothing for a step that worked or did not run", () => {
    const url = { url: "https://github.com/you/x" };
    expect(
      stepProblems({ projectId: "x", github: url, drive: null, setup: { sessionId: null, problems: [] }, chat: null }),
    ).toEqual([]);
    expect(
      stepProblems({
        projectId: "x",
        github: { problem: "Name taken." },
        drive: { problem: "No Drive." },
        setup: null,
        chat: null,
      }),
    ).toEqual([
      "Eva could not create the GitHub repository: Name taken.",
      "Eva could not create the Drive folder: No Drive.",
    ]);
    expect(
      stepProblems({
        projectId: "x",
        github: url,
        drive: null,
        setup: { sessionId: "s", problems: ["Labels: No."] },
        chat: null,
      }),
    ).toEqual([
      "Eva could not finish part of the repository setup. The setup chat in the project tries again: Labels: No.",
    ]);
    expect(
      stepProblems({
        projectId: "x",
        github: url,
        drive: null,
        setup: { sessionId: null, problems: ["Labels: No."] },
        chat: null,
      }),
    ).toEqual(["Eva could not finish the repository setup: Labels: No."]);
  });

  test("names the first chat of a specialist that did not start (#703)", () => {
    const base = { projectId: "x", github: null, drive: null, setup: null };
    expect(stepProblems({ ...base, chat: { sessionId: "s" } })).toEqual([]);
    expect(stepProblems({ ...base, chat: { problem: "No engine is ready." } })).toEqual([
      "Eva could not open a chat with the specialist: No engine is ready.",
    ]);
  });
});
