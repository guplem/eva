/**
 * Takes captures of the web page from the demo server.
 * Start a new demo first, in the checkout to capture: `bun run test/e2e/serve-demo.ts`.
 * A scene adds a chat to the demo, so start a new demo for each run that captures a scene.
 *
 * Usage: bun run scripts/capture-ui.ts <out-dir> <prefix> [address-or-scene ...]
 *   An address starts with `#`, such as `#/settings` or `#/settings/setup/engine`. The default is `#/chats`.
 *   Any other word names a scene of `scenes` below: a screen that needs steps first, such as an open dialog.
 *   To capture a new screen, add its scene to `scenes`. An unknown scene stops the script before its first capture.
 *   Each address or scene gives three files: <prefix>-<name>-computer-light.png, -computer-dark and -phone-light.
 *   Set EVA_CAPTURE_CHROMIUM to a Chromium program when Playwright has no browser of its own version.
 *   Set EVA_E2E_PORT to the port of the demo when it does not use the default.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  captureTargets,
  deleteChat,
  hideHints,
  launchBrowser,
  logIn,
  newChat,
  send,
  type Scene,
  type View,
} from "./demo-browser.ts";

// A tall window shows a whole page: each page scrolls inside its own panel, so a full-page shot would cut it.
const views = [
  { device: "computer", theme: "light", viewport: { width: 1280, height: 1500 } },
  { device: "computer", theme: "dark", viewport: { width: 1280, height: 1500 } },
  { device: "phone", theme: "light", viewport: { width: 390, height: 1700 } },
] as const satisfies readonly (View & { viewport: { width: number; height: number } })[];

/** The screens that need steps before their capture. A pull request adds the scene of the screen that it changes. */
const scenes: readonly Scene<undefined>[] = [
  {
    name: "chat-image-full",
    // An image of a chat answer, shown whole over the page (#1302, #1323).
    show: async (page) => {
      const id = await newChat(page);
      await send(page, "frame the vista");
      await page.locator(".message.answer").first().getByRole("button", { name: "Show landscape.png" }).click();
      const image = page.getByRole("dialog", { name: "landscape.png" }).getByRole("img");
      // A slow machine shows the frame before the picture, so the capture waits for its pixels.
      await image.evaluate((element: HTMLImageElement) => element.decode());
      return id;
    },
    after: async (page, id) => {
      await page.keyboard.press("Escape");
      await deleteChat(page, id);
    },
  },
];

const [outDir, prefix, ...given] = process.argv.slice(2);
if (outDir === undefined || prefix === undefined) {
  process.stderr.write("Use: bun run scripts/capture-ui.ts <out-dir> <prefix> [address-or-scene ...]\n");
  process.exit(1);
}
let targets: ReturnType<typeof captureTargets>;
try {
  targets = captureTargets(given, scenes);
} catch (problem) {
  process.stderr.write(`${problem instanceof Error ? problem.message : String(problem)}\n`);
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const browser = await launchBrowser();
try {
  for (const view of views) {
    const page = await browser.newPage({ viewport: view.viewport, colorScheme: view.theme });
    await logIn(page);
    for (const target of targets) {
      let startedChat: unknown;
      if (target.kind === "address") {
        await page.evaluate((hash) => {
          window.location.hash = hash;
        }, target.address);
        // The page reads its data after the address changes; this wait lets it draw.
        await page.waitForTimeout(1500);
      } else {
        startedChat = await target.scene.show(page, view, undefined);
        await hideHints(page);
        // The fonts, the images and the last layout settle before the capture.
        await page.waitForTimeout(800);
      }
      const path = join(outDir, `${prefix}-${target.name}-${view.device}-${view.theme}.png`);
      await page.screenshot({ path });
      process.stdout.write(`${path}\n`);
      if (target.kind === "scene") await target.scene.after?.(page, startedChat);
    }
    await page.close();
  }
} finally {
  await browser.close();
}
