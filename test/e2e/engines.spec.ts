import { expect, test } from "@playwright/test";
import { newChat, waitUntilIdle } from "./support/chat.ts";
import { expectPillOn } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the composer's chip picks the engine before the first message, and the model between turns", async ({ page }) => {
  // The demo finds one engine, and one engine is no choice (#1314). A second one shows the Engine choice.
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const state = (await response.json()) as { engines: string[] };
    await route.fulfill({
      response,
      json: { ...state, engines: [...new Set([...state.engines, "claude-code", "pi"])] },
    });
  });
  await logIn(page);
  const chatId = await newChat(page);
  const chip = page.getByRole("button", { name: /Smart/ });
  await chip.click();
  const menu = page.getByRole("dialog", { name: "Engine, model and effort" });
  const picker = page.locator(".chip-picker > .chip");
  await expect(
    menu.getByRole("group", { name: "Engine" }).getByRole("button", { name: "Claude Code" }),
  ).toHaveAttribute("aria-pressed", "true");
  const models = menu.getByRole("group", { name: "Model" });
  const effort = menu.getByRole("group", { name: "Effort" });
  // Claude Code's Fast model takes no effort, so the chip offers none (#550).
  await models.getByRole("button", { name: "Fast" }).click();
  await expectPillOn(models, "Fast");
  await expect(effort).toHaveCount(0);
  await expect(picker.locator(".chip-effort")).toHaveCount(0);
  await models.getByRole("button", { name: "Balanced" }).click();
  // The effort is a slider, with the name of its level at its right. It starts at the settings' level.
  const slider = effort.getByRole("slider", { name: "Effort" });
  await expect(slider).toHaveAttribute("aria-valuetext", "Medium");
  await expect(effort.locator(".effort-name")).toHaveText("Medium");
  await slider.press("ArrowLeft");
  await expect(slider).toHaveAttribute("aria-valuetext", "Low");
  await expect(effort.locator(".effort-name")).toHaveText("Low");
  await expect(picker.locator(".chip-effort")).toHaveText("· Low effort");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  // The chip is the one place that shows the model.
  await expect(picker).toContainText("Balanced");
  await expect(picker.locator(".chip-effort")).toHaveText("· Low effort");

  const composer = page.getByLabel("Message").first();
  await composer.fill("Hello Eva");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText(/Echo \d+: Hello Eva/);
  // The chip names the model that answered (#419).
  await expect(picker).toContainText("Balanced · Sonnet 5.5");
  await expect(picker.locator(".chip-effort")).toHaveText("· Low effort");
  // A chat refuses a new model while it is busy, and the vault sync after its turn keeps it busy.
  await waitUntilIdle(page, chatId);
  await picker.click();
  await expect(menu).toContainText("The engine is fixed after the first message");
  // The engine still shows its choice, turned off, so the menu keeps one shape (#1314).
  for (const name of ["Claude Code", "pi"])
    await expect(menu.getByRole("group", { name: "Engine" }).getByRole("button", { name })).toBeDisabled();
  await expectPillOn(menu.getByRole("group", { name: "Engine" }), "Claude Code");
  // A chat that opens locked, such as after a reload, still shows the engines and the reason.
  await page.keyboard.press("Escape");
  await page.reload();
  await picker.click();
  await expect(menu).toContainText("The engine is fixed after the first message");
  await expect(menu.getByRole("group", { name: "Engine" }).getByRole("button", { name: "pi" })).toBeDisabled();
  await expectPillOn(menu.getByRole("group", { name: "Engine" }), "Claude Code");
  // A new model loses the cache, so the menu says what the change costs (lesson 41, #545).
  await expect(menu).toContainText("reads the whole chat again");
  // The chip starts mid-row on a phone, and its menu still fits the screen.
  await expect(menu).toBeInViewport({ ratio: 1 });
  await menu.getByRole("group", { name: "Model" }).getByRole("button", { name: "Smart" }).click();
  // The old answer came from Sonnet, so the chip names the new choice, not the old answer.
  await expect(picker).toContainText("Smart");
  await expect(picker).not.toContainText("Sonnet");
  // The effort changes no history, so it changes after the first message too.
  // A drag over every stop saves the effort once, on release.
  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/effort")) saves.push(request.url());
  });
  const box = await slider.boundingBox();
  if (box === null) throw new Error("The effort slider has no box.");
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 12 });
  await expect(effort.locator(".effort-name")).toHaveText("Max");
  expect(saves).toHaveLength(0);
  await page.mouse.up();
  await expect(picker).toContainText("Smart");
  await expect(picker.locator(".chip-effort")).toHaveText("· Max effort");
  expect(saves).toHaveLength(1);
});

test("the effort slider saves one level at a time, and a failed save shows the chat's level again", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("Hello Eva");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText(/Echo \d+: Hello Eva/);
  const picker = page.locator(".chip-picker > .chip");
  await picker.click();
  const effort = page.getByRole("dialog", { name: "Engine, model and effort" }).getByRole("group", { name: "Effort" });
  const slider = effort.getByRole("slider", { name: "Effort" });
  const name = effort.locator(".effort-name");

  // A slow save: the keys that come during it send only the newest level, after it. The first save
  // waits until the keys are pressed, so a slow machine cannot end it early.
  const sent: string[] = [];
  let releaseSave = (): void => undefined;
  const saveHeld = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route("**/effort", async (route) => {
    sent.push((route.request().postDataJSON() as { effort: string }).effort);
    await saveHeld;
    await route.continue();
  });
  // The new chat starts at Medium, so Low comes first.
  await slider.press("ArrowLeft");
  await expect(effort).toHaveAttribute("aria-busy", "true");
  // The menu closes and opens again during the save, and still waits for it.
  await page.keyboard.press("Escape");
  await picker.click();
  await expect(effort).toHaveAttribute("aria-busy", "true");
  await slider.press("ArrowRight");
  await slider.press("ArrowRight");
  await expect(name).toHaveText("High");
  releaseSave();
  await expect(picker.locator(".chip-effort")).toHaveText("· High effort");
  await expect(effort).toHaveAttribute("aria-busy", "false");
  await expect(name).toHaveText("High");
  expect(sent).toEqual(["low", "high"]);

  await page.unroute("**/effort");
  await page.route("**/effort", (route) => route.fulfill({ status: 500, body: "{}" }));
  const failed = page.waitForResponse("**/effort");
  await slider.press("ArrowRight");
  expect((await failed).status()).toBe(500);
  await expect(effort).toHaveAttribute("aria-busy", "false");
  await expect(name).toHaveText("High");
  await expect(slider).toHaveAttribute("aria-valuetext", "High");
});

test("Settings: each engine has a Test that runs a tiny real prompt", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "AI engines");
  const claudeRow = page.locator(".check-row", { hasText: "Test the Claude Code token" });
  await claudeRow.getByRole("button", { name: "Test" }).click();
  await expect(claudeRow.getByRole("img", { name: "Passed" })).toBeVisible();
  await expect(claudeRow).toContainText("Claude Code answered:");
  const piRow = page.locator(".check-row", { hasText: "Test pi" });
  await piRow.getByRole("button", { name: "Test" }).click();
  // The demo server has only the scripted Claude Code engine.
  await expect(piRow.getByRole("img", { name: "Failed" })).toBeVisible();
  await expect(piRow).toContainText("Eva did not find pi on this machine.");
  await openSettings(page, "Connections");
  await expect(page.getByText("Telegram is not set up: save a bot token.")).toBeVisible();
  await openSettings(page, "Access");
  await expect(page.getByText("Only the Tailscale account that owns this machine.")).toBeVisible();
});

test("Settings: the model and the effort of each mode save at once, and a new Assistant chat starts with its own (#550, #1261)", async ({
  page,
}) => {
  await logIn(page);
  try {
    await openSettings(page, "AI engines");
    await page.getByLabel("Model for Assistant chats").selectOption("sonnet");
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    // The status already says "Saved.", so the reload waits for the save itself.
    const effortSaved = page.waitForResponse(
      (response) => response.url().endsWith("/api/settings") && response.request().method() === "PUT",
    );
    await page.getByLabel("Effort for Assistant chats").selectOption("high");
    await effortSaved;
    const projectSaved = page.waitForResponse(
      (response) => response.url().endsWith("/api/settings") && response.request().method() === "PUT",
    );
    await page.getByLabel("Model for Project chats").selectOption("haiku");
    await projectSaved;
    const projectEffortSaved = page.waitForResponse(
      (response) => response.url().endsWith("/api/settings") && response.request().method() === "PUT",
    );
    await page.getByLabel("Effort for Project chats").selectOption("low");
    await projectEffortSaved;
    await page.reload();
    await expect(page.getByLabel("Model for Assistant chats")).toHaveValue("sonnet");
    await expect(page.getByLabel("Effort for Assistant chats")).toHaveValue("high");
    await expect(page.getByLabel("Model for Project chats")).toHaveValue("haiku");
    await expect(page.getByLabel("Effort for Project chats")).toHaveValue("low");
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("button", { name: /^Chats/ })
      .click();
    await newChat(page);
    const picker = page.locator(".chip-picker > .chip");
    await expect(picker).toContainText("Balanced");
    await expect(picker.locator(".chip-effort")).toHaveText("· High effort");
  } finally {
    // Later tests share the demo vault.
    await page.request.put("/api/settings", {
      data: {
        engines: {
          defaultModel: "opus",
          defaultEffort: "medium",
          projectDefaultModel: "opus",
          projectDefaultEffort: "medium",
        },
      },
    });
  }
});

test("the AI engines page lists what Eva may do, with the person's own rules apart (#445)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/settings/engines");
  const card = page.getByRole("region", { name: "What Eva may do" });
  await card.getByText("Claude Code, Auto mode").click();
  const assistant = card.getByRole("region", { name: "Assistant chats", exact: true });
  await expect(assistant).toContainText("Asks you first");
  await expect(assistant).toContainText("Push code: git push");
  await expect(card.getByRole("heading", { name: "Your own rules" })).toBeVisible();
  await expect(card.locator("code", { hasText: "Bash(npm test:*)" })).toBeVisible();
  await expect(card.locator("code", { hasText: "Read(./.env)" })).toBeVisible();
  await expect(card).toContainText("This file does not exist.");
});

test("Settings: Claude Code logs in from the page, with a pasted code", async ({ page }) => {
  const codes: string[] = [];
  let refuse = true;
  let answer: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/engines/claude-code/login", (route) =>
    route.fulfill({ json: { url: "https://claude.com/cai/oauth/authorize?code=true&state=e2e-state" } }),
  );
  await page.route("**/api/engines/claude-code/login/finish", async (route) => {
    codes.push((route.request().postDataJSON() as { code: string }).code);
    if (refuse) {
      refuse = false;
      await route.fulfill({
        status: 409,
        json: {
          error: 'Claude did not accept the code. Press "Start the login" to try again.',
          code: "claude_login_failed",
        },
      });
      return;
    }
    // The real login takes seconds, and the page shows that it works meanwhile.
    await answered;
    await route.fulfill({ json: { restartNeeded: true } });
  });
  await logIn(page);
  await openSettings(page, "AI engines");
  // Each step has its own button: Claude's page waits for the link of step 1.
  await expect(page.getByRole("button", { name: "Open Claude's page" })).toBeDisabled();
  await page.getByRole("button", { name: "Start the login" }).click();
  await expect(page.getByRole("link", { name: "Open Claude's page" })).toHaveAttribute(
    "href",
    "https://claude.com/cai/oauth/authorize?code=true&state=e2e-state",
  );
  await expect(page.getByRole("button", { name: "Start again" })).toBeVisible();
  const code = page.getByLabel("The code from Claude's page");
  await code.fill("wrong-code");
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Claude did not accept the code." })).toBeVisible();
  // The refused code ended the login, so its link goes, and a new login starts.
  await expect(page.getByRole("link", { name: "Open Claude's page" })).toBeHidden();
  await page.getByRole("button", { name: "Start the login" }).click();
  await expect(page.getByRole("link", { name: "Open Claude's page" })).toBeVisible();
  await code.fill("two words");
  await expect(page.getByRole("button", { name: "Finish" })).toBeDisabled();
  await code.fill("e2e-code#e2e-state");
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("button", { name: "Checking the code…" })).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "waits for the token" })).toBeVisible();
  answer();
  await expect(page.getByRole("status").filter({ hasText: "Logged in to Claude." })).toBeVisible();
  expect(codes).toEqual(["wrong-code", "e2e-code#e2e-state"]);
  // The token stays the way that needs a terminal, one tap away.
  await page.getByRole("button", { name: "Get a token in a terminal instead" }).click();
  await expect(page.getByText("claude setup-token").first()).toBeVisible();
});

test("Settings: Claude Code takes a provider from a preset, and uses it with its key (#1215)", async ({ page }) => {
  await logIn(page);
  try {
    await openSettings(page, "AI engines");
    const card = page.getByRole("region", { name: "Claude Code with another provider" });
    await card.getByRole("button", { name: "DeepSeek" }).click();
    await expect(card.getByLabel("Web address")).toHaveValue("https://api.deepseek.com/anthropic");
    await expect(card.getByLabel("Fast model")).toHaveValue("deepseek-flash");
    // Other empties the fields for the person's own provider.
    await card.getByRole("button", { name: "Other" }).click();
    await expect(card.getByLabel("Web address")).toHaveValue("");
    await card.getByRole("button", { name: "DeepSeek" }).click();
    // A half provider would send the key to Anthropic, so the page does not save it.
    await card.getByLabel("Smart model").fill("");
    await expect(card.getByRole("button", { name: "Save the provider", exact: true })).toBeDisabled();
    await card.getByRole("button", { name: "DeepSeek" }).click();
    await card.getByRole("button", { name: "Save the provider", exact: true }).click();
    await expect(card.getByText("The provider has no key yet")).toBeVisible();
    await card.getByLabel("provider API key", { exact: true }).fill("sk-example-provider-key");
    await card.getByRole("button", { name: "Save the provider API key" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Press Restart Eva" }).first()).toBeVisible();
    await expect(card.getByText("Claude Code uses the provider at https://api.deepseek.com/anthropic")).toBeVisible();
    // The Claude Code card says that its login waits.
    await expect(
      page.getByRole("region", { name: "Claude Code", exact: true }).getByText("not this login"),
    ).toBeVisible();
  } finally {
    // The demo server is shared: leave no provider for the next test, also after a failure.
    await page.request.delete("/api/secrets/claudeProviderKey");
    await page.request.put("/api/settings", { data: { engines: { claudeCode: { provider: null } } } });
  }
});

test("Settings: pi logs in from the page with an API key, and the key goes only to pi (#811)", async ({ page }) => {
  const answers: string[] = [];
  let loggedIn = false;
  const waiting = {
    status: "waiting",
    provider: "openrouter",
    link: null,
    question: { message: "Enter OpenRouter API key", kind: "secret", placeholder: "", choices: [] },
    progress: null,
    error: null,
  };
  await page.route("**/api/engines/pi/providers", (route) =>
    route.fulfill({
      json: [{ id: "openrouter", name: "OpenRouter", methods: ["api_key"], subscription: false, loggedIn }],
    }),
  );
  await page.route("**/api/engines/pi/login", (route) =>
    route.fulfill({
      json: route.request().method() === "POST" ? waiting : { ...waiting, status: "idle", question: null },
    }),
  );
  // The demo has no pi program: the setup state says that the page installed one.
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...setup, installedEngines: ["pi"] } });
  });
  await page.route("**/api/engines/pi/models", (route) =>
    route.fulfill({ json: loggedIn ? [{ id: "openrouter/z/model", name: "Z Model", provider: "openrouter" }] : [] }),
  );
  await page.route("**/api/engines/pi/login/answer", async (route) => {
    answers.push((route.request().postDataJSON() as { text: string }).text);
    loggedIn = true;
    await route.fulfill({ json: { ...waiting, status: "done", question: null } });
  });
  await logIn(page);
  await openSettings(page, "AI engines");
  const card = page.getByRole("region", { name: "pi" });
  await card.getByRole("button", { name: "Log in", exact: true }).click();
  const key = card.getByLabel("Enter OpenRouter API key");
  await expect(key).toHaveAttribute("type", "password");
  await key.fill("pasted-key");
  await card.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("status").filter({ hasText: "pi is logged in to OpenRouter." })).toBeVisible();
  await expect(card.getByText("pi is logged in to OpenRouter.")).toBeVisible();
  expect(answers).toEqual(["pasted-key"]);
  // The tier fields suggest the models of the new login (#817).
  await expect(page.locator('#pi-model-choices option[value="openrouter/z/model"]')).toHaveCount(1);
});

test("Settings: a done Claude Code login shows as logged in, and logs out after a warning", async ({ page }) => {
  let saved = true;
  await page.route("**/api/settings", async (route) => {
    const response = await route.fetch();
    const settings = (await response.json()) as { secretsSet: Record<string, boolean> };
    await route.fulfill({
      response,
      json: { ...settings, secretsSet: { ...settings.secretsSet, claudeOauthToken: saved } },
    });
  });
  const removed: string[] = [];
  await page.route("**/api/secrets/claudeOauthToken", async (route) => {
    removed.push(route.request().method());
    saved = false;
    await route.fulfill({ json: { restartNeeded: true } });
  });
  await logIn(page);
  await openSettings(page, "AI engines");
  const loggedIn = page.getByRole("group", { name: "Claude Code login" });
  await expect(loggedIn).toContainText("You are logged in to Claude Code.");
  await expect(page.getByRole("button", { name: "Start the login" })).toHaveCount(0);
  await expect(page.locator(".check-row", { hasText: "Test the Claude Code token" })).toBeVisible();
  await loggedIn.getByRole("button", { name: "Log in again" }).click();
  await expect(page.getByRole("button", { name: "Start the login" })).toBeVisible();
  await page.getByRole("button", { name: "Keep the current login" }).click();
  await loggedIn.getByRole("button", { name: "Log out of Claude Code" }).click();
  const question = page.getByRole("dialog", { name: "Log out of Claude Code" });
  await expect(question).toContainText("Chats with Claude Code stop until you log in again.");
  await question.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Logged out of Claude Code." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start the login" })).toBeVisible();
  expect(removed).toEqual(["DELETE"]);
});

test("a login of pi updates the setup, so its step does not still ask for an engine", async ({ page }) => {
  let loggedIn = false;
  const waiting = {
    status: "waiting",
    provider: "openrouter",
    link: null,
    question: { message: "Enter the key", kind: "secret", placeholder: "", choices: [] },
    progress: null,
    error: null,
  };
  await page.route("**/api/engines/pi/providers", (route) =>
    route.fulfill({
      json: [{ id: "openrouter", name: "OpenRouter", methods: ["api_key"], subscription: false, loggedIn }],
    }),
  );
  await page.route("**/api/engines/pi/login", (route) =>
    route.fulfill({
      json: route.request().method() === "POST" ? waiting : { ...waiting, status: "idle", question: null },
    }),
  );
  await page.route("**/api/engines/pi/login/answer", async (route) => {
    loggedIn = true;
    await route.fulfill({ json: { ...waiting, status: "done", question: null } });
  });
  let readsAfterLogin = 0;
  await page.route("**/api/settings/setup", async (route) => {
    if (loggedIn) readsAfterLogin += 1;
    const response = await route.fetch();
    const setup = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...setup, installedEngines: ["pi"] } });
  });
  await logIn(page);
  await openSettings(page, "AI engines");
  const card = page.getByRole("region", { name: "pi", exact: true });
  await card.getByRole("button", { name: "Log in", exact: true }).click();
  await card.getByLabel("Enter the key").fill("a-key");
  await card.getByRole("button", { name: "Send" }).click();
  await expect.poll(() => readsAfterLogin).toBeGreaterThan(0);
});
