/**
 * The body of the standard briefing becomes its whole prompt (#1442). Before, the header key `standard` ran a prompt
 * that only Eva's code held, and the body added to it. Now the person reads and edits the whole prompt in the vault.
 *
 * - A briefing with an empty body gets the standard prompt.
 * - A briefing with the person's additions gets the standard prompt, then the additions under "The person adds:".
 *
 * Each Thing of Eva with `standard: morning-briefing` counts. Its header stays as it is. The template alignment
 * updates the text later (`template-alignment.ts`): its history holds the hash of this frozen copy.
 *
 * The migration is frozen: it holds its own copy of the prompt, of the file names and of the header pattern.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isMap, parseDocument } from "yaml";
import prompt from "./briefing-prompt-2026-12-20.md" with { type: "text" };
import type { Migration } from "./migration-runner.ts";

/** The standard morning briefing as Eva shipped it on 2026-12-20. */
export const frozenBriefingPrompt: string = prompt.trim();

const thingsFolder = join(".eva", "Things");
const thingSuffix = ".thing.md";
const headerPattern = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u;

export const briefingPromptInVault: Migration = {
  id: "2026-12-20-briefing-prompt-in-vault",
  store: "vault",
  run: (context) => {
    const vaultPath = context.vaultPath;
    if (vaultPath === null || !existsSync(vaultPath)) return "later";
    // The standard briefing waits for the schedules to become Things, so this waits too.
    if (existsSync(join(vaultPath, ".eva", "schedules.json"))) return "later";
    const updates: { path: string; text: string }[] = [];
    for (const name of thingFileNames(vaultPath)) {
      const path = join(vaultPath, thingsFolder, name);
      const text = readFileSync(path, "utf-8");
      const match = headerPattern.exec(text);
      if (match === null || !/^standard:[ \t]*["']?morning-briefing/mu.test(match[1] ?? "")) continue;
      const document = parseDocument(match[1] ?? "");
      // A header that YAML cannot read waits for its repair: its key `standard` is not sure.
      if (document.errors.length > 0 || !isMap(document.contents)) return "later";
      if (document.get("standard") !== "morning-briefing") continue;
      const additions = text
        .slice(match[0].length)
        .replace(/^(?:[ \t]*\r?\n)+/u, "")
        .trimEnd();
      // A body that already holds the prompt, such as one that the person pasted, would hold it twice.
      if (additions.replaceAll("\r\n", "\n").startsWith(frozenBriefingPrompt)) continue;
      const body =
        additions === "" ? frozenBriefingPrompt : `${frozenBriefingPrompt}\n\nThe person adds:\n\n${additions}`;
      const header = match[0].endsWith("\n") ? match[0] : `${match[0]}\n`;
      const whole = `${header}${body}\n`;
      // A file with Windows line ends keeps them in every line.
      updates.push({ path, text: text.includes("\r\n") ? whole.replace(/\r?\n/gu, "\r\n") : whole });
    }
    for (const update of updates) context.write(update.path, update.text);
    return "done";
  },
};

function thingFileNames(vaultPath: string): string[] {
  const folder = join(vaultPath, thingsFolder);
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => name.toLowerCase().endsWith(thingSuffix));
}
