/**
 * Each vault gets the standard morning briefing as a Thing of Eva (#1418, D14). A new vault runs this migration too.
 *
 * - With no Thing of Eva whose id is `morning`: a new Thing `.eva/Things/Morning briefing.thing.md`, every day at
 *   06:30, with the recipe of the `eva-work` skill: a wait of 22 hours and a window from 06:29 to 07:30.
 * - With one: the person's briefing keeps its time and its other keys, and gets the standard prompt. The migration
 *   empties its body, and git keeps the old prompt.
 *
 * The header key `standard` names the prompt that ships with Eva, so an Eva update brings its newest text. The
 * migration waits while `.eva/schedules.json` is there: the briefing of an old schedule is not a Thing yet.
 *
 * The migration is frozen: it holds its own copy of the file names and of the header.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isMap, parse as parseYaml, parseDocument } from "yaml";
import type { Migration } from "./migration-runner.ts";

const thingsFolder = join(".eva", "Things");
const thingSuffix = ".thing.md";
const briefingId = "morning";
const briefingName = "Morning briefing";
const headerPattern = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u;

const newBriefing = [
  "---",
  `id: ${briefingId}`,
  "standard: morning-briefing",
  "model: sonnet",
  "repetitions: 1",
  "repetitionsUnit: anyTime",
  "wait: 22",
  "waitUnit: hour",
  "weeklySchedule:",
  "  - timeFrame:",
  '      start: "06:29"',
  '      end: "07:30"',
  "    monday: true",
  "    tuesday: true",
  "    wednesday: true",
  "    thursday: true",
  "    friday: true",
  "    saturday: true",
  "    sunday: true",
  "---",
  "",
].join("\n");

export const standardBriefing: Migration = {
  id: "2026-12-19-standard-briefing",
  store: "vault",
  run: (context) => {
    const vaultPath = context.vaultPath;
    if (vaultPath === null || !existsSync(vaultPath)) return "later";
    if (existsSync(join(vaultPath, ".eva", "schedules.json"))) return "later";
    const names = thingFileNames(vaultPath);
    for (const name of names) {
      const path = join(vaultPath, thingsFolder, name);
      const header = headerPattern.exec(readFileSync(path, "utf-8"))?.[1];
      if (header === undefined || idOf(header) !== briefingId) continue;
      const document = parseDocument(header);
      // A header that YAML cannot read waits for its repair: a rewrite would lose the person's keys.
      if (document.errors.length > 0 || !isMap(document.contents)) return "later";
      document.set("standard", "morning-briefing");
      context.write(path, `---\n${document.toString({ lineWidth: 0 })}---\n`);
      return "done";
    }
    context.write(join(vaultPath, thingsFolder, freeFileName(names)), newBriefing);
    return "done";
  },
};

/** The id in [header]. A header that YAML cannot read gives the id of its own `id:` line, so it is still found. */
function idOf(header: string): unknown {
  try {
    return (parseYaml(header) as { id?: unknown } | null)?.id;
  } catch {
    return /^id:[ \t]*["']?([^"'\s#]+)/mu.exec(header)?.[1];
  }
}

function thingFileNames(vaultPath: string): string[] {
  const folder = join(vaultPath, thingsFolder);
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => name.toLowerCase().endsWith(thingSuffix));
}

function freeFileName(names: readonly string[]): string {
  const taken = new Set(names.map((name) => name.toLowerCase()));
  for (let count = 1; ; count++) {
    const fileName = `${count === 1 ? briefingName : `${briefingName} (${String(count)})`}${thingSuffix}`;
    if (!taken.has(fileName.toLowerCase())) return fileName;
  }
}
