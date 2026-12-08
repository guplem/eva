/**
 * The parts that the capture scripts share: the address of the demo server, its login, the browser,
 * the scenes and their steps (#1335).
 * Start the demo first, in the checkout to capture: `bun run test/e2e/serve-demo.ts`.
 * This file imports nothing from `src/`, so a script of one checkout can capture the demo of another,
 * such as the "before" capture of a pull request.
 */
import { chromium, type Browser, type Page } from "@playwright/test";
import { e2ePorts } from "../test/e2e/e2e-ports.ts";

// test/e2e/serve-demo.ts serves the demo vault on this port, with this token.
export const demoUrl = `http://127.0.0.1:${String(e2ePorts().demo)}/`;
const demoToken = "e2e-demo-token";

/** Set EVA_CAPTURE_CHROMIUM to a Chromium program when Playwright has no browser of its own version. */
export function launchBrowser(): Promise<Browser> {
  const executablePath = process.env["EVA_CAPTURE_CHROMIUM"];
  return chromium.launch(executablePath === undefined ? {} : { executablePath });
}

/** Logs in with the demo token, and waits until the login page goes away. */
export async function logIn(page: Page): Promise<void> {
  await page.goto(demoUrl);
  await page.getByLabel(/Token/).fill(demoToken);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByLabel(/Token/).waitFor({ state: "detached" });
}

export interface View {
  readonly device: "computer" | "phone";
  readonly theme: "light" | "dark";
}

/**
 * A screen that needs steps before its capture, such as an open dialog. The context comes from the
 * script: the chats that the design guide makes, or nothing.
 */
export interface Scene<Context> {
  readonly name: string;
  /** Brings the logged-in page to the state of the capture. Gives the id of a chat that it starts. */
  readonly show: (page: Page, view: View, context: Context) => Promise<unknown>;
  /** Puts the page back, so the next scene starts from a clean page. */
  readonly after?: (page: Page, startedChat: unknown) => Promise<void>;
}

/**
 * The scenes with the asked names, in the asked order, or every scene when no name is asked for.
 * An unknown name stops the script before its first capture: a capture must never go missing silently.
 * `extra` holds the other names that the script knows, such as the faces of the design guide.
 */
export function pickScenes<Context>(
  scenes: readonly Scene<Context>[],
  names: readonly string[],
  extra: readonly string[] = [],
): Scene<Context>[] {
  if (names.length === 0) return [...scenes];
  const picked: Scene<Context>[] = [];
  for (const name of names) {
    const scene = scenes.find((each) => each.name === name);
    if (scene !== undefined) picked.push(scene);
    else if (!extra.includes(name)) {
      const known = [...scenes.map((each) => each.name), ...extra].join(", ");
      throw new Error(`Unknown scene: ${name}. Known scenes: ${known}.`);
    }
  }
  return picked;
}

export type CaptureTarget =
  | { readonly kind: "address"; readonly address: string; readonly name: string }
  | { readonly kind: "scene"; readonly scene: Scene<undefined>; readonly name: string };

/**
 * The captures that the arguments of `capture-ui.ts` ask for. A word that starts with `#` is an
 * address, such as `#/settings`. Any other word is the name of a scene.
 */
export function captureTargets(words: readonly string[], scenes: readonly Scene<undefined>[]): CaptureTarget[] {
  const asked = words.length > 0 ? words : ["#/chats"];
  return asked.map((word) => {
    if (word.startsWith("#")) return { kind: "address", address: word, name: addressName(word) };
    const [scene] = pickScenes(scenes, [word]);
    if (scene === undefined) throw new Error(`Unknown scene: ${word}.`);
    return { kind: "scene", scene, name: scene.name };
  });
}

/** `#/settings/setup/engine` becomes `settings-setup-engine`. */
function addressName(address: string): string {
  return address.replace(/^#\/?/, "").replace(/[^a-z0-9]+/gi, "-") || "home";
}

export async function openAddress(page: Page, address: string, ready: string): Promise<void> {
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, address);
  await page.getByRole("heading", { level: 1, name: ready }).waitFor();
}

export async function openChat(page: Page, id: string): Promise<void> {
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, `#/chat/${id}`);
  await page.locator(".message.answer, .approval-card").first().waitFor();
}

/**
 * Makes an empty Assistant chat, opens it, and gives its id once the page shows it. The New chat
 * button makes no chat until the first message, so the request goes to the API.
 */
export async function newChat(page: Page): Promise<string> {
  const created = await page.request.post(`${demoUrl}api/sessions`, { data: { mode: "assistant" } });
  const { id } = (await created.json()) as { id: string };
  await page.evaluate((chatId) => {
    window.location.hash = `#/chat/${chatId}`;
  }, id);
  await page.waitForURL(new RegExp(`#/chats/${id}$`));
  await page.getByRole("heading", { level: 1, name: "New chat" }).waitFor();
  return id;
}

export async function send(page: Page, text: string): Promise<void> {
  const composer = page.getByLabel("Message").first();
  await composer.fill(text);
  // Ctrl+Enter is the default send key. Enter starts a new line.
  await composer.press("ControlOrMeta+Enter");
}

export async function rename(page: Page, title: string): Promise<void> {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { level: 1, name: title }).waitFor();
}

/** Eva refuses to delete a chat while she still saves its turn, so the delete tries again for a while. */
export async function deleteChat(page: Page, id: unknown): Promise<void> {
  if (typeof id !== "string") return;
  for (let tries = 0; ; tries += 1) {
    const response = await page.request.delete(`${demoUrl}api/sessions/${encodeURIComponent(id)}`);
    if (response.ok()) return;
    const failure = (await response.json()) as { code?: string; error?: string };
    if (failure.code !== "session_busy" || tries >= 60)
      throw new Error(`Eva did not delete the chat: ${failure.error}`);
    await page.waitForTimeout(500);
  }
}

/**
 * The last click leaves a focus ring and a tooltip, which the person would not see at rest.
 * A dialog keeps its focus, so its close button does not get a ring either way.
 */
export async function hideHints(page: Page): Promise<void> {
  // The top middle of the page is a title on every page, with no tooltip.
  await page.mouse.move((page.viewportSize()?.width ?? 0) / 2, 1);
  if ((await page.getByRole("dialog").count()) > 0) return;
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
}
