import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { chooseFileAction, openFolderMenu } from "./support/files.ts";
import { logIn, token, vaultPassword } from "./support/login.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

/** Only a device's own login decrypts, so the browser logs in as a device, with a login link. */
async function logInAsDevice(page: Page): Promise<void> {
  const link = (await (
    await page.request.post("/api/devices/link", { headers: { authorization: `Bearer ${token}` }, data: {} })
  ).json()) as { secret: string };
  expect((await page.request.post("/api/login/link", { data: { secret: link.secret } })).ok()).toBe(true);
}

test("Settings: a vault with no password asks for it twice (#707)", async ({ page }) => {
  await page.route("**/api/vault/secrets", (route) =>
    route.fulfill({
      json: {
        hasKey: false,
        keyChanged: false,
        unlocked: false,
        defaults: [],
        added: [],
        fixed: ["*.eva-secret"],
        waiting: [],
        waitingFiles: [],
      },
    }),
  );
  const sent: unknown[] = [];
  await page.route("**/api/vault/secrets/password", async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        hasKey: true,
        keyChanged: false,
        unlocked: false,
        defaults: [],
        added: [],
        fixed: ["*.eva-secret"],
        waiting: [],
        waitingFiles: [],
      },
    });
  });
  await logIn(page);
  await page.goto("/#/settings/vault/encrypted-files");
  const card = page.getByRole("region", { name: "Encrypted files" });
  await expect(card).toContainText("This vault has no password yet");
  const form = card.getByRole("form", { name: "New vault password" });
  await form.getByLabel("New vault password").fill(vaultPassword);
  await form.getByLabel("The same password again").fill("another long password");
  await form.getByRole("button", { name: "Set the password" }).click();
  await expect(form.getByRole("alert")).toHaveText("The two passwords are not the same.");
  expect(sent).toEqual([]);
  await form.getByLabel("The same password again").fill(vaultPassword);
  await form.getByRole("button", { name: "Set the password" }).click();
  await expect(card.getByRole("status").filter({ hasText: "The vault password is set." })).toBeVisible();
  expect(sent).toEqual([{ password: vaultPassword }]);
});

test("Settings: this tab unlocks, and a default secret pattern waits before it stops (#707)", async ({ page }) => {
  await logInAsDevice(page);
  await page.goto("/#/settings/vault/encrypted-files");
  const card = page.getByRole("region", { name: "Encrypted files" });
  await card.getByLabel("Vault password", { exact: true }).fill(vaultPassword);
  await card.getByRole("button", { name: "Unlock" }).click();
  await expect(card.getByText("This tab is unlocked")).toBeVisible();
  // The pattern of the Encrypt action has no switch: nobody turns it off (#1108).
  const fixed = card
    .getByRole("list", { name: "Default secret files" })
    .getByRole("listitem")
    .filter({ hasText: "*.eva-secret" });
  await expect(fixed).toContainText("Always on");
  await expect(card.getByRole("switch", { name: "Encrypt *.eva-secret" })).toHaveCount(0);

  // A default that the person turns off still applies until a confirmation.
  await card.getByRole("switch", { name: "Encrypt *.pfx" }).click();
  await card.getByRole("button", { name: "Save the list" }).click();
  await expect(card.getByRole("status").filter({ hasText: "These patterns still apply" })).toContainText("*.pfx");
  await expect(card).toContainText("No encrypted file matches them now.");
  await card.getByRole("switch", { name: "Encrypt *.pfx" }).click();
  await card.getByRole("button", { name: "Save the list" }).click();
  await expect(card.getByText("These patterns still apply")).toHaveCount(0);
  await card.getByRole("button", { name: "Lock" }).click();
  // The unlocked view also has a "New vault password" field, so only the exact label waits for the locked view.
  await expect(card.getByLabel("Vault password", { exact: true })).toBeVisible();
});

test("Files: an encrypted file shows a lock, opens with the vault password, saves and locks again (#707)", async ({
  page,
}, testInfo) => {
  const path = `Private/${testInfo.project.name}.secrets`;
  await logInAsDevice(page);
  const password = vaultPassword;
  // The secret file never shows its text before the unlock, not even to a raw request.
  expect(await (await page.request.get(`/api/files?path=${path}`)).text()).not.toContain("demo-value");

  await page.goto(`/#/files/${path}`);
  await expect(page.getByText("This file is encrypted.")).toBeVisible();
  await page.getByLabel("Vault password").fill("a wrong password");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Vault password").fill(password);
  await page.getByRole("button", { name: "Unlock" }).click();
  const file = page.getByRole("region", { name: "File text" });
  await expect(file).toContainText("API_KEY=demo-value");

  await file.getByRole("button", { name: "Edit" }).click();
  await file.getByLabel(`Text of ${path}`).fill("API_KEY=new-value\n");
  await file.getByRole("button", { name: "Save" }).click();
  // The editor closes only when the save lands: a Lock before that would ask about the unsaved text.
  await expect(file.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await expect(file).toContainText("API_KEY=new-value");
  expect(await (await page.request.get(`/api/files?path=${path}`)).text()).not.toContain("new-value");

  // An unsaved edit makes Lock ask first. A no keeps the edit.
  await file.getByRole("button", { name: "Edit" }).click();
  await file.getByLabel(`Text of ${path}`).fill("API_KEY=draft-value\n");
  page.once("dialog", (dialog) => void dialog.dismiss());
  await chooseFileAction(page, "Lock encrypted files");
  await expect(file.getByLabel(`Text of ${path}`)).toHaveValue("API_KEY=draft-value\n");
  page.once("dialog", (dialog) => void dialog.accept());
  await chooseFileAction(page, "Lock encrypted files");
  await expect(page.getByLabel("Vault password")).toBeVisible();
  // The decrypted draft went with the lock: the unlock opens the saved text, not the editor.
  await page.getByLabel("Vault password").fill(password);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(file).toContainText("API_KEY=new-value");
  await expect(file.getByLabel(`Text of ${path}`)).toHaveCount(0);
  await chooseFileAction(page, "Lock encrypted files");
  await expect(page.getByLabel("Vault password")).toBeVisible();
  await page.reload();
  await expect(page.getByText("This file is encrypted.")).toBeVisible();
});

test("Files: an undo while an encrypted file saves stays in the editor", async ({ page }, testInfo) => {
  const path = `Private/${testInfo.project.name}.secrets`;
  await logInAsDevice(page);
  await page.goto(`/#/files/${path}`);
  await page.getByLabel("Vault password").fill(vaultPassword);
  await page.getByRole("button", { name: "Unlock" }).click();
  const file = page.getByRole("region", { name: "File text" });
  await file.getByRole("button", { name: "Edit" }).click();
  const box = file.getByLabel(`Text of ${path}`);
  const before = await box.inputValue();
  const held = Promise.withResolvers<undefined>();
  await page.route("**/api/**", async (route) => {
    if (route.request().method() === "PUT") await held.promise;
    await route.continue();
  });
  await box.fill("API_KEY=other-value\n");
  await file.getByRole("button", { name: "Save", exact: true }).click();
  await box.fill(before);
  held.resolve(undefined);
  await expect(file.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await expect(box).toHaveValue(before);
  // This save also gives the file its first text back, for the other tests.
  await file.getByRole("button", { name: "Save", exact: true }).click();
  await expect(file.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
});

for (const [end, saved] of [
  [".eva-secret", ""],
  [".secrets", ".secrets"],
] as const)
  test(`Files: an unlocked encrypted image named ${end} downloads as ${saved === "" ? "the plain name" : "it is"} (#1108)`, async ({
    page,
  }, testInfo) => {
    const name = `${testInfo.project.name}-photo.png`;
    await logInAsDevice(page);
    await page.goto(`/#/files/Private/${name}${end}`);
    await page.getByLabel("Vault password").fill(vaultPassword);
    await page.getByRole("button", { name: "Unlock" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: `Download ${name}${saved}` }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`${name}${saved}`);
    const bytes = readFileSync(await file.path());
    expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

test("Files: Encrypt gives a plain file the .eva-secret end, and it opens with the lock (#1108)", async ({
  page,
}, testInfo) => {
  const name = `${testInfo.project.name}-plan.md`;
  await logIn(page);
  await page.goto(`/#/files/Private/${name}`);
  await expect(page.getByText("A plan that only I may read.")).toBeVisible();
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain(`It becomes ${name}.eva-secret`);
    void dialog.accept();
  });
  await chooseFileAction(page, "Encrypt");
  await expect(page).toHaveURL(new RegExp(`${name.replace(".", "\\.")}\\.eva-secret$`));
  await expect(page.getByText("This file is encrypted.")).toBeVisible();
  // An encrypted file has no Encrypt item.
  await page.locator(".files-preview").getByRole("button", { name: "More actions" }).click();
  await expect(
    page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: "Copy name" }),
  ).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Encrypt" })).toHaveCount(0);
});

test("Files: New secret file makes an encrypted file, and takes a private key after the unlock (#1481)", async ({
  page,
}, testInfo) => {
  const name = `${testInfo.project.name}-licence.txt`;
  const path = `Private/${name}.eva-secret`;
  await logInAsDevice(page);
  await page.goto("/#/files/Private");
  await openFolderMenu(page);
  await page.getByRole("menu", { name: "Folder actions" }).getByRole("menuitem", { name: "New secret file" }).click();
  const dialog = page.getByRole("dialog", { name: "New secret file" });
  await expect(dialog).toContainText("adds .eva-secret to its name");
  await dialog.getByRole("textbox", { name: "Name" }).fill(name);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`${name.replace(".", "\\.")}\\.eva-secret$`));
  await page.getByLabel("Vault password").fill(vaultPassword);
  await page.getByRole("button", { name: "Unlock" }).click();

  // The editor is open already, and it takes a text that the save of a plain file refuses.
  const file = page.getByRole("region", { name: "File text" });
  const key = ["-----BEGIN", "PRIVATE KEY-----\nZGVtbw==\n-----END", "PRIVATE KEY-----\n"].join(" ");
  await file.getByLabel(`Text of ${path}`).fill(key);
  await file.getByRole("button", { name: "Save" }).click();
  await expect(file.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await expect(file).toContainText("ZGVtbw==");
  expect(await (await page.request.get(`/api/files?path=${path}`)).json()).toMatchObject({ kind: "encrypted" });

  // The file has text now, so the next unlock shows it, not the editor.
  await chooseFileAction(page, "Lock encrypted files");
  await page.getByLabel("Vault password").fill(vaultPassword);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(file).toContainText("ZGVtbw==");
  await expect(file.getByLabel(`Text of ${path}`)).toHaveCount(0);
});

test("Files: New secret file says why it is refused, and the dialog stays open (#1481)", async ({ page }, testInfo) => {
  await logIn(page);
  await page.goto("/#/files/Private");
  await openFolderMenu(page);
  await page.getByRole("menuitem", { name: "New secret file" }).click();
  const dialog = page.getByRole("dialog", { name: "New secret file" });
  await dialog.getByRole("textbox", { name: "Name" }).fill(`${testInfo.project.name}-photo.png`);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("is in this folder already. Pick another name.")).toBeVisible();
  await expect(dialog).toBeVisible();
});

test("Files: Encrypt works on an image too, and warns about an unsaved edit of a text file (#1108)", async ({
  page,
}, testInfo) => {
  const run = testInfo.project.name;
  await logIn(page);
  await page.goto(`/#/files/Private/${run}-scan.png`);
  page.once("dialog", (dialog) => void dialog.accept());
  await chooseFileAction(page, "Encrypt");
  await expect(page).toHaveURL(/scan\.png\.eva-secret$/);
  await expect(page.getByText("This file is encrypted.")).toBeVisible();

  const draft = `Private/${run}-draft.md`;
  await page.goto(`/#/files/${draft}`);
  const file = page.getByRole("region", { name: "File text" });
  await file.getByRole("button", { name: "Edit" }).click();
  await file.getByRole("textbox", { name: `Text of ${draft}` }).fill("# Draft\n\nAn edit that is not saved.\n");
  let question = "";
  page.once("dialog", (dialog) => {
    question = dialog.message();
    void dialog.dismiss();
  });
  await chooseFileAction(page, "Encrypt");
  await expect.poll(() => question).toContain("Your unsaved changes are lost.");
  await expect(page).toHaveURL(/draft\.md$/);
});

test("Files: the Encrypt question says when old plain versions stay on the vault remote (#1110)", async ({
  page,
}, testInfo) => {
  const name = `${testInfo.project.name}-draft.md`;
  await page.route("**/api/vault/secrets/plain-history*", (route) => route.fulfill({ json: { plain: true } }));
  await logIn(page);
  await page.goto(`/#/files/Private/${name}`);
  let question = "";
  page.once("dialog", (dialog) => {
    question = dialog.message();
    void dialog.dismiss();
  });
  await chooseFileAction(page, "Encrypt");
  await expect.poll(() => question).toContain("Its old plain versions stay on the vault remote");
  expect(question).toContain("change each key or password in it");
  await expect(page).toHaveURL(/draft\.md$/);
});

test("Files: Encrypt refuses a file that Eva keeps plain, and says why (#1108)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  page.once("dialog", (dialog) => void dialog.accept());
  await chooseFileAction(page, "Encrypt");
  await expect(page.getByText("Eva keeps this file plain, so she does not encrypt it.")).toBeVisible();
  await expect(page).toHaveURL(/AGENTS\.md$/);
});

test("Files: Decrypt turns an unlocked .eva-secret image into the plain file, after a warning (#1109)", async ({
  page,
}, testInfo) => {
  const name = `${testInfo.project.name}-badge.png`;
  await logInAsDevice(page);
  await page.goto(`/#/files/Private/${name}.eva-secret`);
  // A locked file shows only the unlock form.
  await expect(page.getByText("This file is encrypted.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Decrypt" })).toHaveCount(0);
  await page.getByLabel("Vault password").fill(vaultPassword);
  await page.getByRole("button", { name: "Unlock" }).click();
  let question = "";
  page.once("dialog", (dialog) => {
    question = dialog.message();
    void dialog.accept();
  });
  await page.getByRole("button", { name: "Decrypt" }).click();
  await expect(page).toHaveURL(new RegExp(`${name.replace(".", "\\.")}$`));
  expect(question).toContain(`It becomes ${name}, a plain file`);
  expect(question).toContain("goes to the vault remote");
  await expect(page.getByText("This file is encrypted.")).toHaveCount(0);
});

test("Files: Decrypt of a text file is in its menu, and a .secrets file has no Decrypt (#1109)", async ({
  page,
}, testInfo) => {
  const run = testInfo.project.name;
  await logInAsDevice(page);
  await page.goto(`/#/files/Private/${run}.secrets`);
  await page.getByLabel("Vault password").fill(vaultPassword);
  await page.getByRole("button", { name: "Unlock" }).click();
  const secrets = page.getByRole("region", { name: "File text" });
  await secrets.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Lock encrypted files" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Decrypt" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.goto(`/#/files/Private/${run}-memo.md.eva-secret`);
  const memo = page.getByRole("region", { name: "File text" });
  await expect(memo).toContainText("A memo to decrypt.");
  await memo.getByRole("button", { name: "More actions" }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("menuitem", { name: "Decrypt" }).click();
  await expect(page).toHaveURL(new RegExp(`${run}-memo\\.md$`));
  await expect(page.getByRole("region", { name: "File text" })).toContainText("A memo to decrypt.");
});
