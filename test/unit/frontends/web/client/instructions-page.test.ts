import { describe, expect, test } from "bun:test";
import {
  instructionTexts,
  instructionsMarkdown,
  lowerHeadings,
} from "../../../../../src/frontends/web/client/instructions-page.ts";
import { guidePageOf, renderedGuide, searchGuide } from "../../../../../src/frontends/web/client/guide.ts";
import { vaultTemplateFiles } from "../../../../../src/core/vault/vault-template.ts";
import { evaCoreSkillNames } from "../../../../../src/core/modes/eva-core.ts";
import { evaRepository } from "../../../../../src/shared/version.ts";

const pagePaths = instructionTexts.map((text) => text.path);

describe("the page of what Eva reads", () => {
  // The page imports each file by hand: the client cannot read the core's lists, which use the file system.
  test("shows each rule file of the vault template", () => {
    const answers = { name: "Alex", notesLanguage: "English", topics: [] };
    const ruleFiles = Object.keys(vaultTemplateFiles(answers)).filter(
      (path) => path === ".eva/assistant.md" || path === "AGENTS.md" || path.endsWith("/AGENTS.md"),
    );
    expect(ruleFiles.length).toBeGreaterThan(5);
    for (const path of ruleFiles) expect(pagePaths, path).toContain(`templates/vault/${path}`);
  });

  test("shows each of Eva's own skills, and the base prompt", () => {
    for (const name of evaCoreSkillNames)
      expect(pagePaths, name).toContain(`templates/eva-core/skills/${name}/SKILL.md`);
    expect(pagePaths).toContain("src/core/modes/assistant-base-prompt.md");
  });

  test("shows each text once", () => {
    expect(new Set(pagePaths).size).toBe(pagePaths.length);
  });

  test("puts each text under its own heading, with a link to its file", () => {
    for (const text of instructionTexts) {
      expect(instructionsMarkdown).toContain(`### ${text.title}\n`);
      expect(instructionsMarkdown).toContain(`https://github.com/${evaRepository}/blob/main/${text.path}`);
    }
  });

  test("shows a skill's description as the moment it is used, not as front matter", () => {
    const skill = instructionTexts.find((text) => text.path.endsWith("/schedule/SKILL.md"));
    expect(skill?.markdown.startsWith("---")).toBe(false);
    expect(skill?.when).toMatch(/^Used when/);
  });

  test("gives the skills the name of this Eva's repository, as Eva does", () => {
    expect(instructionsMarkdown).not.toContain("{{evaRepository}}");
    expect(instructionsMarkdown).toContain(`https://github.com/${evaRepository}/tree/main/docs/guide`);
  });

  test("lists only the tree on the page's own list of parts", () => {
    const page = guidePageOf("instructions");
    expect(page).toBeDefined();
    if (page === undefined) return;
    const sections = renderedGuide(page).sections.filter((section) => section.slug !== null);
    const titles = sections.map((section) => section.title);
    for (const text of instructionTexts) expect(titles).toContain(text.title);
    expect(titles).not.toContain("You are Eva");
  });

  test("the search finds a word of a text, in that text's part", () => {
    const found = searchGuide("trusted friend");
    expect(found.some((match) => match.page === "instructions" && match.title === "Your rules for Eva")).toBe(true);
  });
});

describe("lowerHeadings", () => {
  test("moves each heading down, and stops at level six", () => {
    expect(lowerHeadings("# A\n\n## B\n\n#### D", 3)).toBe("#### A\n\n##### B\n\n###### D");
  });

  test("leaves a line in a code block as it is", () => {
    expect(lowerHeadings("```bash\n# a comment\n```\n# A", 3)).toBe("```bash\n# a comment\n```\n#### A");
  });

  test("leaves a code block that opens on a list item as it is", () => {
    expect(lowerHeadings("- ```\n# a comment\n```", 3)).toBe("- ```\n# a comment\n```");
  });

  test("leaves a line that only starts with a hash, such as a tag", () => {
    expect(lowerHeadings("#tag here", 3)).toBe("#tag here");
  });
});
