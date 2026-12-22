/** Each class that `eva.ts` makes is in a list of `.dependency-cruiser.cjs`, so the import check covers it. */
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../..", import.meta.url));

interface ImportRule {
  readonly name: string;
  readonly from: { readonly path?: string };
}

/** The paths of a list, from the pattern that its rule holds. */
function listOf(ruleName: string): string[] {
  const config = createRequire(import.meta.url)(join(root, ".dependency-cruiser.cjs")) as {
    readonly forbidden: readonly ImportRule[];
  };
  const pattern = config.forbidden.find((rule) => rule.name === ruleName)?.from.path ?? "";
  const names = /^\^src\/core\/\((.*)\)\\\.ts\$$/.exec(pattern)?.[1] ?? "";
  return names.split("|").map((name) => `src/core/${name}.ts`);
}

const services = listOf("services-stay-apart");
const sharedParts = listOf("shared-parts-import-no-service");

/** The files of `src/core/` whose classes `eva.ts` makes with `new`. */
async function filesOfMadeClasses(): Promise<string[]> {
  const source = await Bun.file(join(root, "src/core/eva.ts")).text();
  const made = new Set([...source.matchAll(/\bnew (\w+)\(/g)].map((match) => match[1]));
  const files = new Set<string>();
  for (const [, names = "", path = ""] of source.matchAll(/import \{([^}]*)\} from "\.\/([^"]+)";/g))
    if (names.split(",").some((name) => made.has(name.trim()))) files.add(`src/core/${path}`);
  return [...files];
}

describe("the services of eva.ts", () => {
  test("each class that eva.ts makes is in one of the two lists", async () => {
    const files = await filesOfMadeClasses();
    expect(files.length).toBeGreaterThan(0);
    const missing = files.filter((file) => !services.includes(file) && !sharedParts.includes(file));
    expect(
      missing,
      "eva.ts makes a class of these files. Add each file to `services` in .dependency-cruiser.cjs, or to `sharedParts` when another listed class imports it.",
    ).toEqual([]);
  });

  test("no file is in both lists, or twice in one", () => {
    const all = [...services, ...sharedParts];
    const repeated = all.filter((file, index) => all.indexOf(file) !== index);
    expect(repeated, "Keep each file in one list of .dependency-cruiser.cjs, once.").toEqual([]);
  });

  test("each listed file exists", () => {
    const gone = [...services, ...sharedParts].filter((file) => !existsSync(join(root, file)));
    expect(gone, "These files moved or went away. Correct their paths in .dependency-cruiser.cjs.").toEqual([]);
  });
});
