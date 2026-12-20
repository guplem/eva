import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  alignmentProblem,
  contentHash,
  TemplateAlignment,
  templateHistory,
  templateRecordPath,
  type TemplatePart,
} from "../../../../src/core/vault/template-alignment.ts";
import { templateParts } from "../../../../src/core/vault/vault-template.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";

const skill = ".eva/skills/demo/SKILL.md";
const oldText = "# Demo\n\nOld version.\n";
const newText = "# Demo\n\nNew version.\n";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-template-alignment-"));
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function alignment(
  parts: Record<string, string> = { [skill]: newText },
  history: Record<string, string[]> = {},
): TemplateAlignment {
  return new TemplateAlignment({
    vaultPath: vault,
    parts,
    history,
    evaVersion: "1.0.0",
    now: () => new Date("2026-10-22T08:00:00.000Z"),
  });
}

function write(path: string, text: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), text);
}

function read(path: string): string {
  return readFileSync(join(vault, path), "utf-8");
}

function stateOf(parts: readonly TemplatePart[], path = skill): TemplatePart | undefined {
  return parts.find((part) => part.path === path);
}

describe("align", () => {
  test("installs a new part", () => {
    const parts = alignment().align();
    expect(read(skill)).toBe(newText);
    expect(stateOf(parts)).toEqual({
      path: skill,
      kind: "skill",
      name: "demo",
      state: "current",
      updatedAt: "2026-10-22T08:00:00.000Z",
      newText: null,
    });
  });

  test("leaves an up-to-date part as it is", () => {
    write(skill, newText);
    expect(stateOf(alignment().align())?.state).toBe("current");
    expect(read(skill)).toBe(newText);
  });

  test("updates a part that the person never changed", () => {
    alignment({ [skill]: oldText }).align();
    const parts = alignment().align();
    expect(read(skill)).toBe(newText);
    expect(stateOf(parts)?.state).toBe("current");
  });

  test("updates an old copy from before the record, when the template history knows it", () => {
    write(skill, oldText);
    alignment(undefined, { [skill]: [contentHash(oldText)] }).align();
    expect(read(skill)).toBe(newText);
  });

  test("reads a copy with Windows line ends as the same text", () => {
    write(skill, newText.replaceAll("\n", "\r\n"));
    expect(stateOf(alignment().align())?.state).toBe("current");
  });

  test("keeps a part that the person changed, and asks when Eva has a new version", () => {
    alignment({ [skill]: oldText }).align();
    write(skill, "# Demo\n\nMy version.\n");
    const parts = alignment().align();
    expect(read(skill)).toBe("# Demo\n\nMy version.\n");
    expect(stateOf(parts)?.state).toBe("differs");
  });

  test("calls a changed part 'yours' while Eva's version stays the same", () => {
    alignment().align();
    write(skill, "# Demo\n\nMy version.\n");
    expect(stateOf(alignment().align())?.state).toBe("yours");
  });

  test("asks about an unknown copy from before the record", () => {
    write(skill, "# Demo\n\nSomething else.\n");
    expect(stateOf(alignment().align())?.state).toBe("differs");
  });

  test("does not put back a part that the person deleted", () => {
    alignment().align();
    rmSync(join(vault, skill));
    expect(stateOf(alignment().align())?.state).toBe("missing");
    expect(existsSync(join(vault, skill))).toBe(false);
  });

  test("removes a retired part that the person never changed", () => {
    alignment({ [skill]: oldText, ".eva/skills/gone/SKILL.md": "# Gone\n" }).align();
    const parts = alignment().align();
    expect(existsSync(join(vault, ".eva/skills/gone"))).toBe(false);
    expect(parts.map((part) => part.path)).toEqual([skill]);
  });

  test("keeps a retired part that the person changed, and its entry marked as retired (#771)", () => {
    alignment({ [skill]: oldText, ".eva/skills/gone/SKILL.md": "# Gone\n" }).align();
    write(".eva/skills/gone/SKILL.md", "# Mine now\n");
    const parts = alignment().align();
    expect(read(".eva/skills/gone/SKILL.md")).toBe("# Mine now\n");
    // The page and the alert never show it: it is no part of this Eva.
    expect(parts.map((part) => part.path)).toEqual([skill]);
    expect(
      alignment()
        .list()
        .map((part) => part.path),
    ).toEqual([skill]);
    const record = (): Record<string, { installed: string; retired?: boolean }> =>
      (JSON.parse(read(".eva/template.json")) as { parts: Record<string, { installed: string; retired?: boolean }> })
        .parts;
    // The vault upgrade reads the hash that Eva wrote, to show only the person's own change.
    expect(record()[".eva/skills/gone/SKILL.md"]).toMatchObject({ installed: contentHash("# Gone\n"), retired: true });
    // A second run keeps the entry, and a deleted copy loses it.
    alignment().align();
    expect(record()[".eva/skills/gone/SKILL.md"]?.retired).toBe(true);
    rmSync(join(vault, ".eva/skills/gone"), { recursive: true });
    alignment().align();
    expect(Object.keys(record())).toEqual([skill]);
  });

  test("removes an untouched old copy with no entry, when the history knows it as a retired part (#771)", () => {
    write(".eva/skills/gone/SKILL.md", oldText);
    write(".eva/skills/other/SKILL.md", "# Unknown\n");
    alignment(
      { [skill]: newText },
      { ".eva/skills/gone/SKILL.md": [contentHash(oldText)], ".eva/skills/other/SKILL.md": [contentHash(oldText)] },
    ).align();
    expect(existsSync(join(vault, ".eva/skills/gone"))).toBe(false);
    // A copy that the history does not know stays: it can be the person's.
    expect(read(".eva/skills/other/SKILL.md")).toBe("# Unknown\n");
  });

  test("never touches the person's own skills", () => {
    write(".eva/skills/mine/SKILL.md", "# Mine\n");
    alignment().align();
    expect(read(".eva/skills/mine/SKILL.md")).toBe("# Mine\n");
  });

  test("reads a damaged record as empty, and repairs it", () => {
    write(".eva/template.json", "{ not json");
    write(skill, newText);
    expect(stateOf(alignment().align())?.state).toBe("current");
    expect(JSON.parse(read(".eva/template.json"))).toMatchObject({ version: 1 });
  });
});

describe("list", () => {
  test("changes nothing", () => {
    write(skill, oldText);
    expect(stateOf(alignment().list())?.state).toBe("differs");
    expect(read(skill)).toBe(oldText);
    expect(existsSync(templateRecordPath(vault))).toBe(false);
  });

  test("shows a step that the hub takes by itself as pending", () => {
    expect(stateOf(alignment().list())?.state).toBe("pending");
    write(skill, oldText);
    expect(stateOf(alignment(undefined, { [skill]: [contentHash(oldText)] }).list())?.state).toBe("pending");
  });

  test("names a part after its folder, also for a file deeper inside", () => {
    const deep = ".eva/skills/demo/scripts/run.py";
    expect(stateOf(alignment({ [deep]: "print(1)\n" }).list(), deep)?.name).toBe("demo");
  });
});

describe("choices", () => {
  beforeEach(() => {
    alignment({ [skill]: oldText }).align();
    write(skill, "# Demo\n\nMy version.\n");
  });

  test("'use the new one' writes Eva's version", () => {
    const parts = alignment().useNew(skill);
    expect(read(skill)).toBe(newText);
    expect(stateOf(parts)?.state).toBe("current");
  });

  test("'keep mine' stops the question until Eva has another version", () => {
    expect(stateOf(alignment().keepMine(skill))?.state).toBe("kept");
    expect(stateOf(alignment().align())?.state).toBe("kept");
    expect(stateOf(alignment({ [skill]: "# Demo\n\nNewer.\n" }).align())?.state).toBe("differs");
  });

  test("'use the new one' also puts back a deleted part", () => {
    rmSync(join(vault, skill));
    alignment().useNew(skill);
    expect(read(skill)).toBe(newText);
  });

  test("refuses a path that is no template part", () => {
    try {
      alignment().useNew(".eva/assistant.md");
      throw new Error("no error");
    } catch (caught) {
      expect(isEvaError(caught) && caught.code === "file_not_found").toBe(true);
    }
  });
});

describe("alignmentProblem", () => {
  test("names each part that differs", () => {
    const problem = alignmentProblem([
      { path: skill, kind: "skill", name: "demo", state: "differs", updatedAt: null, newText: newText },
      { path: ".eva/skills/b/SKILL.md", kind: "skill", name: "b", state: "current", updatedAt: null, newText: null },
    ]);
    expect(problem?.level).toBe("warn");
    expect(problem?.message).toContain("demo");
    expect(problem?.message).toContain("Template alignment");
  });

  test("is null when nothing differs", () => {
    expect(
      alignmentProblem([{ path: skill, kind: "skill", name: "demo", state: "kept", updatedAt: null, newText: null }]),
    ).toBeNull();
  });
});

describe("templateParts", () => {
  test("holds no skill: Eva's skills ship with Eva, and .eva/skills/ holds only the person's (#771)", () => {
    expect(Object.keys(templateParts).filter((path) => path.startsWith(".eva/skills/"))).toEqual([]);
  });
});

describe("templateHistory", () => {
  test("lists only older versions of a current part, never the current one", () => {
    for (const [path, hashes] of Object.entries(templateHistory)) {
      if (path in templateParts) expect(hashes).not.toContain(contentHash(templateParts[path] ?? ""));
    }
  });

  test("knows the last vault version of each skill that moved into Eva, so an untouched copy goes (#771)", () => {
    // The last version that templates/vault held, frozen: Eva's own copy changes after the move (#772).
    expect(templateHistory[".eva/skills/about-me/SKILL.md"]).toContain(
      "19224f1e22f00b93be5c558110faf26090c836ed98aaefc46ae6d6bfa02e8e05",
    );
    expect(templateHistory[".eva/skills/schedule/SKILL.md"]).toContain(
      "e4d64b338aeacde23e05122de9316154bc7e179ffa8fa7755909bcfc51da2092",
    );
  });
});

describe("a part that comes back", () => {
  test("loses its retired mark when the template has it again (#771)", () => {
    alignment({ [skill]: oldText, ".eva/skills/gone/SKILL.md": "# Gone\n" }).align();
    write(".eva/skills/gone/SKILL.md", "# Mine now\n");
    alignment().align();
    alignment({ [skill]: newText, ".eva/skills/gone/SKILL.md": "# Gone\n" }).align();
    const record = JSON.parse(read(".eva/template.json")) as { parts: Record<string, { retired?: boolean }> };
    expect(record.parts[".eva/skills/gone/SKILL.md"]?.retired).toBeUndefined();
  });
});

describe("newText", () => {
  test("comes only with a part that differs, so the person can merge it", () => {
    write(skill, "# Demo\n\nMine.\n");
    expect(stateOf(alignment().list())?.newText).toBe(newText);
    alignment().keepMine(skill);
    expect(stateOf(alignment().list())?.newText).toBeNull();
  });
});

describe("a newer Eva", () => {
  test("keeps an older Eva from writing the parts that it wrote", () => {
    alignment().align();
    const older = new TemplateAlignment({
      vaultPath: vault,
      parts: { [skill]: oldText },
      history: {},
      evaVersion: "0.9.0",
      now: () => new Date("2026-10-22T08:00:00.000Z"),
    });
    for (const step of [() => older.align(), () => older.useNew(skill), () => older.keepMine(skill)]) {
      try {
        step();
        throw new Error("no error");
      } catch (caught) {
        expect(isEvaError(caught, "vault_ahead")).toBe(true);
      }
    }
    expect(read(skill)).toBe(newText);
  });

  test("keeps an older Eva from writing a record of a newer format", () => {
    write(".eva/template.json", JSON.stringify({ version: 2, parts: {} }));
    expect(() => alignment().align()).toThrow("newer Eva");
  });
});

describe("the message box menu parts (#661)", () => {
  test("a text action and a saved prompt are parts with their own kind, named by the file", () => {
    const action = ".eva/settings/text-actions/Polish.md";
    const prompt = ".eva/settings/saved-prompts/Summary.md";
    const parts = alignment({ [action]: "Fix it.\n", [prompt]: "Sum it up.\n" }).align();
    expect(stateOf(parts, action)).toMatchObject({ kind: "text action", name: "Polish", state: "current" });
    expect(stateOf(parts, prompt)).toMatchObject({ kind: "saved prompt", name: "Summary", state: "current" });
  });

  test("the template holds Polish and Summary, so every vault gets them once", () => {
    expect(Object.keys(templateParts)).toContain(".eva/settings/text-actions/Polish.md");
    expect(Object.keys(templateParts)).toContain(".eva/settings/saved-prompts/Summary.md");
  });
});

describe("the guide of .eva/ (#772)", () => {
  const guide = ".eva/AGENTS.md";

  test("is a part of the template, and no Life/ rule file is", () => {
    expect(Object.keys(templateParts)).toContain(guide);
    expect(Object.keys(templateParts).some((path) => path.startsWith("Life/"))).toBe(false);
    expect(Object.keys(templateParts).some((path) => !path.startsWith(".eva/"))).toBe(false);
  });

  test("is a guide named .eva, also beside skills", () => {
    const parts = alignment({ [skill]: newText, [guide]: "# .eva\n" }).align();
    expect(stateOf(parts, guide)).toMatchObject({ kind: "guide", name: ".eva", state: "current" });
    expect(stateOf(parts, skill)).toMatchObject({ kind: "skill", name: "demo" });
  });

  test("a copy that the person changed raises the alert, which names it 'guide .eva'", () => {
    alignment({ [guide]: "# .eva\n\nOld.\n" }).align();
    write(guide, "# .eva\n\nMine.\n");
    const parts = alignment({ [guide]: "# .eva\n\nNew.\n" }).align();
    expect(stateOf(parts, guide)?.state).toBe("differs");
    expect(alignmentProblem(parts)?.message).toContain("guide .eva");
  });

  test("an existing vault gets the guide, and no Life/ folder or note", () => {
    write("Life/About me.md", "---\nname: Alex\n---\n");
    new TemplateAlignment({
      vaultPath: vault,
      parts: templateParts,
      history: templateHistory,
      evaVersion: "1.0.0",
      now: () => new Date("2026-10-22T08:00:00.000Z"),
    }).align();
    expect(read(guide)).toBe(templateParts[guide] ?? "missing");
    expect(readdirSync(join(vault, "Life"))).toEqual(["About me.md"]);
  });
});

describe("a retired skill with files of the person's", () => {
  test("stays whole, with its entry marked as retired, when its folder holds another file (#771)", () => {
    alignment({ [skill]: oldText, ".eva/skills/gone/SKILL.md": "# Gone\n" }).align();
    write(".eva/skills/gone/notes.md", "The person's own notes.\n");
    alignment().align();
    expect(read(".eva/skills/gone/SKILL.md")).toBe("# Gone\n");
    expect(read(".eva/skills/gone/notes.md")).toBe("The person's own notes.\n");
    const record = JSON.parse(read(".eva/template.json")) as { parts: Record<string, { retired?: boolean }> };
    expect(record.parts[".eva/skills/gone/SKILL.md"]?.retired).toBe(true);
  });

  test("stays whole when it is an old copy with no entry (#771)", () => {
    write(".eva/skills/gone/SKILL.md", oldText);
    write(".eva/skills/gone/script.py", "print('mine')\n");
    alignment({ [skill]: newText }, { ".eva/skills/gone/SKILL.md": [contentHash(oldText)] }).align();
    expect(read(".eva/skills/gone/SKILL.md")).toBe(oldText);
  });
});

describe("the prompt of a standard Thing of Eva (#1442)", () => {
  const briefing = ".eva/Things/Morning briefing.thing.md";
  const header = "---\nid: morning\nstandard: morning-briefing\nmodel: sonnet\n---\n";
  const shipped = "Morning briefing.\n\nNew text.";
  const older = "Morning briefing.\n\nOld text.";

  function standards(history: Record<string, string[]> = {}): TemplateAlignment {
    return new TemplateAlignment({
      vaultPath: vault,
      parts: {},
      history,
      standards: { "morning-briefing": shipped },
      evaVersion: "1.0.0",
      now: () => new Date("2026-12-20T08:00:00.000Z"),
    });
  }

  test("a body with the shipped text is current, and names the Thing", () => {
    write(briefing, `${header}${shipped}\n`);
    expect(standards().align()).toEqual([
      { path: briefing, kind: "prompt", name: "Morning briefing", state: "current", updatedAt: null, newText: null },
    ]);
  });

  test("an untouched older text gets the new text, and the header stays", () => {
    write(briefing, `${header}${older}\n`);
    expect(standards().list()[0]?.state).toBe("differs");
    const parts = standards({ "standard:morning-briefing": [contentHash(older)] }).align();
    expect(parts[0]?.state).toBe("current");
    expect(read(briefing)).toBe(`${header}${shipped}\n`);
  });

  test("the shipped text with the person's additions is theirs, and a later text asks before it changes it", () => {
    const mine = `${header}${shipped}\n\nThe person adds:\n\nAdd the football results.\n`;
    write(briefing, mine);
    expect(standards().align()[0]?.state).toBe("yours");
    const later = new TemplateAlignment({
      vaultPath: vault,
      parts: {},
      history: {},
      standards: { "morning-briefing": "Morning briefing.\n\nNewer text." },
      evaVersion: "1.1.0",
      now: () => new Date("2026-12-21T08:00:00.000Z"),
    });
    const parts = later.align();
    expect(parts[0]?.state).toBe("differs");
    expect(parts[0]?.newText).toBe("Morning briefing.\n\nNewer text.");
    expect(read(briefing)).toBe(mine);
    later.useNew(briefing);
    expect(read(briefing)).toBe(`${header}Morning briefing.\n\nNewer text.\n`);
  });

  test("the shipped text with additions and Windows line ends is the person's too", () => {
    write(briefing, `${header}${shipped}\n\nThe person adds:\n\nMore.\n`.replaceAll("\n", "\r\n"));
    expect(standards().align()[0]?.state).toBe("yours");
  });

  test("a renamed briefing keeps the person's choice", () => {
    write(briefing, `${header}My own briefing.\n`);
    standards().keepMine(briefing);
    rmSync(join(vault, briefing));
    write(".eva/Things/Daily news.thing.md", `${header}My own briefing.\n`);
    expect(standards().align()[0]).toMatchObject({ path: ".eva/Things/Daily news.thing.md", state: "kept" });
  });

  test("an edited body stays the person's when the shipped text does not change", () => {
    write(briefing, `${header}${shipped}\n`);
    standards().align();
    write(briefing, `${header}My own briefing.\n`);
    expect(standards().align()[0]?.state).toBe("yours");
    expect(read(briefing)).toBe(`${header}My own briefing.\n`);
  });

  test("a Thing without a known key standard is no part, and its file is never removed", () => {
    write(briefing, `${header}${shipped}\n`);
    standards().align();
    write(briefing, `---\nid: morning\n---\n${shipped}\n`);
    expect(standards().align()).toEqual([]);
    expect(read(briefing)).toBe(`---\nid: morning\n---\n${shipped}\n`);
    write(briefing, `---\nid: morning\nstandard: evening-news\n---\n`);
    expect(standards().align()).toEqual([]);
  });

  test("the alert names the prompt", () => {
    write(briefing, `${header}My own briefing.\n`);
    expect(alignmentProblem(standards().align())?.message).toContain("the prompt Morning briefing");
  });
});
