import { expect, test } from "@playwright/test";
import { restingBottom } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Settings: Update to a version lists each version in a row, warns on a major one, and installs it", async ({
  page,
}) => {
  const status = {
    kind: "executable",
    frequency: "daily",
    install: "minor",
    phase: "idle",
    current: "0.2.0",
    latest: "1.0.0",
    available: true,
    target: "0.3.0",
    heldBack: "1.0.0",
    releases: [
      {
        version: "1.0.0",
        notes: "",
        level: "major",
        summary: "Breaking changes:\n• feat!: rename the keys (1.0.0)\n\nNew features:\n• feat: voice notes (0.3.0)",
        headline: "Rename the keys.",
        // The browser uses the time zone of the test machine, so the day is the 12th or the 13th.
        publishedAt: "2025-10-12T12:00:00Z",
      },
      {
        version: "0.3.0",
        notes: "",
        level: "minor",
        summary: "New features:\n• feat: voice notes (0.3.0)",
        headline: "Voice notes.",
        publishedAt: null,
      },
    ],
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
  };
  const installs: unknown[] = [];
  await page.route("**/api/update/check", async (route) => {
    await route.fulfill({ json: status });
  });
  await page.route("**/api/update", async (route) => {
    if (route.request().method() === "POST") installs.push(route.request().postDataJSON());
    await route.fulfill({ json: status });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Eva updates" });
  await expect(card.getByText("1.0.0 is held back by the update policy (minor)")).toBeVisible();
  // A version waits, so EVE looks surprised.
  await expect(card.locator(".mk.e-surprise")).toHaveCount(1);
  await card.getByRole("button", { name: "Update to a version…" }).click();
  const dialog = page.getByRole("dialog", { name: "Update to a version" });
  await expect(dialog).toBeVisible();
  // The dialog listens for Escape from the same React step that moves the focus into it.
  await expect(dialog.getByRole("radio", { checked: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // Focus goes back to the button that opened the dialog.
  await expect(card.getByRole("button", { name: "Update to a version…" })).toBeFocused();
  await card.getByRole("button", { name: "Update to a version…" }).click();
  const versions = dialog.getByRole("radiogroup", { name: "Version" });
  await expect(versions.getByRole("radio")).toHaveCount(2);
  // Focus starts on the picked version.
  await expect(versions.getByRole("radio", { checked: true })).toBeFocused();
  await expect(versions).toContainText("v1.0.0");
  await expect(versions).toContainText(/1[23] Oct 2025/);
  await expect(versions).toContainText("Rename the keys.");
  await expect(versions).toContainText("Voice notes.");
  await expect(dialog.locator(".version-row.installed")).toContainText("v0.2.0");
  await expect(dialog.locator(".version-row.installed")).toContainText("Installed");
  await expect(versions.getByText("New", { exact: true })).toHaveCount(2);
  await expect(dialog.getByRole("alert")).toContainText("It can break things");
  await dialog.getByText("Every change up to v1.0.0").click();
  await expect(dialog.getByText("feat!: rename the keys (1.0.0)")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "See v1.0.0 on GitHub" })).toHaveAttribute(
    "href",
    "https://github.com/guplem/eva/releases/tag/v1.0.0",
  );
  await expect(dialog).toContainText("Your chats stay as they are.");
  if (test.info().project.name === "phone") {
    // A phone shows the dialog as a bottom sheet, with its buttons at full width.
    const box = await dialog.boundingBox();
    expect(Math.abs((box?.y ?? 0) + (box?.height ?? 0) - (page.viewportSize()?.height ?? 0))).toBeLessThanOrEqual(1);
    const heights = await dialog
      .locator("button, summary, a")
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(36);
  }
  // The arrow keys move the pick, as in any radio group.
  await versions.getByRole("radio", { checked: true }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(versions.getByRole("radio", { checked: true })).toHaveValue("0.3.0");
  await versions.getByRole("radio", { name: /v1\.0\.0/ }).check();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await versions.getByRole("radio", { name: /v0\.3\.0/ }).check();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Update to v0.3.0 and restart" }).click();
  await expect.poll(() => installs).toEqual([{ version: "0.3.0" }]);
  await expect(dialog).toHaveCount(0);
});

test("Settings: the Versions card names a newer Eva, and its Update button opens the version dialog", async ({
  page,
}) => {
  const status = {
    kind: "executable",
    frequency: "daily",
    install: "minor",
    phase: "idle",
    current: "0.2.0",
    latest: "0.3.0",
    available: true,
    target: "0.3.0",
    heldBack: null,
    releases: [
      {
        version: "0.3.0",
        notes: "",
        level: "minor",
        summary: "New features:\n• feat: voice notes (0.3.0)",
        headline: "Voice notes.",
        publishedAt: null,
      },
    ],
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
  };
  await page.route("**/api/update/check", async (route) => {
    await route.fulfill({ json: status });
  });
  await page.route("**/api/update", async (route) => {
    await route.fulfill({ json: status });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await expect(card).toContainText("(0.3.0 available)");
  const update = card.getByRole("button", { name: "Update" }).first();
  await update.click();
  const dialog = page.getByRole("dialog", { name: "Update to a version" });
  await expect(dialog.getByRole("radio", { name: /v0\.3\.0/ })).toBeChecked();
  // The dialog listens for Escape from the same React step that moves the focus into it.
  await expect(dialog.getByRole("radio", { name: /v0\.3\.0/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // Focus goes back to the button that opened the dialog.
  await expect(update).toBeFocused();
});

test("Settings: the Versions card looks for a newer Eva when it opens, as for each tool", async ({ page }) => {
  // The automatic check is off, so Eva has never looked.
  const unchecked = {
    kind: "executable",
    frequency: "off",
    install: "minor",
    phase: "idle",
    current: null,
    latest: null,
    available: false,
    target: null,
    heldBack: null,
    releases: [],
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
  };
  const checked = {
    ...unchecked,
    current: "0.2.0",
    latest: "0.3.0",
    available: true,
    target: "0.3.0",
    releases: [
      { version: "0.3.0", notes: "", level: "minor", summary: "", headline: "Voice notes.", publishedAt: null },
    ],
    lastCheckAt: "2026-10-22T10:00:00Z",
  };
  const checks: unknown[] = [];
  await page.route("**/api/update/check", async (route) => {
    checks.push(route.request().postDataJSON());
    await route.fulfill({ json: checked });
  });
  await page.route("**/api/update", async (route) => {
    await route.fulfill({ json: unchecked });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  await expect(page.getByRole("region", { name: "Versions" })).toContainText("(0.3.0 available)");
  // A recent check answers at once, so each page open does not ask GitHub.
  expect(checks).toEqual([{ ifStale: true }]);
});

test("Settings: the changelog lists each release with its own changes", async ({ page }) => {
  await page.route("**/api/update/changelog", async (route) => {
    await route.fulfill({
      json: [
        {
          version: "0.3.0",
          publishedAt: null,
          sections: [
            { title: "New features", changes: [{ text: "Voice notes", pullRequest: 7 }] },
            { title: "Fixes and other changes", changes: [{ text: "A typo", pullRequest: null }] },
          ],
          installed: false,
        },
        { version: "0.2.0", publishedAt: null, sections: [], installed: true },
      ],
    });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  // The Versions card above grows when its list comes, and pushes Changelog down. When that happens between
  // the press and the release, the browser sends no click. Update all shows after the last answer, when two
  // or more tools can update, as in the demo.
  await expect(
    page.getByRole("region", { name: "Versions" }).getByRole("button", { name: "Update all" }),
  ).toBeVisible();
  const card = page.getByRole("region", { name: "Eva updates" });
  await card.getByRole("button", { name: "Changelog" }).click();
  const dialog = page.getByRole("dialog", { name: "Changelog" });
  await expect(dialog).toContainText("v0.3.0");
  // Every change shows at once, with no toggle to open (#1214).
  await expect(dialog.getByRole("region", { name: "New features in v0.3.0" })).toContainText("Voice notes #7");
  await expect(dialog.getByRole("region", { name: "Fixes and other changes in v0.3.0" })).toContainText("A typo");
  await expect(dialog.getByText(/Every change in/)).toHaveCount(0);
  const installedRow = dialog.locator(".version-row", { hasText: "v0.2.0" });
  await expect(installedRow).toContainText("Installed");
  await expect(installedRow).toContainText("No listed changes.");
  await expect(dialog.getByRole("link", { name: "v0.3.0" })).toHaveAttribute(
    "href",
    "https://github.com/guplem/eva/releases/tag/v0.3.0",
  );
  // A tap on a change, not only on the version, opens the release page.
  await page.context().route("https://github.com/**", (route) => route.fulfill({ body: "release" }));
  const releaseTab = page.waitForEvent("popup");
  // The link lies over the changes. A click on the row waits until the sheet stops, and its link may take the click.
  const row = dialog.locator(".version-row", { hasText: "v0.3.0" });
  // On a phone the sheet slides in. Boxes read while it moves put the click on the dialog, not the row.
  await restingBottom(dialog);
  const rowBox = await row.boundingBox();
  const changeBox = await row.getByText("A typo").boundingBox();
  if (rowBox === null || changeBox === null) throw new Error("The release row is not on the screen.");
  await row.click({
    position: { x: changeBox.x - rowBox.x + 4, y: changeBox.y - rowBox.y + changeBox.height / 2 },
  });
  expect((await releaseTab).url()).toBe("https://github.com/guplem/eva/releases/tag/v0.3.0");
  await (await releaseTab).close();
  // The pull request number sits above the row link, so it opens that pull request.
  const pullRequestTab = page.waitForEvent("popup");
  await dialog.getByRole("link", { name: "Pull request #7, in a new tab" }).click();
  expect((await pullRequestTab).url()).toBe("https://github.com/guplem/eva/pull/7");
  await (await pullRequestTab).close();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Changelog" })).toBeFocused();
});

test("Settings: the changelog says why it cannot read the releases", async ({ page }) => {
  await page.route("**/api/update/changelog", async (route) => {
    await route.fulfill({
      status: 502,
      json: { error: "GitHub answered 403 for the list of releases.", code: "update_failed" },
    });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  await page.getByRole("region", { name: "Eva updates" }).getByRole("button", { name: "Changelog" }).click();
  await expect(page.getByRole("dialog", { name: "Changelog" }).getByRole("status")).toContainText(
    "GitHub answered 403 for the list of releases.",
  );
});

test("Settings: the update choices are chips, and the major update policy shows a warning", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Updates");
  const policy = page.getByRole("group", { name: "Eva installs by herself" });
  await expect(page.getByText("With this choice, Eva installs it by herself.")).toHaveCount(0);
  await policy.getByRole("button", { name: "Every release, even major ones" }).click();
  await expect(page.getByRole("region", { name: "Eva updates" }).getByRole("alert")).toContainText("A major update");
  await expect(policy.getByRole("button", { name: "Every release, even major ones" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByText("With this choice, Eva installs it by herself.")).toBeVisible();
  await policy.getByRole("button", { name: "Fixes and new features" }).click();
  await expect(page.getByText("With this choice, Eva installs it by herself.")).toHaveCount(0);
  const frequency = page.getByRole("group", { name: "Install updates automatically" });
  await expect(frequency.getByRole("button")).toHaveCount(4);
});

test("Settings: Check and install waits until the new Eva answers, not the old one", async ({ page }) => {
  const base = {
    kind: "executable",
    frequency: "daily",
    install: "minor",
    current: "0.1.0",
    latest: "0.2.0",
    target: "0.2.0",
    heldBack: null,
    releases: [],
    available: true,
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
  };
  let restarting = false;
  let readsWhileRestarting = 0;
  await page.route("**/api/update", async (route) => {
    if (route.request().method() === "POST") {
      restarting = true;
      await route.fulfill({ json: { ...base, phase: "restarting" } });
      return;
    }
    if (restarting) readsWhileRestarting += 1;
    // The old Eva answers twice more while a chat ends, then the new one answers.
    const old = restarting && readsWhileRestarting <= 2;
    await route.fulfill({ json: { ...base, phase: old ? "restarting" : "idle", available: !restarting } });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  await page.getByRole("button", { name: "Check and install" }).click();
  await expect(page.getByText("Eva restarts with 0.2.0 when no chat runs…")).toBeVisible();
  // The progress bar says the wait, so the status callout does not repeat it.
  await expect(page.getByRole("region", { name: "Eva updates" }).locator(".callout")).toHaveCount(0);
  await expect(page.getByText("Eva restarted with the new version.")).toBeVisible({ timeout: 20_000 });
  expect(readsWhileRestarting).toBe(3);
  // The install worked, so EVE looks happy.
  await expect(page.getByRole("region", { name: "Eva updates" }).locator(".mk.e-joy")).toHaveCount(1);
});

test("Settings: an install shows a bar that fills with the download", async ({ page }) => {
  const base = {
    kind: "executable",
    frequency: "daily",
    install: "minor",
    current: "0.1.0",
    latest: "0.2.0",
    target: "0.2.0",
    heldBack: null,
    releases: [],
    available: true,
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
    download: null,
  };
  let installing = false;
  let finish = (): void => undefined;
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/api/update", async (route) => {
    if (route.request().method() === "POST") {
      installing = true;
      // The request ends only after the download, as in Eva.
      await finished;
      installing = false;
      await route.fulfill({ json: { ...base, phase: "idle", current: "0.2.0", available: false } });
      return;
    }
    await route.fulfill({
      json: installing
        ? { ...base, phase: "updating", download: { receivedBytes: 42, totalBytes: 100 } }
        : { ...base, phase: "idle" },
    });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Eva updates" });
  await card.getByRole("button", { name: "Check and install" }).click();
  const bar = card.getByRole("progressbar", { name: "Installing 0.2.0…" });
  await expect(bar).toHaveAttribute("aria-valuenow", "42");
  await expect(card.getByText("42%", { exact: true })).toBeVisible();
  // The bar shows the share, so the status callout does not repeat it.
  await expect(card.locator(".callout")).toHaveCount(0);
  finish();
  await expect(card.getByRole("progressbar")).toHaveCount(0);
  await expect(card.locator(".callout")).toHaveText("Updates: 0.2.0 is the latest; checks daily");
});

test("Settings: an install goes on when a proxy drops the request", async ({ page }) => {
  const base = {
    kind: "executable",
    frequency: "daily",
    install: "minor",
    current: "0.1.0",
    latest: "0.2.0",
    target: "0.2.0",
    heldBack: null,
    releases: [],
    available: true,
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
    download: null,
  };
  let reads = 0;
  let posted = false;
  await page.route("**/api/update", async (route) => {
    if (route.request().method() === "POST") {
      posted = true;
      // `tailscale serve` gave up on the long request. The download goes on.
      await route.fulfill({ status: 502, body: "Bad Gateway" });
      return;
    }
    if (!posted) {
      await route.fulfill({ json: { ...base, phase: "idle" } });
      return;
    }
    reads += 1;
    // The download goes on for a moment, then the new Eva answers. Two loops read, so the
    // page may never see "restarting": the new version alone must say that the install worked.
    await route.fulfill({
      json:
        reads <= 2 ? { ...base, phase: "updating" } : { ...base, phase: "idle", current: "0.2.0", available: false },
    });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Eva updates" });
  await card.getByRole("button", { name: "Check and install" }).click();
  await expect(card.getByText("Eva restarted with the new version.")).toBeVisible({ timeout: 30_000 });
  await expect(card.getByText(/Bad Gateway/)).toHaveCount(0);
});

test("Settings: an error of Eva herself during an install shows its reason", async ({ page }) => {
  await page.route("**/api/update", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({ status: 500, json: { error: "The release list is broken." } });
      return;
    }
    await route.fulfill({
      json: {
        kind: "executable",
        frequency: "daily",
        install: "minor",
        phase: "idle",
        current: "0.1.0",
        latest: "0.2.0",
        target: "0.2.0",
        heldBack: null,
        releases: [],
        available: true,
        lastCheckAt: null,
        lastError: null,
        failedStep: null,
        failingSince: null,
        download: null,
      },
    });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Eva updates" });
  await card.getByRole("button", { name: "Check and install" }).click();
  await expect(card.getByText("The release list is broken.")).toBeVisible();
  await expect(card.getByRole("progressbar")).toHaveCount(0);
});
