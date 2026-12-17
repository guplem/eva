import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * The pretty raw view of the chat (#1393): the message box colours Markdown while the person types, and each
 * message can show its Markdown source in colour.
 */

async function logIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByLabel(/Token/).fill("e2e-demo-token");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
}

async function newChat(page: Page): Promise<void> {
  const created = await page.request.post("/api/sessions", { data: { mode: "assistant" } });
  const { id } = (await created.json()) as { id: string };
  await page.goto(`/#/chat/${id}`);
  await expect(page).toHaveURL(new RegExp(`#/chats/${id}$`));
}

function messageBox(page: Page): Locator {
  return page.getByRole("textbox", { name: "Message" });
}

/** The coloured layer under the message box. */
function boxLayer(page: Page): Locator {
  return page.locator(".composer .raw-editor-layer");
}

test("the message box colours Markdown while the person types, and keeps the plain text", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = messageBox(page);
  const draft = "# Plan\nA **bold** step and `code`\n> a thought\n```sh\nls\n```";
  await box.fill(draft);
  await expect(box).toHaveValue(draft);
  const layer = boxLayer(page);
  await expect(layer.locator(".raw-heading")).toContainText("Plan");
  await expect(layer.locator(".raw-strong")).toContainText("bold");
  await expect(layer.locator(".raw-code-span")).toContainText("code");
  await expect(layer.locator(".raw-quote")).toContainText("a thought");
  await expect(layer.locator(".raw-fence")).toHaveCount(2);
  // The textarea draws no text of its own: the layer shows it.
  const fill = await box.evaluate((element) => getComputedStyle(element).webkitTextFillColor);
  expect(fill).toBe("rgba(0, 0, 0, 0)");
  await box.fill("");
});

test("the layer of the message box keeps the size and the scroll of the text", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = messageBox(page);
  const layer = boxLayer(page);
  const sameBox = async (): Promise<void> => {
    await expect
      .poll(async () => {
        const [area, over] = await Promise.all([box.boundingBox(), layer.boundingBox()]);
        if (area === null || over === null) return "missing";
        return [area.x - over.x, area.y - over.y, area.width - over.width, area.height - over.height]
          .map((gap) => Math.round(Math.abs(gap)))
          .join(" ");
      })
      .toBe("0 0 0 0");
  };
  await box.fill("one line");
  await sameBox();
  const lines = Array.from({ length: 40 }, (_, index) => `Line ${String(index + 1)} with **bold** words`).join("\n");
  await box.fill(lines);
  await sameBox();
  // The box has a max height, so its text scrolls, and the layer scrolls with it.
  await box.press("Control+End");
  await expect.poll(() => box.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect
    .poll(() =>
      box.evaluate((element) => {
        const over = element.parentElement?.querySelector(".raw-editor-layer");
        return over === null || over === undefined ? -1 : over.scrollTop - element.scrollTop;
      }),
    )
    .toBe(0);
  await page.getByRole("button", { name: "Open the large editor" }).click();
  await sameBox();
  await box.fill("");
});

test("an @ mention and a send still work in the coloured message box", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = messageBox(page);
  const search = page.getByRole("listbox", { name: "Mention a project or a file" });
  await box.pressSequentially("Plan **soon** @exam");
  await expect(search.getByRole("option", { name: /Example app/ })).toBeVisible();
  await box.press("Enter");
  await expect(box).toHaveValue("Plan **soon** @project:2025-03-02-1015-example-app ");
  await expect(boxLayer(page)).toContainText("@project:2025-03-02-1015-example-app");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator(".message.user").last()).toContainText("Plan **soon**");
  await expect(box).toHaveValue("");
  await expect(boxLayer(page)).toHaveText(" ");
});
