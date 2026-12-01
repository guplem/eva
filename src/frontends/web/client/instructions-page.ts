/**
 * The guide page "What Eva reads": each text of Eva's instructions, as this build ships it, grouped
 * by the moment it loads. The page imports the real files, so it never drifts from them.
 * The client cannot read the core's lists of these files, which use the file system, so a test
 * checks that this list holds each rule file of the vault template and each of Eva's skills.
 */
import basePrompt from "../../../core/modes/assistant-base-prompt.md" with { type: "text" };
import vaultMap from "../../../../templates/vault/AGENTS.md" with { type: "text" };
import assistantRules from "../../../../templates/vault/.eva/assistant.md" with { type: "text" };
import evaFolderRules from "../../../../templates/vault/.eva/AGENTS.md" with { type: "text" };
import projectsRules from "../../../../templates/vault/Projects/AGENTS.md" with { type: "text" };
import casesRules from "../../../../templates/vault/Life/Cases/AGENTS.md" with { type: "text" };
import diaryRules from "../../../../templates/vault/Life/Diary/AGENTS.md" with { type: "text" };
import healthRules from "../../../../templates/vault/Life/Health/AGENTS.md" with { type: "text" };
import inventoryRules from "../../../../templates/vault/Life/Inventory/AGENTS.md" with { type: "text" };
import peopleRules from "../../../../templates/vault/Life/People/AGENTS.md" with { type: "text" };
import periodsRules from "../../../../templates/vault/Life/Periods/AGENTS.md" with { type: "text" };
import petsRules from "../../../../templates/vault/Life/Pets/AGENTS.md" with { type: "text" };
import providersRules from "../../../../templates/vault/Life/Providers/AGENTS.md" with { type: "text" };
import aboutMeSkill from "../../../../templates/eva-core/skills/about-me/SKILL.md" with { type: "text" };
import evaHelpSkill from "../../../../templates/eva-core/skills/eva-help/SKILL.md" with { type: "text" };
import evaIssueSkill from "../../../../templates/eva-core/skills/eva-issue/SKILL.md" with { type: "text" };
import evaRulesSkill from "../../../../templates/eva-core/skills/eva-rules/SKILL.md" with { type: "text" };
import mapsLinkSkill from "../../../../templates/eva-core/skills/maps-link/SKILL.md" with { type: "text" };
import scheduleSkill from "../../../../templates/eva-core/skills/schedule/SKILL.md" with { type: "text" };
import showPageSkill from "../../../../templates/eva-core/skills/show-page/SKILL.md" with { type: "text" };
import vaultUpgradeSkill from "../../../../templates/eva-core/skills/vault-upgrade/SKILL.md" with { type: "text" };
import { closesFence, listMarkerPattern, openingFencePattern } from "../../markdown-fence.ts";
import { evaRepository } from "../../../shared/version.ts";

export interface InstructionText {
  /** The file's path in the repository. */
  readonly path: string;
  /** The heading of the text on the page. */
  readonly title: string;
  /** One sentence: when Eva reads the text. */
  readonly when: string;
  /** The text, without a skill's front matter. */
  readonly markdown: string;
}

type Moment = "always" | "folder" | "skill";

interface Group {
  readonly moment: Moment;
  readonly heading: string;
  readonly intro: string;
}

const groups: readonly Group[] = [
  {
    moment: "always",
    heading: "In every Assistant chat",
    intro:
      "These texts reach Eva before every message of an Assistant chat. When two rules disagree, your rules win over the base prompt.",
  },
  {
    moment: "folder",
    heading: "When Eva works in a folder",
    intro:
      "Eva's prompt tells her to read the `AGENTS.md` of a folder before she creates or changes a file in it. With Claude Code, the engine also loads it when Eva reads a file in that folder.",
  },
  {
    moment: "skill",
    heading: "When Eva uses a skill",
    intro:
      "A skill is a set of steps for one kind of task. Each chat sees only the description of each skill. Eva reads the full text when a request fits the description. A skill in the vault's `.eva/skills/` with the same name replaces Eva's own. The `vault-upgrade` skill also reads its list of changes and the older texts of the vault, which this page leaves out.",
  },
];

const vaultTemplate = "templates/vault";

function folderText(folder: string, title: string, markdown: string): InstructionText & { moment: Moment } {
  return {
    moment: "folder",
    path: `${vaultTemplate}/${folder}/AGENTS.md`,
    title,
    when: `Eva reads it before she creates or changes a file in \`${folder}/\`.`,
    markdown,
  };
}

/** A skill's front matter, which a parser reads, becomes the sentence of when Eva uses it. */
function skillText(name: string, file: string): InstructionText & { moment: Moment } {
  const text = file.replaceAll("\r\n", "\n").replaceAll("{{evaRepository}}", evaRepository);
  const frontMatter = /^---\n([\s\S]*?)\n---\n*/.exec(text);
  const description = /^description:\s*(.*)$/m.exec(frontMatter?.[1] ?? "")?.[1]?.trim() ?? "";
  return {
    moment: "skill",
    path: `templates/eva-core/skills/${name}/SKILL.md`,
    title: name,
    when: `Used when the request fits its description: ${description}`,
    markdown: text.slice(frontMatter?.[0].length ?? 0),
  };
}

const texts: readonly (InstructionText & { moment: Moment })[] = [
  {
    moment: "always",
    path: "src/core/modes/assistant-base-prompt.md",
    title: "Eva's base prompt",
    when: "Eva's code sends it with every chat, as the chat's main instructions.",
    // As the core does, so a fork names its own repository.
    markdown: basePrompt.replaceAll("{{evaRepository}}", evaRepository),
  },
  {
    moment: "always",
    path: `${vaultTemplate}/.eva/assistant.md`,
    title: "Your rules for Eva",
    when: "Comes right after the base prompt. You change it in Settings or by asking Eva.",
    markdown: assistantRules,
  },
  {
    moment: "always",
    path: `${vaultTemplate}/AGENTS.md`,
    title: "The vault map",
    when: "The engine loads it from the root of the vault. It says where each thing goes, and holds your personal rules.",
    markdown: vaultMap,
  },
  folderText(".eva", "Eva's folder", evaFolderRules),
  folderText("Projects", "Projects", projectsRules),
  folderText("Life/Cases", "Cases", casesRules),
  folderText("Life/Diary", "Diary", diaryRules),
  folderText("Life/Health", "Health", healthRules),
  folderText("Life/Inventory", "Inventory", inventoryRules),
  folderText("Life/People", "People", peopleRules),
  folderText("Life/Periods", "Periods", periodsRules),
  folderText("Life/Pets", "Pets", petsRules),
  folderText("Life/Providers", "Providers", providersRules),
  skillText("about-me", aboutMeSkill),
  skillText("eva-help", evaHelpSkill),
  skillText("eva-issue", evaIssueSkill),
  skillText("eva-rules", evaRulesSkill),
  skillText("maps-link", mapsLinkSkill),
  skillText("schedule", scheduleSkill),
  skillText("show-page", showPageSkill),
  skillText("vault-upgrade", vaultUpgradeSkill),
];

export const instructionTexts: readonly InstructionText[] = texts;

/** Levels 2 and 3 hold the page's tree. A text's own headings go below them, so the list of parts shows only the tree. */
const textLevelShift = 3;

/** Moves each heading down by `by` levels, at most to level six. A line in a code block stays as it is. */
export function lowerHeadings(markdown: string, by: number): string {
  let openFence: string | null = null;
  return markdown
    .split("\n")
    .map((line) => {
      if (openFence !== null) {
        if (closesFence(line, openFence)) openFence = null;
        return line;
      }
      // A fence can open on a list item's own line.
      const fence = openingFencePattern.exec(line.replace(listMarkerPattern, ""));
      if (fence) {
        openFence = fence[2] ?? "```";
        return line;
      }
      const heading = /^(#{1,6})(\s.*)$/.exec(line);
      if (heading === null) return line;
      const level = Math.min(6, (heading[1] ?? "").length + by);
      return `${"#".repeat(level)}${heading[2] ?? ""}`;
    })
    .join("\n");
}

const intro = `# What Eva reads

This page shows each text that tells Eva how to work, in full, as this version of Eva ships it. Your vault starts with the same texts. When you or Eva change \`AGENTS.md\` or \`.eva/assistant.md\` in your vault, Eva reads your version. Setup puts your notes language in place of \`{{notesLanguage}}\` in the vault map.

Eva's code also adds short parts to the prompt of each chat, after your rules: your pinned files, your format settings, the outward actions that need your approval or that are off, the widgets that are on, and, in the first new chat after a vault upgrade becomes available, a line about it. Each message starts with your local time. To see the exact texts that one chat read, with your vault's own versions, open the details of that chat.

A Project chat reads none of these texts. It sees only the project's own instruction files, and, in a clone, one line that says where the project's notes are, as [How Eva works inside](https://github.com/${evaRepository}/blob/main/docs/guide/how-eva-works.md#the-kinds-of-chat) explains.`;

function textSection(text: InstructionText): string {
  const link = `https://github.com/${evaRepository}/blob/main/${text.path}`;
  return [
    `### ${text.title}`,
    `**When:** ${text.when}\n\n**File:** [\`${text.path}\`](${link})`,
    lowerHeadings(text.markdown.replaceAll("\r\n", "\n").trim(), textLevelShift),
  ].join("\n\n");
}

export const instructionsMarkdown: string = [
  intro,
  ...groups.map((group) =>
    [`## ${group.heading}`, group.intro, ...texts.filter((text) => text.moment === group.moment).map(textSection)].join(
      "\n\n",
    ),
  ),
].join("\n\n");
