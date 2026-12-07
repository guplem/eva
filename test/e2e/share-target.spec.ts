import { expect, test } from "@playwright/test";

/**
 * A share from the Android share menu (#1300). Android posts the share as a form to the manifest's action. A test
 * cannot open the share menu, so the page posts the same form, and the service worker takes it.
 */

// The share does not depend on the size of the screen, so one browser run is enough.
test.beforeEach(() => {
  test.skip(test.info().project.name !== "phone");
});

test("a share opens a new chat with its text and its files in the message box", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Token/).fill("e2e-demo-token");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  // Android posts a share only to an app that its worker controls.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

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

  await expect(page).toHaveURL(/\/#\/chats\/new$/);
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(
    "Example\nLook at this\nhttps://example.com/a",
  );
  await expect(page.getByRole("list", { name: "Attached files" })).toContainText("shared photo.jpg");
  // A reload does not take the share again.
  await page.reload();
  await expect(page.getByRole("list", { name: "Attached files" })).toHaveCount(0);
  // The demo server serves the next tests, so the box of a new chat is empty again.
  await page.getByRole("textbox", { name: "Message" }).fill("");
});
