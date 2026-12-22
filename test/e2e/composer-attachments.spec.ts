import { expect, test } from "@playwright/test";
import { newChat, waitUntilNewestChatSeen } from "./support/chat.ts";
import { logIn } from "./support/login.ts";
import { answerInNewClone, newProjectChat, openExampleApp } from "./support/projects.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("an attached file reaches the agent as its vault path, and a removed one does not (issue 409)", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  const picker = page.locator(".composer input[type=file]:not([accept])");
  await picker.setInputFiles([
    { name: "receipt.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 demo") },
    { name: "extra.txt", mimeType: "text/plain", buffer: Buffer.from("not this one") },
  ]);
  const attached = page.getByRole("list", { name: "Attached files" });
  await expect(attached.getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Remove extra.txt" }).click();
  await expect(attached.getByRole("listitem")).toHaveCount(1);
  await page.getByRole("textbox", { name: "Message" }).fill("What is this?");
  await page.getByRole("button", { name: "Send", exact: true }).click();

  const message = page.locator(".message.user").last();
  await expect(message).toContainText("What is this?");
  // The bubble shows the file, not the note that tells the agent where it is (#1302).
  const file = message.getByRole("link", { name: /^Open receipt-[0-9a-f]{12}\.pdf$/ });
  await expect(file).toBeVisible();
  await expect(message).not.toContainText("saved as");
  await expect(message).not.toContainText("extra");
  await expect(page.getByRole("list", { name: "Attached files" })).toHaveCount(0);
  await expect(page.locator(".message.answer").first()).toContainText(".eva/scratch/received/receipt-");
});

test("an @ mentions a project and a vault file, and the agent gets where they are (issue 657)", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  const search = page.getByRole("listbox", { name: "Mention a project or a file" });
  await box.pressSequentially("Plan @exam");
  await expect(search.getByRole("option", { name: /Example app/ })).toBeVisible();
  await box.press("Enter");
  await expect(search).toHaveCount(0);
  await expect(box).toHaveValue("Plan @project:2025-03-02-1015-example-app ");

  await box.pressSequentially("with @trips");
  await search.getByRole("option", { name: /2027-trips\.md/ }).click();
  await expect(box).toHaveValue("Plan @project:2025-03-02-1015-example-app with @file:Journal/2027-trips.md ");
  await page.getByRole("button", { name: "Send", exact: true }).click();

  const message = page.locator(".message.user").last();
  await expect(message).toContainText(
    'is the project "Example app", in the folder Projects/2025-03-02-1015-example-app',
  );
  await expect(message).toContainText("[@file:Journal/2027-trips.md is the file Journal/2027-trips.md of the vault]");
  // The demo engine echoes the last line of the message, so the note reached the agent.
  await expect(page.locator(".message.answer").first()).toContainText("the file Journal/2027-trips.md of the vault");
});

test("in a chat in a clone, an @ gives a vault file as a copy, with no vault path (#706)", async ({ page }) => {
  await logIn(page);
  await openExampleApp(page);
  await newProjectChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  // A project's folder would name the vault, so a chat in a clone mentions files only.
  const search = page.getByRole("listbox", { name: "Mention a file", exact: true });
  await box.pressSequentially("Read @trips");
  await expect(search.getByRole("option", { name: /2027-trips\.md/ })).toBeVisible();
  await expect(search.getByRole("option", { name: /Example app/ })).toHaveCount(0);
  // A clone chat never lists the projects, so a project wait would never end.
  await expect(search.getByText("Projects", { exact: true })).toHaveCount(0);
  await expect(search.getByRole("progressbar", { name: "Eva lists the projects" })).toHaveCount(0);
  await search.getByRole("option", { name: /2027-trips\.md/ }).click();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  // The demo engine echoes the last line of the message: the note of the copy, in the clone.
  await answerInNewClone(page, "is the file .mentions/2027-trips-");
  const answer = page.locator(".message.answer").filter({ hasText: ".mentions/" }).first();
  await expect(answer).toContainText(/is the file \.mentions\/2027-trips-[0-9a-f]{12}\.md/);
  await expect(answer).not.toContainText("Journal/");
});

test("Escape closes the @ search, and an email address opens none", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  const search = page.getByRole("listbox", { name: "Mention a project or a file" });
  await box.pressSequentially("Write to me@exam");
  await expect(search).toHaveCount(0);
  await box.pressSequentially(" @");
  await expect(search).toBeVisible();
  await box.press("Escape");
  await expect(search).toHaveCount(0);
  // A phone has no Escape key: a tap outside the box closes the search too.
  await box.pressSequentially(" @");
  await expect(search).toBeVisible();
  await page.getByRole("heading", { level: 1 }).click();
  await expect(search).toHaveCount(0);
  await box.fill("");
});

test("New chat on a project page opens a chat with Eva that mentions the project (issue 657)", async ({ page }) => {
  await logIn(page);
  await openExampleApp(page);
  await page.locator(".main-header > .more-picker > button").filter({ hasText: "New chat" }).click();
  // On a phone the button is at the left, and the whole menu must stay on the screen.
  const menu = await page.getByRole("menu", { name: "New chat" }).boundingBox();
  expect(menu?.x).toBeGreaterThanOrEqual(0);
  await page.getByRole("menuitem", { name: "With Eva" }).click();
  await expect(page).toHaveURL(/#\/chats\/new$/);
  const box = page.getByRole("region", { name: "New chat", exact: true }).getByRole("textbox", { name: "Message" });
  await expect(box).toHaveValue(/^@project:2025-03-02-1015-example-app /);
  // Other tests share the New chat page, so its text goes away.
  await box.fill("");
});

test("a pasted image and a dropped file attach like a picked file", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  await box.evaluate((textarea) => {
    const clipboard = new DataTransfer();
    clipboard.items.add(new File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" }));
    textarea.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
  });
  const dropped = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["notes"], "notes.txt", { type: "text/plain" }));
    return transfer;
  });
  await page.locator(".composer-box").dispatchEvent("dragover", { dataTransfer: dropped });
  await page.locator(".composer-box").dispatchEvent("drop", { dataTransfer: dropped });
  const attached = page.getByRole("list", { name: "Attached files" });
  await expect(attached.getByRole("listitem")).toHaveCount(2);
  await expect(attached).toContainText("image.png");
  await expect(attached).toContainText("notes.txt");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const message = page.locator(".message.user").last();
  // These bytes are no real image, so the image shows as a file too (#1302).
  await expect(message.getByRole("link", { name: /^Open image-[0-9a-f]{12}\.png$/ })).toBeVisible();
  await expect(message.getByRole("link", { name: /^Open notes-[0-9a-f]{12}\.txt$/ })).toBeVisible();
  await waitUntilNewestChatSeen(page);
});

test("a link pasted over selected text makes a Markdown link, and undo takes it back (issue 1228)", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  const paste = (text: string): Promise<void> =>
    box.evaluate((textarea, pasted) => {
      const clipboard = new DataTransfer();
      clipboard.setData("text/plain", pasted);
      textarea.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }),
      );
    }, text);
  await box.fill("read the docs first");
  await box.evaluate((textarea: HTMLTextAreaElement) => textarea.setSelectionRange(5, 13));
  await paste("https://example.com");
  await expect(box).toHaveValue("read [the docs](https://example.com) first");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(box).toHaveValue("read the docs first");
  // Other tests share the New chat page, so its text goes away.
  await box.fill("");
});

test("a refused file leaves the box and says why (issue 409)", async ({ page }) => {
  await page.route("**/api/files/received*", async (route) => {
    await route.fulfill({ status: 413, json: { error: "Eva takes files up to 25 MB only." } });
  });
  await logIn(page);
  await newChat(page);
  await page
    .locator(".composer input[type=file]:not([accept])")
    .setInputFiles({ name: "video.mp4", mimeType: "video/mp4", buffer: Buffer.from("too big") });
  await expect(page.getByRole("alert")).toContainText("Eva takes files up to 25 MB only.");
  await expect(page.getByRole("list", { name: "Attached files" })).toHaveCount(0);
});
