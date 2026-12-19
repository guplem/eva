import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { upgradeTemplateTexts } from "../../../../src/core/vault/vault-template.ts";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EvaCore, evaCoreFiles, evaCoreSkillNames } from "../../../../src/core/modes/eva-core.ts";
import { evaRepository } from "../../../../src/shared/version.ts";

let engines: string;
beforeEach(() => {
  engines = mkdtempSync(join(tmpdir(), "eva-core-"));
});
afterEach(() => {
  rmSync(engines, { recursive: true, force: true });
});

const skillsIn = (folder: string): string[] => readdirSync(join(folder, "skills")).sort();

describe("eva-core", () => {
  test("ships Eva's eleven skills and a manifest named eva-core", () => {
    expect(evaCoreSkillNames).toEqual([
      "about-me",
      "clarify",
      "eva-help",
      "eva-issue",
      "eva-rules",
      "eva-work",
      "maps-link",
      "show-page",
      "things",
      "things-migration",
      "vault-upgrade",
    ]);
    const files = evaCoreFiles();
    expect(JSON.parse(files[".claude-plugin/plugin.json"] ?? "")).toMatchObject({ name: "eva-core" });
    for (const name of evaCoreSkillNames) expect(files[`skills/${name}/SKILL.md`]).toContain(`\nname: ${name}\n`);
    // The vault upgrade keeps the setup placeholders of the template on purpose: one matches any value.
    const filled = Object.entries(files).filter(([path]) => !path.startsWith("skills/vault-upgrade/"));
    expect(filled.map(([, text]) => text).join("\n")).not.toContain("{{");
  });

  test("vault-upgrade carries its CHANGELOG, the newest template, and every shipped version of the replaced files (#773)", () => {
    const files = evaCoreFiles();
    expect(files["skills/vault-upgrade/CHANGELOG.md"]).toContain("## v3");
    for (const [path, text] of Object.entries(upgradeTemplateTexts)) {
      expect(files[`skills/vault-upgrade/template/${path}`]).toBe(text);
    }
    // When a replaced file of the template changes, run scripts/vault-template-history.ts.
    for (const path of ["AGENTS.md", "README.md", ".eva/assistant.md", "Life/About me.md"]) {
      const shipped = Object.entries(files)
        .filter(([file]) => file.startsWith(`skills/vault-upgrade/shipped/${path}/`))
        .map(([, text]) => text);
      expect(shipped.length).toBeGreaterThan(1);
      expect(shipped).toContain(upgradeTemplateTexts[path] ?? "");
    }
    expect(files["skills/vault-upgrade/shipped/AGENTS.md/01.md"]).toBeDefined();
    const skill = files["skills/vault-upgrade/SKILL.md"] ?? "";
    for (const step of ["start", "finish", "drop", "undo"]) expect(skill).toContain(`eva vault-upgrade ${step}`);
    for (const rule of ["byte for byte", "Yolo mode", "one message", "git mv", "git status --ignored"])
      expect(skill).toContain(rule);
  });

  test("eva-issue holds the issue procedure, in Eva's own repository (#771)", () => {
    const skill = evaCoreFiles()["skills/eva-issue/SKILL.md"] ?? "";
    expect(skill).toContain(`gh issue create --repo ${evaRepository}`);
    expect(skill).toContain("as the `eva-help` skill says");
    expect(skill).toContain("--body-file .eva/scratch/<name>.md");
    expect(skill).toContain("Done when");
    for (const fact of ["screen size", "phone, tablet or computer", "through Tailscale", "operating system"])
      expect(skill).toContain(fact);
    for (const placeholder of ["`<vault>`", "`<home>`", "`<machine>`", "`<person>`"])
      expect(skill).toContain(placeholder);
    expect(skill).toContain("Report a bug");
  });

  test("eva-rules knows the home of each kind of rule, and keeps one rule in one place (#771)", () => {
    const skill = evaCoreFiles()["skills/eva-rules/SKILL.md"] ?? "";
    expect(skill).toContain("`.eva/assistant.md`");
    expect(skill).toContain("`## Personal rules`");
    expect(skill).toContain("`.eva/settings/chat-names.md`");
    expect(skill).toContain("When the new rule contradicts an old one, replace the old one.");
    expect(skill).toContain("`eva settings set <key> <value>`");
  });

  test("clarify finds what the person wants with one concrete yes/no question at a time (#1195)", () => {
    const skill = evaCoreFiles()["skills/clarify/SKILL.md"] ?? "";
    for (const rule of [
      "one question at a time",
      "`AskUserQuestion`",
      "yes, no, maybe or I do not know",
      "concrete situation",
      "earlier answers",
      'On "maybe"',
      "Decide the expected answer before you ask",
      "at least twice",
      'On "I do not know"',
      "no longer surprise",
      "Act only after the person confirms",
    ])
      expect(skill).toContain(rule);
  });

  test("eva-work watches a case step quietly, and on the chase day makes a Thing for the person (#1419)", () => {
    const skill = evaCoreFiles()["skills/eva-work/SKILL.md"] ?? "";
    const section = skill.slice(skill.indexOf("## 5. Watch a case step"));
    expect(section).toContain("## 5. Watch a case step");
    // Daily, or weekly when the chase day is far, and never a message while nothing happens.
    expect(section).toContain("--wait 166 --wait-unit hour");
    expect(section).toContain("answer only [[quiet]]");
    // The reply: record it, say so, propose the next step, and end the watch.
    expect(section).toContain("propose the next step");
    // The chase day: a Thing for the person in the case folder, with a finish, and the watch ends.
    expect(section).toContain("eva things add");
    expect(section).toContain("--folder Life/Cases/");
    expect(section).toMatch(/--finish 2026-11-17/);
    // A missed run on the chase day gets another chance, and a retry never adds a second Thing.
    expect(section).toContain("--finish 2026-11-25");
    expect(section).toContain("When no open Thing has the name of the chase Thing");
    // An email to the other party still needs the person's yes.
    expect(section).toContain("Never send an email");
  });

  test("writes eva-core into the engines folder at its first use", () => {
    const folder = new EvaCore(engines).folderFor([]);
    expect(folder).toBe(join(engines, "eva-core"));
    expect(skillsIn(folder)).toEqual([...evaCoreSkillNames]);
    expect(readFileSync(join(folder, ".claude-plugin", "plugin.json"), "utf-8")).toContain('"eva-core"');
  });

  test("a turn gets a copy without each skill that the vault replaces, written once", () => {
    const core = new EvaCore(engines);
    const folder = core.folderFor(["eva-work", "about-me", "mine"]);
    expect(folder).toStartWith(join(engines, "eva-core-without-about-me-eva-work-"));
    expect(skillsIn(folder)).toEqual([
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
    // Another chat may read it: a later turn never rewrites it.
    writeFileSync(join(folder, "skills", "eva-rules", "SKILL.md"), "read by a running turn");
    expect(core.folderFor(["about-me", "eva-work"])).toBe(folder);
    expect(readFileSync(join(folder, "skills", "eva-rules", "SKILL.md"), "utf-8")).toBe("read by a running turn");
    // The full plugin stays whole for a vault that replaces nothing.
    expect(skillsIn(core.folderFor([]))).toEqual([...evaCoreSkillNames]);
  });

  test("a new Eva process rewrites a changed eva-core, and removes the copies of the earlier one", () => {
    const first = new EvaCore(engines);
    const copy = first.folderFor(["eva-work"]);
    const main = join(engines, "eva-core");
    writeFileSync(join(main, "skills", "eva-work", "SKILL.md"), "an older Eva's text");
    mkdirSync(join(main, "skills", "retired-skill"));
    new EvaCore(engines).folderFor([]);
    expect(existsSync(copy)).toBe(false);
    expect(skillsIn(main)).toEqual([...evaCoreSkillNames]);
    expect(readFileSync(join(main, "skills", "eva-work", "SKILL.md"), "utf-8")).toBe(
      evaCoreFiles()["skills/eva-work/SKILL.md"] ?? "",
    );
  });

  test("leaves an eva-core with the same text as it is", () => {
    const main = new EvaCore(engines).folderFor([]);
    const before = statSync(join(main, "skills", "eva-work", "SKILL.md")).ino;
    new EvaCore(engines).folderFor([]);
    expect(statSync(join(main, "skills", "eva-work", "SKILL.md")).ino).toBe(before);
  });
});

describe("eva-core, when the folder is not as Eva left it", () => {
  test("a copy of an older Eva, left behind, never serves a turn", () => {
    const stale = join(engines, "eva-core-without-eva-work");
    mkdirSync(join(stale, "skills", "eva-rules"), { recursive: true });
    const folder = new EvaCore(engines).folderFor(["eva-work"]);
    expect(folder).not.toBe(stale);
    expect(skillsIn(folder)).toEqual([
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
  });

  test("a deleted eva-core comes back at the next turn", () => {
    const core = new EvaCore(engines);
    const main = core.folderFor([]);
    rmSync(main, { recursive: true });
    expect(core.folderFor([])).toBe(main);
    expect(skillsIn(main)).toEqual([...evaCoreSkillNames]);
  });

  test("the swap leaves no new or old folder behind", () => {
    const main = join(engines, "eva-core");
    new EvaCore(engines).folderFor([]);
    writeFileSync(join(main, "skills", "eva-work", "SKILL.md"), "an older Eva's text");
    new EvaCore(engines).folderFor([]);
    expect(readdirSync(engines)).toEqual(["eva-core"]);
  });
});

describe("eva-core, when the system refuses a step", () => {
  const busy = (): Error => Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });

  test("a rebuilt eva-core keeps the copies that other chats read", () => {
    const core = new EvaCore(engines);
    const copy = core.folderFor(["eva-work"]);
    rmSync(join(engines, "eva-core"), { recursive: true });
    core.folderFor([]);
    expect(skillsIn(copy)).toContain("eva-rules");
  });

  test("a failed swap keeps the older skills in use, and the next turn tries again", () => {
    new EvaCore(engines).folderFor([]);
    const main = join(engines, "eva-core");
    writeFileSync(join(main, "skills", "eva-work", "SKILL.md"), "an older Eva's text");
    let refuse = true;
    let refused = 0;
    const logged: string[] = [];
    const core = new EvaCore(engines, { log: (_level, message) => logged.push(message) }, (from, to) => {
      if (refuse && from === main) {
        refused += 1;
        throw busy();
      }
      renameSync(from, to);
    });
    expect(core.folderFor([])).toBe(main);
    expect(readFileSync(join(main, "skills", "eva-work", "SKILL.md"), "utf-8")).toBe("an older Eva's text");
    expect(refused).toBeGreaterThan(1);
    expect(logged).toContain("Eva could not update her own skills, so the chats use the older ones.");
    refuse = false;
    core.folderFor([]);
    expect(readFileSync(join(main, "skills", "eva-work", "SKILL.md"), "utf-8")).toBe(
      evaCoreFiles()["skills/eva-work/SKILL.md"] ?? "",
    );
  });

  test("a copy that Eva cannot write gives the turn the whole eva-core, and the log says why", () => {
    const logged: string[] = [];
    const core = new EvaCore(engines, { log: (_level, message) => logged.push(message) }, (from, to) => {
      if (to.includes("-without-")) throw busy();
      renameSync(from, to);
    });
    expect(core.folderFor(["eva-work"])).toBe(join(engines, "eva-core"));
    expect(logged).toContain("Eva could not leave out the skills that the vault replaces.");
  });
});
