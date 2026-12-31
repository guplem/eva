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
import type { Page } from "@playwright/test";
import {
  captureTargets,
  demoUrl,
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
    name: "sent-message",
    // A chat longer than the screen, just after one more message and its short answer (#1585).
    show: async (page) => {
      await newChat(page);
      await send(page, Array.from({ length: 40 }, (_, line) => `Line ${String(line + 1)} of the notes.`).join("\n\n"));
      await page.locator(".message.answer .answer-actions").first().waitFor();
      await send(page, "What is next?");
      await page.locator(".message.answer .answer-actions").nth(1).waitFor();
      await page.waitForTimeout(1_000);
    },
  },
  {
    name: "chat-states",
    // The list with a chat that works, one that works and is unread, and one that is unread (#1583).
    show: async (page) => {
      const ids: string[] = [];
      for (const { title, works, unread } of [
        { title: "Garden notes", works: false, unread: true },
        { title: "Book the train", works: true, unread: true },
        { title: "Plan the week", works: true, unread: false },
      ]) {
        const created = await page.request.post(`${demoUrl}api/sessions`, { data: { mode: "assistant" } });
        const { id } = (await created.json()) as { id: string };
        ids.push(id);
        await page.request.post(`${demoUrl}api/sessions/${id}/messages`, { data: { text: title } });
        await waitForTurns(page, id);
        await page.request.post(`${demoUrl}api/sessions/${id}/seen`, { data: { turnCount: unread ? 0 : 1 } });
        if (works) {
          await page.request.post(`${demoUrl}api/sessions/${id}/messages`, { data: { text: "go on without end" } });
        }
      }
      await page.goto(`${demoUrl}#/chats/new`);
      await page.reload();
      const list = page.getByRole("button", { name: /^Show the list/ });
      await page.getByRole("region", { name: "New chat", exact: true }).waitFor();
      if (await list.isVisible()) await list.click();
      await page.locator(".status-pill", { hasText: "Working" }).nth(1).waitFor();
      return ids;
    },
    after: async (page, ids) => {
      for (const id of ids as string[]) {
        await page.request.post(`${demoUrl}api/sessions/${id}/stop`, { data: {} });
        await deleteChat(page, id);
      }
    },
  },
  {
    name: "archived-fork",
    // The archived list with one branch of a chat, and the branch open (#1589).
    show: async (page) => {
      const id = await chatWithArchivedFork(page);
      await page.locator(".sidebar .chat-item", { hasText: "Plan the garden" }).first().click();
      const list = page.getByRole("button", { name: /^Show the list/ });
      if (await list.isVisible()) await list.click();
      return id;
    },
    after: async (page, id) => deleteChat(page, id),
  },
  {
    name: "archive-fork-menu",
    // The menu of an open chat that shows a fork (#1589).
    show: async (page) => {
      const id = await chatWithForks(page);
      await page.goto(`${demoUrl}#/chats/${id}`);
      await page.reload();
      await page.getByRole("group", { name: "Branches after answer 1" }).waitFor();
      await page.getByRole("button", { name: "More actions" }).click();
      return id;
    },
    after: async (page, id) => deleteChat(page, id),
  },
  {
    name: "project-new-clone",
    // The wait for a new clone (#1509). Eva never gets the request, so the demo keeps its clones.
    show: async (page) => {
      await page.route("**/clones", (route) => (route.request().method() === "POST" ? undefined : route.continue()));
      await page.goto(`${demoUrl}#/projects/2025-03-02-1015-example-app`);
      await page.getByRole("button", { name: "New clone" }).click();
    },
    after: async (page) => {
      await page.unrouteAll({ behavior: "ignoreErrors" });
    },
  },
  {
    name: "home-session-start",
    // The start of a Things session from the home page, with no chat (#1413).
    show: async (page) => {
      await openHomeWithoutSession(page);
      await page.getByRole("button", { name: "Start doing Things" }).click();
      await page.getByRole("dialog", { name: "Start doing Things" }).waitFor();
    },
    after: async (page) => {
      await page.keyboard.press("Escape");
    },
  },
  {
    name: "home-session",
    // The active Thing and the time left on the home page (#1413).
    show: async (page) => {
      await openHomeWithSession(page);
    },
  },
  {
    name: "home-session-sheet",
    // The session: the actions of the active Thing, the session, the next Thing and the ready ones (#1413).
    show: async (page) => {
      await openHomeWithSession(page);
      await page.locator(".session-thing").click();
      await page.getByRole("dialog", { name: "Things session" }).waitFor();
    },
    after: async (page) => {
      await page.keyboard.press("Escape");
    },
  },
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
  {
    name: "chat-page",
    // A page in a chat answer, with Save and Pin under it (#1130).
    show: async (page) => {
      const id = await newChat(page);
      await send(page, "sketch the stroll daily-steps");
      await page.getByRole("button", { name: "Save to files: daily-steps" }).waitFor();
      return id;
    },
    after: async (page, id) => {
      await deleteChat(page, id);
    },
  },
  {
    name: "page-save-toast",
    // The message after a save, with Show in Files and Tell Eva (#1379).
    show: async (page) => {
      const id = await newChat(page);
      await send(page, "sketch the stroll yearly-steps");
      await page.getByRole("button", { name: "Save to files: yearly-steps" }).click();
      await page.getByRole("dialog", { name: "Save yearly-steps" }).getByRole("button", { name: "Save here" }).click();
      await page.getByRole("button", { name: "Tell Eva" }).waitFor();
      return id;
    },
    after: async (page, id) => {
      await page.getByRole("button", { name: "Close the message" }).click();
      await deleteChat(page, id);
    },
  },
  {
    name: "chat-composer-raw",
    // The message box shows the marks of a Markdown draft in colour while the person types (#1393).
    show: async (page) => {
      const id = await newChat(page);
      await page
        .getByLabel("Message")
        .first()
        .fill(
          [
            "## Plan for the trip",
            "A **bold** idea, an *easy* walk and `trips.md`.",
            "See [the guide](https://example.com/guides/walking) first.",
            "> Pack light,",
            "> and leave early.",
            "```ts",
            'const steps = ["pack", "walk"];',
            "```",
          ].join("\n"),
        );
      return id;
    },
    after: async (page, id) => {
      await page.getByLabel("Message").first().fill("");
      await deleteChat(page, id);
    },
  },
  {
    name: "chat-working",
    // A running answer: its steps in one line, the newest message and the working line (#1535).
    show: async (page) => {
      const id = await newChat(page);
      const composer = page.getByLabel("Message").first();
      await composer.fill("stream it");
      await composer.press("Control+Enter");
      await page.locator(".msg:has(.working) .answer-body").waitFor();
      return id;
    },
    after: async (page, id) => {
      // The approval holds the turn, and a chat at work cannot be deleted.
      await page.getByRole("button", { name: "Allow once" }).first().click();
      await page.getByRole("button", { name: "Retry" }).first().waitFor();
      await deleteChat(page, id);
    },
  },
  {
    name: "chat-raw",
    // An answer and a sent message, each in its raw text with the colours of Markdown (#1393).
    show: async (page) => {
      const id = await newChat(page);
      await send(page, "A **loud** word and `a snippet`, show me the tour of marks");
      const answer = page.locator(".message.answer").filter({ hasText: "Trip plan" }).first();
      await answer.getByRole("button", { name: "Raw text" }).click();
      const sent = page.locator(".msg.me").first();
      await sent.hover();
      await sent.getByRole("button", { name: "Raw text" }).click();
      await page.mouse.move(0, 0);
      return id;
    },
    after: async (page, id) => {
      await deleteChat(page, id);
    },
  },
  {
    name: "page-save-chooser",
    // The chooser of Save under a page of a chat (#1379).
    show: async (page) => {
      const id = await newChat(page);
      // An earlier save in a folder, so the chooser has a recent folder to suggest.
      await send(page, "sketch the stroll monthly-steps");
      await page.getByRole("button", { name: "Save to files: monthly-steps" }).click();
      const earlier = page.getByRole("dialog", { name: "Save monthly-steps" });
      await earlier.getByRole("radiogroup").waitFor();
      // Each view runs the scene, and the demo keeps the page of the view before. The chooser then starts at its folder.
      if (!(await earlier.getByRole("radio", { name: /Journal/ }).isVisible())) {
        await earlier.getByRole("button", { name: "Another folder" }).click();
        const picker = page.getByRole("dialog", { name: "A folder for monthly-steps" });
        await picker.getByRole("button", { name: "Journal", exact: true }).click();
        await picker.getByRole("button", { name: "Pick Journal" }).click();
      }
      await earlier.getByRole("button", { name: "Save here" }).click();
      await page.getByRole("link", { name: "In your notes: monthly-steps" }).waitFor();
      // The message of that save would cover the chooser on a phone.
      await page.getByRole("button", { name: "Close the message" }).click();
      await send(page, "sketch the stroll weekly-steps");
      await page.getByRole("button", { name: "Save to files: weekly-steps" }).click();
      await page.getByRole("dialog", { name: "Save weekly-steps" }).getByRole("radiogroup").waitFor();
      return id;
    },
    after: async (page, id) => {
      await page.keyboard.press("Escape");
      await deleteChat(page, id);
    },
  },
  {
    name: "files-markdown-raw",
    // A note in the raw view, with the colours of its Markdown and a folded link address (#1393).
    show: async (page) => {
      await openFile(page, "Notes/Formats/field-guide.md");
      await page.getByRole("group", { name: "File view" }).getByRole("button", { name: "Raw" }).click();
      await page.locator("pre.raw-text").waitFor();
    },
  },
  {
    name: "files-markdown-edit",
    // A note in the editor, which colours the source while the person types (#1393).
    show: async (page) => {
      await openFile(page, "Notes/Formats/field-guide.md");
      await page.getByRole("button", { name: "Edit" }).click();
      await page.locator(".raw-editor-layer").waitFor();
    },
    after: async (page) => {
      await page.getByRole("button", { name: "Cancel" }).click();
    },
  },
  {
    name: "files-code-edit",
    // A code file in the editor, with the colours of its language (#1393).
    show: async (page) => {
      await openFile(page, "Notes/Formats/garden.py");
      await page.getByRole("button", { name: "Edit" }).click();
      await page.locator(".raw-editor-layer").waitFor();
    },
    after: async (page) => {
      await page.getByRole("button", { name: "Cancel" }).click();
    },
  },
  {
    name: "files-new-menu",
    // The New section of the menu of a folder (#1481).
    show: async (page) => {
      await openFolderMenu(page);
    },
    after: async (page) => {
      await page.keyboard.press("Escape");
    },
  },
  {
    name: "files-new-secret",
    // The dialog of New secret file, with the line about the name (#1481).
    show: async (page) => {
      await openFolderMenu(page);
      await page.getByRole("menuitem", { name: "New secret file" }).click();
      await page.getByRole("dialog", { name: "New secret file" }).waitFor();
    },
    after: async (page) => {
      await page.keyboard.press("Escape");
    },
  },
  {
    name: "page-link-question",
    // Copy link of a temporary page asks first (#1394).
    show: async (page) => {
      const id = await newChat(page);
      await send(page, "sketch the stroll hourly-steps");
      await page.getByRole("button", { name: "Copy link: hourly-steps" }).click();
      await page.getByRole("dialog", { name: "Copy the link of hourly-steps?" }).waitFor();
      return id;
    },
    after: async (page, id) => {
      await page.keyboard.press("Escape");
      await deleteChat(page, id);
    },
  },
  {
    name: "share-chooser",
    // The sheet that asks where a share from the Android share menu goes (#1391).
    show: async (page) => {
      const ids: string[] = [];
      for (const title of ["Weekend trip ideas", "Garden plan"]) {
        const made = await page.request.post(`${demoUrl}api/sessions`, { data: { mode: "assistant" } });
        const { id } = (await made.json()) as { id: string };
        await page.request.post(`${demoUrl}api/sessions/${id}/rename`, { data: { title } });
        ids.push(id);
      }
      // Android posts a share only to a page that the service worker controls.
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.goto(`${demoUrl}#/chats/new`);
      await page.reload();
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
      await page.evaluate(() => {
        const form = document.createElement("form");
        form.method = "POST";
        form.action = "/share";
        form.enctype = "multipart/form-data";
        const text = document.createElement("input");
        text.name = "text";
        text.value = "https://example.com/a";
        form.append(text);
        document.body.append(form);
        form.submit();
      });
      await page.getByRole("dialog", { name: "Share with Eva" }).getByRole("button", { name: "Garden plan" }).waitFor();
      return ids;
    },
    after: async (page, ids) => {
      await page.getByRole("dialog", { name: "Share with Eva" }).getByRole("button", { name: "Cancel" }).click();
      for (const id of Array.isArray(ids) ? ids : []) await deleteChat(page, id);
    },
  },
  {
    name: "chat-actions",
    // The menu of the open chat, with Remind me later (#1521).
    show: async (page) => {
      const id = await openReminderChat(page);
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menu", { name: "Chat actions" }).waitFor();
      return id;
    },
    after: async (page, id) => {
      await page.keyboard.press("Escape");
      await deleteChat(page, id);
    },
  },
  {
    name: "chat-reminder-choices",
    // The choices of Remind me later, in the menu of the open chat (#1521).
    show: async (page) => {
      const id = await openReminderChat(page);
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Remind me later" }).click();
      await page.getByRole("menuitem", { name: "Tomorrow" }).waitFor();
      return id;
    },
    after: async (page, id) => {
      await page.keyboard.press("Escape");
      await deleteChat(page, id);
    },
  },
  {
    name: "chat-reminder-list",
    // The archived chats, with one that comes back at a time (#1521).
    show: async (page, view) => {
      const id = await openReminderChat(page);
      const remindAt = new Date();
      remindAt.setDate(remindAt.getDate() + 1);
      remindAt.setHours(9, 0, 0, 0);
      await page.request.post(`${demoUrl}api/sessions/${id}/archive`, {
        data: { archived: true, remindAt: remindAt.toISOString() },
      });
      if (view.device === "phone") await page.getByRole("button", { name: "Show the list" }).click();
      await page.getByRole("button", { name: /^Archived \(/ }).click();
      await page.getByRole("heading", { name: "Archived" }).waitFor();
      await page.locator(".sidebar .list-item").first().waitFor();
      return id;
    },
    after: async (page, id) => {
      await deleteChat(page, id);
    },
  },
  // A folder with Things in several states, and a note (#1590).
  {
    name: "files-things",
    show: async (page) => {
      await page.evaluate(() => (window.location.hash = "#/files/Projects/2025-03-02-1015-example-app"));
      await page.getByRole("link", { name: /Publish the release/ }).waitFor();
    },
  },
  // The three modes of a Thing in Files (#1570). An older demo has only the first and the last.
  ...(["Formatted", "Form", "Raw"] as const).map((mode) => ({
    name: `thing-${mode.toLowerCase()}`,
    show: async (page: Page) => {
      await openFile(page, "Projects/2025-03-02-1015-example-app/Publish%20the%20release.thing.md");
      await page.getByRole("group", { name: "File view" }).getByRole("button", { name: mode, exact: true }).click();
    },
  })),
  {
    name: "home-pages",
    // The menu of every page on the home page, each with its icon. A computer has the same pages in its rail.
    show: async (page, view) => {
      await page.evaluate(() => (window.location.hash = "#/home"));
      if (view.device !== "phone") return;
      await page.getByRole("button", { name: "All pages" }).click();
      await page.getByRole("menu").waitFor();
    },
    after: async (page) => {
      await page.keyboard.press("Escape");
    },
  },
  {
    name: "things-filters",
    // The filters of the Things page (#1440): beside the list on a computer, in a sheet on a phone.
    show: async (page, view) => {
      await page.evaluate(() => (window.location.hash = "#/things"));
      await page.getByRole("region", { name: "Every Thing" }).getByRole("link").first().waitFor();
      if (view.device !== "phone") return;
      await page.getByRole("button", { name: /^Filters/ }).click();
      await page.getByRole("dialog", { name: "Filters" }).waitFor();
    },
    after: async (page) => {
      await page.keyboard.press("Escape");
    },
  },
];

/** Starts a chat about a task for another day, waits for its answer, and gives its id. */
async function openReminderChat(page: Page): Promise<string> {
  const id = await newChat(page);
  await send(page, "Ask Ana about the museum tickets");
  await page.locator(".message.answer").first().waitFor();
  await page.getByRole("heading", { level: 1, name: "Ask Ana about the museum tickets" }).waitFor();
  return id;
}

/** Waits until the first turn of a chat ended and its vault sync too, so its answer is stored. */
async function waitForTurns(page: Page, id: string): Promise<void> {
  for (let tries = 0; tries < 100; tries += 1) {
    const status = (await (await page.request.get(`${demoUrl}api/status`)).json()) as { busySessionIds: string[] };
    const sessions = (await (await page.request.get(`${demoUrl}api/sessions`)).json()) as {
      id: string;
      turnCount: number;
    }[];
    const stored = sessions.some((session) => session.id === id && session.turnCount > 0);
    if (stored && !status.busySessionIds.includes(id)) return;
    await page.waitForTimeout(100);
  }
  throw new Error("The first turn of the chat did not end.");
}

/** Opens a file of the demo vault on the Files page, and waits for its bar. */
async function openFile(page: Page, path: string): Promise<void> {
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, `#/files/${path}`);
  await page.locator(".files-file-bar").waitFor();
}

/** Opens the menu of a folder of the demo vault, from the header of the Files page. */
async function openFolderMenu(page: Page): Promise<void> {
  await page.evaluate(() => (window.location.hash = "#/files/Private"));
  const header = page.locator(".files-header");
  const button = header.getByRole("button", { name: "More actions" });
  await header.getByRole("heading", { level: 1, name: "Private" }).waitFor();
  // With a mouse on a wide screen the header has no button, so a right click on the name opens it.
  if (await button.isVisible()) await button.click();
  else await header.getByRole("heading", { level: 1 }).click({ button: "right" });
  await page.getByRole("menu", { name: "Folder actions" }).waitFor();
}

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

/** A chat with the main line and two forks, each with its own answer (#1589). */
async function chatWithForks(page: Page): Promise<string> {
  const created = await page.request.post(`${demoUrl}api/sessions`, { data: { mode: "assistant" } });
  const { id } = (await created.json()) as { id: string };
  await page.request.post(`${demoUrl}api/sessions/${id}/messages`, { data: { text: "Plan the garden" } });
  await waitForTurns(page, id);
  const chat = (await (await page.request.get(`${demoUrl}api/sessions/${id}`)).json()) as {
    turns: { lastMessageId: string }[];
  };
  for (const text of ["With a small pond", "With fruit trees"]) {
    const forked = await page.request.post(`${demoUrl}api/sessions/${id}/fork`, {
      data: { atMessageId: chat.turns[0]?.lastMessageId },
    });
    const { session: fork } = (await forked.json()) as { session: { id: string } };
    await page.request.post(`${demoUrl}api/sessions/${fork.id}/messages`, { data: { text } });
    await waitForTurns(page, fork.id);
  }
  return id;
}

/** The same chat with its newest fork archived, and the archived list open. */
async function chatWithArchivedFork(page: Page): Promise<string> {
  const id = await chatWithForks(page);
  const sessions = (await (await page.request.get(`${demoUrl}api/sessions`)).json()) as {
    id: string;
    parentId: string | null;
  }[];
  const fork = sessions.filter((session) => session.parentId === id).at(-1);
  await page.request.post(`${demoUrl}api/sessions/${fork?.id ?? ""}/archive`, {
    data: { archived: true, onlyBranch: true },
  });
  await page.goto(`${demoUrl}#/chats/${id}`);
  await page.reload();
  await page.getByRole("group", { name: "Branches after answer 1" }).waitFor();
  const list = page.getByRole("button", { name: /^Show the list/ });
  if (await list.isVisible()) await list.click();
  await page.getByRole("button", { name: /^Archived \(/ }).click();
  return id;
}

/** The home page with no Things session: a session that an earlier scene started ends first. */
async function openHomeWithoutSession(page: Page): Promise<void> {
  await page.goto(`${demoUrl}#/home`);
  const card = page.getByRole("region", { name: "Things session" });
  await card.getByRole("heading", { name: "Things" }).waitFor();
  await page.request.post(`${demoUrl}api/things/session`, { data: { action: "end", clearActive: true } });
  await page.reload();
  await card.getByRole("button", { name: "Start doing Things" }).waitFor();
}

/** The home page with a Things session and an active Thing, started from the card as a person does. */
async function openHomeWithSession(page: Page): Promise<void> {
  await page.goto(`${demoUrl}#/home`);
  const card = page.getByRole("region", { name: "Things session" });
  await card.getByRole("heading", { name: "Things" }).waitFor();
  if (await card.locator(".session-thing").isVisible()) return;
  const shown = (await (await page.request.get(`${demoUrl}api/things/session`)).json()) as { suggestedUntil: string };
  await page.request.post(`${demoUrl}api/things/session`, {
    data: { action: "start", until: shown.suggestedUntil, unmetNeeds: [] },
  });
  await page.reload();
  await card.locator(".session-thing").waitFor();
}
