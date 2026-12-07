import { expect, test, type Page } from "@playwright/test";

/**
 * A share from the Android share menu (#1300). Android posts the share as a form to the manifest's action. A test
 * cannot open the share menu, so the page posts the same form, and the service worker takes it.
 */

// The share does not depend on the size of the screen, so one browser run is enough.
test.beforeEach(() => {
  test.skip(test.info().project.name !== "phone");
});

// Every test of the demo server shares the unsent text of a new chat, so it is empty again, also after a failure.
test.afterEach(async ({ page }) => {
  const { revision } = (await (await page.request.get("/api/unsent-texts")).json()) as { revision: number };
  await page.request.put("/api/unsent-texts/new-chat", {
    data: { text: "", keepEmpty: false, writer: "share-test", base: revision },
  });
});

/** The unsent text of a new chat that Eva keeps. Every device and every test of the demo server shares it. */
async function storedNewChatText(page: Page): Promise<string> {
  const stored = (await (await page.request.get("/api/unsent-texts")).json()) as {
    texts: Record<string, { text: string }>;
  };
  return stored.texts["new-chat"]?.text ?? "";
}

/** Empties the box of a new chat, and waits until Eva keeps the empty text. */
async function emptyNewChat(page: Page): Promise<void> {
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("");
  await expect.poll(() => storedNewChatText(page)).toBe("");
}

test("a share opens a new chat with its text and its files in the message box", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Token/).fill("e2e-demo-token");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  // Android posts a share only to an app that its worker controls.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.goto("/#/chats/new");
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  // An earlier test can leave a text in the box of a new chat, and the share goes after it.
  await emptyNewChat(page);
  // Another device typed a text in the box of a new chat. It stays, and the share goes after it.
  const { revision } = (await (await page.request.get("/api/unsent-texts")).json()) as { revision: number };
  const typed = await page.request.put("/api/unsent-texts/new-chat", {
    data: { text: "Typed before", keepEmpty: false, writer: "another-device", base: revision },
  });
  expect(typed.ok()).toBe(true);

  await page.evaluate(() => {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = "/share";
    form.enctype = "multipart/form-data";
    const field = (name: string, value: string): HTMLInputElement => {
      const input = document.createElement("input");
      input.name = name;
      input.value = value;
      return input;
    };
    const files = document.createElement("input");
    files.type = "file";
    files.name = "files";
    const transfer = new DataTransfer();
    transfer.items.add(new File(["a photo"], "shared photo.jpg", { type: "image/jpeg" }));
    files.files = transfer.files;
    form.append(field("title", "Example"), field("text", "Look at this"), field("url", "https://example.com/a"), files);
    document.body.append(form);
    form.submit();
  });

  const box = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(page).toHaveURL(/\/#\/chats\/new$/);
  await expect(box).toHaveValue("Typed before\n\nExample\nLook at this\nhttps://example.com/a");
  await expect(page.getByRole("list", { name: "Attached files" })).toContainText("shared photo.jpg");
  await expect(page.getByRole("list", { name: "Where the text comes from" })).toContainText("From another app");
  // A reload does not take the share again.
  await page.reload();
  await expect(box).toHaveValue("Typed before\n\nExample\nLook at this\nhttps://example.com/a");
  await expect(page.getByRole("list", { name: "Attached files" })).toHaveCount(0);
  expect(await page.evaluate(() => caches.has("eva-share"))).toBe(false);
});
