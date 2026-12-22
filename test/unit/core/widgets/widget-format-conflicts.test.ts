import { expect, test } from "bun:test";
import { widgetAddress } from "../../../../src/core/widgets/widget-address.ts";
import type { ApprovedPath } from "../../../../src/core/widgets/widget-approvals.ts";
import type { WidgetManifest } from "../../../../src/core/widgets/widget-contract.ts";
import { conflictText, schemasAt } from "../../../../src/core/widgets/widget-format-conflicts.ts";
import { habitsUrl } from "../../../support/widget-parts.ts";

const path = (input: string, schema: string | null): ApprovedPath => ({
  input,
  type: "folder",
  path: `Life/${input}`,
  access: "write",
  files: "*.json",
  schema,
});

test("reads each schema once, and leaves out one that is missing or broken", async () => {
  const address = widgetAddress(habitsUrl);
  if (address === null) throw new Error("The address must be valid.");
  const read: string[] = [];
  const copies = {
    readAt: (_address: unknown, _commit: string, file: string): Promise<string | null> => {
      read.push(file);
      return Promise.resolve({ "a.json": '{"type":"object"}', "broken.json": "{" }[file] ?? null);
    },
  };
  const paths = [
    path("a", "a.json"),
    path("b", "a.json"),
    path("c", "broken.json"),
    path("d", "gone.json"),
    path("e", null),
  ];
  expect(await schemasAt(copies, address, "commit", paths)).toEqual(new Map([["a.json", { type: "object" }]]));
  expect(read).toEqual(["a.json", "broken.json", "gone.json"]);
});

test("the warning names the folder, the field and what the person can do", () => {
  const manifest = { name: "Habits", inputs: [{ id: "habits", label: "Habits folder" }] } as unknown as WidgetManifest;
  const conflict = { path: "streak", first: "A", second: "B", reason: "number for A, and string for B" };
  expect(conflictText(manifest, new Map([["habits", [conflict]]]))).toBe(
    'Habits does not fit the data that the folder holds already. Habits folder: the field "streak" is number for A, and string for B. Turn it on with read access only, or pick another folder.',
  );
});
