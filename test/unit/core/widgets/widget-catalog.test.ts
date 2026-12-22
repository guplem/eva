import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Project } from "../../../../src/core/projects/project-catalog.ts";
import { WidgetCatalog } from "../../../../src/core/widgets/widget-catalog.ts";
import { readWidgetList } from "../../../../src/core/widgets/widget-list.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { habitsId, widgetParts, type WidgetParts } from "../../../support/widget-parts.ts";

const url = (name: string): string => `https://github.com/example-owner/${name}`;
let parts: WidgetParts;
let catalog: WidgetCatalog;

beforeEach(() => {
  parts = widgetParts();
  const project = {
    frontMatter: {
      repos: [url("chart"), url("app")],
      repoTypes: { [url("chart")]: "widget", [url("app")]: "standard" },
    },
  } as unknown as Project;
  catalog = new WidgetCatalog({
    vaultPath: parts.vaultPath,
    projects: () => [project],
    baseWidgets: [
      { url: url("first"), name: "First" },
      { url: url("second"), name: "Second" },
      { url: "not an address", name: "Broken" },
    ],
  });
});
afterEach(() => {
  parts.dispose();
});

test("finds the widgets of the list, of the projects and of Eva, each once and in this order", () => {
  const ids = catalog.allAddresses(readWidgetList(parts.vaultPath)).map(({ address }) => address.id);
  expect(ids).toEqual([habitsId, "example-owner/chart", "example-owner/first", "example-owner/second"]);
  expect(catalog.isBase("example-owner/first")).toBe(true);
  expect(catalog.isBase(habitsId)).toBe(false);
});

test("names a base widget by its own name, and any other by its repository", () => {
  expect(catalog.fallbackName(catalog.known("example-owner/first"))).toBe("First");
  expect(catalog.fallbackName(catalog.known("example-owner/chart"))).toBe("chart");
});

test("refuses an id that no widget has", () => {
  try {
    catalog.known("example-owner/app");
    throw new Error("The call was expected to fail.");
  } catch (error) {
    expect(isEvaError(error, "widget_not_found")).toBe(true);
  }
});

test("a new base widget goes before the later base widgets, and a second save replaces its entry", () => {
  for (const id of ["example-owner/second", "example-owner/first"])
    catalog.saveEntry(catalog.known(id), { enabled: true, inputs: {} });
  catalog.saveEntry(catalog.known(habitsId), { enabled: false, inputs: {} });
  expect(readWidgetList(parts.vaultPath).map(({ id, enabled }) => [id, enabled])).toEqual([
    [habitsId, false],
    ["example-owner/first", true],
    ["example-owner/second", true],
  ]);
});
