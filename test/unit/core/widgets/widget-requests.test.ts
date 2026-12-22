import { afterEach, beforeEach, expect, test } from "bun:test";
import type { WidgetAnswer } from "../../../../src/core/widgets/widget-data.ts";
import type { LiveWidget } from "../../../../src/core/widgets/widget-frames.ts";
import { widgetTheme } from "../../../../src/core/widgets/widget-policy.ts";
import { answerWidgetRequest } from "../../../../src/core/widgets/widget-requests.ts";
import { habitsApproval, habitsId, widgetParts, type WidgetParts } from "../../../support/widget-parts.ts";

let parts: WidgetParts;
let installing: boolean;

beforeEach(() => {
  parts = widgetParts();
  installing = false;
});
afterEach(() => {
  parts.dispose();
});

function ask(path: string, method = "GET"): Promise<WidgetAnswer> {
  const live: LiveWidget = {
    session: { id: habitsId, commit: habitsApproval.commit, theme: widgetTheme("dark", {}), expiresAt: 1 },
    record: habitsApproval,
    entry: { id: habitsId, repository: habitsApproval.repository, enabled: true, inputs: { title: "My habits" } },
    address: parts.catalog.known(habitsId),
  };
  return answerWidgetRequest(
    live,
    { path, method, body: null, query: new URLSearchParams() },
    {
      ...parts,
      copies: { serveFile: (_address, file) => ({ status: 200, contentType: "text/plain", body: `copy of ${file}` }) },
      projects: () => [],
      location: () => null,
      exclusive: (work) => Promise.resolve().then(work),
      wrote: () => undefined,
      isInstalling: () => installing,
    },
  );
}

test("the vault and the approval answer a contract path, never the mock files of the copy", async () => {
  expect(await ask("config.json")).toMatchObject({ status: 200, body: JSON.stringify({ title: "My habits" }) });
  expect(await ask("eva/location.json")).toMatchObject({ status: 200, body: "null" });
  expect(await ask("eva/theme.css")).toMatchObject({ contentType: "text/css; charset=utf-8" });
  for (const path of ["Config.json", "Data/habits/a.json", "eva/other.json", ""])
    expect(await ask(path)).toEqual({ status: 404 });
});

test("any other path is a file of the copy, which waits while the copy switches", async () => {
  expect(await ask("main.js")).toMatchObject({ body: "copy of main.js" });
  installing = true;
  expect(await ask("main.js")).toEqual({ status: 503 });
  expect(await ask("config.json")).toMatchObject({ status: 200 });
});

test("only the contract's own paths take a write", async () => {
  expect(await ask("main.js", "POST")).toEqual({ status: 405 });
});
