import { expect, test, type Page } from "@playwright/test";
import { logIn } from "./support/login.ts";

/**
 * A widget is code from its author, and Eva serves it from her own address. So a script of a widget must never act
 * as the person, also when a browser opens the file in a tab of its own (#1485).
 */

/** What a hostile script tries: the origin of Eva, her API with the login cookie, and the storage of her page. */
const attack = `
  const result = { origin: self.origin, api: "", storage: "" };
  try { localStorage.getItem("x"); result.storage = "open"; } catch { result.storage = "blocked"; }
  fetch("/api/status", { credentials: "include" })
    .then((answer) => { result.api = answer.ok ? "open" : "refused"; }, () => { result.api = "blocked"; })
    .then(() => { document.body.textContent = JSON.stringify(result); });
`;

/** Opens the hostile page in a tab of its own, and gives what its script reached. */
async function attackFrom(page: Page, file: string, keepPolicy: boolean): Promise<unknown> {
  const base = file.slice(0, file.lastIndexOf("/") + 1);
  // Eva's own answer to this file. This request carries no `Sec-Fetch-Dest`, as a browser that does not know it.
  const answer = await page.request.get(file);
  expect(answer.status()).toBe(200);
  const headers = answer.headers();
  if (!keepPolicy) delete headers["content-security-policy"];
  delete headers["content-length"];
  const tab = await page.context().newPage();
  await tab.route(`${base}attack.html`, (route) =>
    route.fulfill({ headers, body: '<!doctype html><body><script src="attack.js"></script></body>' }),
  );
  await tab.route(`${base}attack.js`, (route) =>
    route.fulfill({ headers: { ...headers, "content-type": "text/javascript" }, body: attack }),
  );
  await tab.goto(`${base}attack.html`);
  await expect(tab.locator("body")).toContainText("origin");
  const result: unknown = JSON.parse(await tab.locator("body").innerText());
  await tab.close();
  return result;
}

test("a script of a widget in a tab of its own reaches neither Eva's origin nor her API", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/home");
  const frame = page.locator('.widget-grid iframe[aria-label="Habits"]');
  await expect(frame).toBeVisible();
  const file = new URL((await frame.getAttribute("src")) ?? "", page.url()).href.replace(/[?#].*$/u, "");

  // Without the policy the attack works, so this test can see one.
  expect(await attackFrom(page, file, false)).toEqual({
    origin: new URL(file).origin,
    api: "open",
    storage: "open",
  });
  // The origin and the storage prove the `sandbox`. The rule for connections alone also blocks the API.
  expect(await attackFrom(page, file, true)).toEqual({ origin: "null", api: "blocked", storage: "blocked" });

  // A browser that says that it opens a page of its own gets no file at all.
  const direct = await page.context().newPage();
  expect((await direct.goto(file))?.status()).toBe(403);
});
