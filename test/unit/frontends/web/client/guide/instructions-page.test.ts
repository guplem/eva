import { describe, expect, test } from "bun:test";
import {
  instructionTexts,
  instructionsMarkdown,
  lowerHeadings,
} from "../../../../../../src/frontends/web/client/guide/instructions-page.ts";
import {
  guidePageOf,
  headingSlug,
  renderedGuide,
  searchGuide,
} from "../../../../../../src/frontends/web/client/guide/guide.ts";
import { vaultTemplateFiles } from "../../../../../../src/core/vault/vault-template.ts";
import { evaCoreSkillNames } from "../../../../../../src/core/modes/eva-core.ts";
import { evaRepository } from "../../../../../../src/shared/version.ts";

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

  test("shows each skill's description as the moment it is used, and its title as its heading", () => {
    const skills = instructionTexts.filter((text) => text.path.includes("/skills/"));
    expect(skills.length).toBe(evaCoreSkillNames.length);
    for (const skill of skills) {
      expect(skill.markdown.startsWith("---"), skill.path).toBe(false);
      // A folded or quoted YAML value would show its marker, not the description.
      expect(skill.when, skill.path).toMatch(/when a request fits its description: [A-Z]/);
      expect(skill.title, skill.path).not.toMatch(/^[a-z-]+$/);
    }
  });

  test("shows each text's title once, as its heading", () => {
    const cases = instructionTexts.find((text) => text.path.endsWith("Life/Cases/AGENTS.md"));
    expect(cases?.title).toBe("The Cases folder");
    expect(cases?.markdown).not.toMatch(/^# Cases/m);
  });

  test("holds no relative link, which would point at the wrong file on GitHub", () => {
    for (const text of instructionTexts) expect(text.markdown, text.path).not.toMatch(/\]\((?!https?:|mailto:|#)/);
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

  test("gives each part of the tree the plain id of its title, whatever the texts hold", () => {
    const page = guidePageOf("instructions");
    if (page === undefined) throw new Error("no page");
    const tree = renderedGuide(page).sections.filter((section) => section.slug !== null);
    for (const section of tree) expect(section.slug, section.title).toBe(headingSlug(section.title));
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

  test("moves an indented heading too, as the renderer reads it", () => {
    expect(lowerHeadings("  # A", 3)).toBe("  #### A");
  });

  test("reads a text with Windows line ends", () => {
    expect(lowerHeadings("# A\r\n## B", 3)).toBe("#### A\n##### B");
  });

  test("leaves a line that only starts with a hash, such as a tag", () => {
    expect(lowerHeadings("#tag here", 3)).toBe("#tag here");
  });
});
