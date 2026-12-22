import { readFileSync } from "node:fs";
import { join } from "node:path";

const webFolder = join(import.meta.dir, "../../src/frontends/web");
export const sheetFolder = join(webFolder, "styles");

/** The names of the sheets that index.html links, in the order of the cascade. */
export function linkedSheetNames(): string[] {
  const html = readFileSync(join(webFolder, "index.html"), "utf8");
  return [...html.matchAll(/<link rel="stylesheet" href="\.\/styles\/([\w-]+\.css)"/g)].map((match) => match[1] ?? "");
}

/** One sheet of the web app, by its file name, such as `ui-base.css`. */
export function readSheet(name: string): string {
  return readFileSync(join(sheetFolder, name), "utf8");
}

/** Every linked sheet, in the order of index.html: the text that the browser cascades. */
export function readLinkedSheets(): string {
  return linkedSheetNames()
    .map((name) => readSheet(name))
    .join("\n");
}
