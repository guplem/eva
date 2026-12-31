import { expect, test, type Page } from "@playwright/test";
import { newAnsweredChat, newChat } from "./support/chat.ts";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a voice note puts what Eva heard in the box, and the person sends it as text (issue 658)", async ({ page }) => {
  // A tone stands in for the microphone, so no browser flag and no real device is needed.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => {
      const context = new AudioContext();
      const tone = context.createOscillator();
      const output = context.createMediaStreamDestination();
      tone.connect(output);
      tone.start();
      return Promise.resolve(output.stream);
    };
  });
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...status, voiceNotes: true } });
  });
  let audioType = "";
  let release = (): void => undefined;
  const textWaits = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/api\/transcribe\?note=/, async (route) => {
    audioType = (await route.request().headerValue("content-type")) ?? "";
    await textWaits;
    await route.fulfill({ json: { text: "Hello from my voice" } });
  });
  await page.route(/\/api\/transcribe\/progress\?note=/, async (route) => {
    await route.fulfill({ json: { wait: { share: 0.4, leftMs: 20_000 } } });
  });
  await logIn(page);
  await newChat(page);
  await page.getByRole("button", { name: "Record a voice note" }).first().click();
  await expect(page.getByRole("status").filter({ hasText: /Recording \d:\d\d/ })).toBeVisible();
  await page.getByRole("button", { name: "Stop the recording" }).click();

  // While Eva works, the bar shows how far the note is and the time left (#1303).
  await expect(page.locator(".progress-percent")).toHaveText("40% · About 20 s left");
  await expect(page.getByRole("progressbar", { name: "Eva turns the voice note into text" })).toHaveAttribute(
    "aria-valuenow",
    "40",
  );
  release();

  // The text waits in the box, so the person can fix a word that Eva heard wrong.
  const composer = page.getByRole("textbox", { name: "Message" }).first();
  await expect(composer).toHaveValue("Hello from my voice");
  expect(audioType).toMatch(/^audio\//);
  await expect(page.locator(".message.user")).toHaveCount(0);
  await composer.fill("Hello from my fixed voice");
  await page.getByRole("button", { name: "Send", exact: true }).first().click();
  await expect(page.locator(".message.user", { hasText: "Hello from my fixed voice" })).toBeVisible();
  await expect(page.locator(".message.answer").first()).toContainText("Hello from my fixed voice");
  await expect(page.locator(".message.user audio")).toHaveCount(0);
});

test("a microphone that the person allows after leaving the chat goes off at once (issue 1072)", async ({ page }) => {
  // The browser's question waits until the test answers it, as a person who reads it would.
  await page.addInitScript(() => {
    const holder = window as unknown as { allowMicrophone?: () => void; microphone?: MediaStream };
    navigator.mediaDevices.getUserMedia = () =>
      new Promise((resolve) => {
        holder.allowMicrophone = () => {
          const context = new AudioContext();
          const output = context.createMediaStreamDestination();
          context.createOscillator().connect(output);
          holder.microphone = output.stream;
          resolve(output.stream);
        };
      });
  });
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...status, voiceNotes: true } });
  });
  await logIn(page);
  await newChat(page);
  await page.getByRole("button", { name: "Record a voice note" }).first().click();
  await page.waitForFunction(() => "allowMicrophone" in window);
  await openSettings(page);
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { allowMicrophone: () => void }).allowMicrophone());
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { microphone: MediaStream }).microphone.getTracks().map((track) => track.readyState),
      ),
    )
    .toEqual(["ended"]);
});

test("without voice notes, the microphone leads to the button that installs them", async ({ page }) => {
  let installs = 0;
  await page.route("**/api/voice-notes/install", async (route) => {
    installs += 1;
    await route.fulfill({ json: { ok: true, message: "Installed voice notes. Press Restart Eva to turn them on." } });
  });
  await logIn(page);
  await newChat(page);
  await page.getByRole("button", { name: "Set up voice notes" }).first().click();
  await expect(page).toHaveURL(/#\/settings\/updates\/versions$/);
  const row = page.locator("dd", { hasText: "Off, needs" });
  await expect(row).toContainText("speech model");
  await row.getByRole("button", { name: "Install" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Installed voice notes" })).toBeVisible();
  expect(installs).toBe(1);
});

/**
 * A voice for the browser of the tests, which has none. It keeps each spoken text, says the first two words of
 * each part at once, and ends a part only when the test asks.
 */
async function useFakeVoice(page: Page): Promise<void> {
  await page.addInitScript(() => {
    interface FakeUtterance {
      text: string;
      lang: string;
      rate: number;
      voice: unknown;
      onboundary: ((event: { name: string; charIndex: number }) => void) | null;
      onend: (() => void) | null;
      onerror: ((event: { error: string }) => void) | null;
    }
    const spoken: string[] = [];
    let current: FakeUtterance | null = null;
    const voice = { voiceURI: "fake-en", name: "Fake English", lang: "en-US", localService: true, default: true };
    class Utterance {
      text: string;
      lang = "";
      rate = 1;
      voice: unknown = null;
      onboundary = null;
      onend = null;
      onerror = null;
      constructor(text: string) {
        this.text = text;
      }
    }
    const synthesis = {
      get speaking() {
        return current !== null;
      },
      pending: false,
      getVoices: () => [voice],
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      speak(utterance: FakeUtterance) {
        spoken.push(utterance.text);
        current = utterance;
        const second = utterance.text.indexOf(" ") + 1;
        setTimeout(() => {
          utterance.onboundary?.({ name: "word", charIndex: 0 });
          if (second > 0) utterance.onboundary?.({ name: "word", charIndex: second });
        }, 0);
      },
      cancel() {
        const canceled = current;
        current = null;
        canceled?.onerror?.({ error: "interrupted" });
      },
    };
    Object.defineProperty(window, "speechSynthesis", { value: synthesis, configurable: true });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: Utterance, configurable: true });
    Object.assign(window, { fakeVoice: { spoken, end: () => current?.onend?.() } });
  });
  // The default engine is Eva's computer (#1350), so the fake voice of the browser reads only with the browser engine.
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const settings = (await response.json()) as { config: { readAloud: object } };
    settings.config.readAloud = { ...settings.config.readAloud, engine: "browser" };
    return route.fulfill({ response, json: settings });
  });
}

/** The texts that the fake voice said, without the silent space that unlocks the voice at a send. */
function spokenTexts(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (window as unknown as { fakeVoice: { spoken: string[] } }).fakeVoice.spoken.filter((text) => text.trim() !== ""),
  );
}

test("Read aloud reads an answer, shows a bar to move in it, and marks the word that Eva says (#1252)", async ({
  page,
}) => {
  await useFakeVoice(page);
  await logIn(page);
  const title = await newAnsweredChat(page, "Spoken answer");
  const answer = page.locator(".message.answer").first();
  await answer.getByRole("button", { name: "Read aloud" }).click();
  const bar = answer.getByRole("group", { name: "Read aloud" });
  await expect(bar).toBeVisible();
  await expect.poll(async () => (await spokenTexts(page)).join(" ")).toContain(title.split(" ")[0]);
  await expect.poll(() => page.evaluate(() => CSS.highlights.has("eva-read-aloud"))).toBe(true);
  // A drag to the end of the bar reads from the last word.
  const slider = bar.getByRole("slider", { name: "Place in the answer" });
  const last = await slider.getAttribute("max");
  await slider.fill(last ?? "0");
  // The voice waits for the end of the drag.
  expect(await spokenTexts(page)).toHaveLength(1);
  await slider.blur();
  await expect.poll(async () => (await spokenTexts(page)).length).toBeGreaterThan(1);
  await bar.getByRole("button", { name: "Pause" }).click();
  // The button in the actions and the button of the bar both say what a press does.
  await expect(answer.getByRole("button", { name: "Resume" })).toHaveCount(2);
  await bar.getByRole("button", { name: "Stop reading" }).click();
  await expect(bar).toHaveCount(0);
  // The focus goes back to the button of the answer, not to the page.
  await expect(answer.getByRole("button", { name: "Read aloud" })).toBeFocused();
  await expect.poll(() => page.evaluate(() => CSS.highlights.has("eva-read-aloud"))).toBe(false);
});

test("Settings sets the speed of read aloud in the vault, and a reading uses it (#1252)", async ({ page }) => {
  await useFakeVoice(page);
  await logIn(page);
  await page.goto("/#/settings/personalize/read-aloud");
  const card = page.getByRole("region", { name: "Read aloud", exact: true });
  const speed = card.getByRole("group", { name: "Speed" });
  await speed.getByRole("button", { name: "1.5×" }).click();
  try {
    await expect(speed.getByRole("button", { name: "1.5×" })).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(
      page.getByRole("region", { name: "Read aloud", exact: true }).getByRole("button", { name: "1.5×" }),
    ).toHaveAttribute("aria-pressed", "true");
    await newChat(page);
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill(`Faster answer (${test.info().project.name})`);
    await box.press("Control+Enter");
    const answer = page.locator(".message.answer").first();
    await answer.getByRole("button", { name: "Read aloud" }).click();
    await expect(answer.getByRole("combobox", { name: "Speed" })).toHaveValue("1.5");
  } finally {
    // The speed goes back to its default, even after a failure, so no other test hears a faster voice.
    await page.goto("/#/settings/personalize/read-aloud");
    const reset = page
      .getByRole("region", { name: "Read aloud", exact: true })
      .getByRole("button", { name: "1.25×", exact: true });
    await reset.click();
    await expect(reset).toHaveAttribute("aria-pressed", "true");
  }
});

test("Settings shows the browser voices of each language, and plays a sample of a voice (#1269)", async ({ page }) => {
  await useFakeVoice(page);
  await logIn(page);
  await page.goto("/#/settings/personalize/read-aloud");
  const card = page.getByRole("region", { name: "Read aloud", exact: true });
  await expect(
    card.getByRole("group", { name: "Voice" }).getByRole("button", { name: "Browser voice" }),
  ).toHaveAttribute("aria-pressed", "true");
  const english = card.getByRole("group", { name: "Voices" }).locator("details", { hasText: "English" });
  // A closed section names the voice in use.
  await expect(english.locator("summary")).toContainText("Fake English");
  await english.locator("summary").click();
  await expect(english.getByText("In use", { exact: true })).toBeVisible();
  await english.getByRole("button", { name: "Play a sample of Fake English" }).click();
  await expect.poll(async () => (await spokenTexts(page)).join(" ")).toContain("Hello, I am Eva.");
  await expect(english.getByRole("button", { name: "Stop the sample of Fake English" })).toBeVisible();
  await english.getByRole("button", { name: "Stop the sample of Fake English" }).click();
  await expect(english.getByRole("button", { name: "Play a sample of Fake English" })).toBeVisible();
});

test("Read aloud reads the answer to a sent message by itself, when Settings says always (#1252)", async ({ page }) => {
  await useFakeVoice(page);
  await logIn(page);
  await page.goto("/#/settings/personalize/read-aloud");
  const byItself = page.getByRole("region", { name: "Read aloud", exact: true }).getByRole("group", {
    name: "Read by itself",
  });
  await byItself.getByRole("button", { name: "Always" }).click();
  try {
    await expect(byItself.getByRole("button", { name: "Always" })).toHaveAttribute("aria-pressed", "true");
    await newChat(page);
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill(`Unprompted reading (${test.info().project.name})`);
    await box.press("Control+Enter");
    await expect(page.locator(".message.answer").first().getByRole("group", { name: "Read aloud" })).toBeVisible();
    await expect.poll(async () => (await spokenTexts(page)).join(" ")).toContain("Unprompted reading");
  } finally {
    // Back to the default, even after a failure, so no other test hears a typed answer by itself.
    await page.goto("/#/settings/personalize/read-aloud");
    const afterVoiceNote = page
      .getByRole("region", { name: "Read aloud", exact: true })
      .getByRole("group", { name: "Read by itself" })
      .getByRole("button", { name: "After a voice note" });
    await afterVoiceNote.click();
    await expect(afterVoiceNote).toHaveAttribute("aria-pressed", "true");
  }
});

/** 10 ms of silence: the audio of each part that the fake Eva's computer speaks. */
const silentWave = Buffer.from(
  "UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  "base64",
);

test("Read aloud installs Piper, downloads a voice, and reads with Eva's computer, or with the browser for a language with no voice (#1253)", async ({
  page,
}) => {
  await useFakeVoice(page);
  // The demo machine has no Piper, and a test downloads nothing: Eva's side is faked here.
  let installed = false;
  let downloaded = false;
  let hasVoice = true;
  const parts: string[] = [];
  const voices = (): object => ({
    supported: true,
    piper: installed,
    voices: [
      {
        id: "en_US-lessac-medium",
        language: "en",
        name: "Lessac, United States",
        gender: "woman",
        sizeBytes: 63_000_000,
        onDisk: downloaded,
        inUse: downloaded,
      },
      {
        id: "en_GB-alan-medium",
        language: "en",
        name: "Alan, United Kingdom",
        gender: "man",
        sizeBytes: 63_000_000,
        onDisk: false,
        inUse: false,
      },
    ],
    download: null,
    problem: null,
  });
  await page.route("**/api/speech-voices", (route) => route.fulfill({ json: voices() }));
  await page.route("**/api/speech-voices/en_US-lessac-medium", (route) => {
    downloaded = true;
    return route.fulfill({
      json: { ok: true, message: "Read aloud now uses Lessac, United States for this language." },
    });
  });
  await page.route("**/api/speech/install", (route) => {
    installed = true;
    return route.fulfill({
      json: { ok: true, message: "Installed Piper. Download a voice to read aloud on this computer." },
    });
  });
  await page.route("**/api/speech", (route) => {
    const body = route.request().postDataJSON() as { text: string };
    parts.push(body.text);
    return hasVoice
      ? route.fulfill({ body: silentWave, contentType: "audio/wav" })
      : route.fulfill({ status: 409, json: { error: "No voice.", code: "voice_unavailable" } });
  });
  // The engine comes from the settings answer, not from the vault: a vault change would reach the read aloud tests
  // that run at the same time.
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const settings = (await response.json()) as { config: { readAloud: object } };
    settings.config.readAloud = { ...settings.config.readAloud, engine: "local" };
    return route.fulfill({ response, json: settings });
  });
  await logIn(page);
  await page.goto("/#/settings/personalize/read-aloud");
  const card = page.getByRole("region", { name: "Read aloud", exact: true });
  await expect(
    card.getByRole("group", { name: "Voice" }).getByRole("button", { name: "Pre-computed audio" }),
  ).toHaveAttribute("aria-pressed", "true");
  // The voices of the browser give way to the voices of Eva's computer. A language with none warns, open.
  const english = card.getByRole("group", { name: "Voices" }).locator("details", { hasText: "English" });
  await expect(english.locator("summary")).toContainText("No voice");
  await expect(english.getByText("Install Piper, then download one.")).toBeVisible();
  await expect(card.getByText("Fake English")).toHaveCount(0);
  await card.getByRole("button", { name: "Install Piper" }).click();
  await expect(card.getByText("Installed Piper.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Install Piper" })).toHaveCount(0);
  await card.getByRole("button", { name: "Download and use" }).first().click();
  await expect(card.getByText("In use", { exact: true })).toBeVisible();
  await expect(english.locator("summary")).toContainText("Lessac, United States");
  // Each voice says whether it is a woman's or a man's voice (#1286).
  await expect(english.getByText("Woman, 63 MB", { exact: true })).toBeVisible();
  await expect(english.getByText("Man, 63 MB, not downloaded")).toBeVisible();
  // The sample names its voice, so any downloaded voice can play, not only the voice in use.
  await english.getByRole("button", { name: "Play a sample of Lessac, United States" }).click();
  await expect.poll(() => parts.join(" ")).toContain("Hello, I am Eva.");
  // A voice that is not on the computer says why it cannot play.
  const alan = english.getByRole("button", { name: "Play a sample of Alan, United Kingdom" });
  await expect(alan).toHaveAttribute("aria-disabled", "true");
  // Playwright waits for a button with aria-disabled to turn on, so the press is forced, as a person can press it.
  await alan.click({ force: true });
  await expect(english.getByText("The sample did not play: Download this voice first.")).toBeVisible();

  await newChat(page);
  const sent = `Locally spoken answer (${test.info().project.name})`;
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill(sent);
  await box.press("Control+Enter");
  const answer = page.locator(".message.answer").first();
  await answer.getByRole("button", { name: "Read aloud" }).click();
  await expect(answer.getByRole("group", { name: "Read aloud" })).toBeVisible();
  await expect.poll(() => parts.join(" ")).toContain("Locally spoken answer");
  // The audio of each part plays to its end, so the reading finishes with no voice of the browser.
  await expect(answer.getByRole("button", { name: "Read again" }).first()).toBeVisible();
  expect(await spokenTexts(page)).toEqual([]);

  // A language with no voice on Eva's computer reads with the voice of this device.
  hasVoice = false;
  // A new page keeps no audio of an earlier reading.
  await page.reload();
  await answer.getByRole("button", { name: "Read aloud" }).click();
  await expect.poll(async () => (await spokenTexts(page)).join(" ")).toContain("Locally spoken answer");
});

test("Read aloud deletes with one tap the voices of the languages that are off (#1351)", async ({ page }) => {
  const onDisk = new Set(["en_US-lessac-medium", "de_DE-thorsten-medium", "fr_FR-siwis-medium"]);
  const deleted: string[] = [];
  let languages: string[] = [];
  const voice = (id: string, language: string, name: string): object => ({
    id,
    language,
    name,
    gender: "woman",
    sizeBytes: 63_000_000,
    onDisk: onDisk.has(id),
    inUse: onDisk.has(id),
  });
  await page.route("**/api/speech-voices", (route) =>
    route.fulfill({
      json: {
        supported: true,
        piper: true,
        voices: [
          voice("en_US-lessac-medium", "en", "Lessac, United States"),
          voice("de_DE-thorsten-medium", "de", "Thorsten, Germany"),
          voice("fr_FR-siwis-medium", "fr", "Siwis, France"),
        ],
        download: null,
        problem: null,
      },
    }),
  );
  await page.route("**/api/speech-voices/*", (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
    deleted.push(id);
    onDisk.delete(id);
    return route.fulfill({ json: { ok: true, message: `Deleted the voice ${id}.` } });
  });
  // The settings answer chooses the engine and the languages, so the vault of the other tests stays the same.
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const settings = (await response.json()) as { config: { readAloud: object } };
    settings.config.readAloud = { ...settings.config.readAloud, engine: "local", languages };
    return route.fulfill({ response, json: settings });
  });
  await logIn(page);
  await page.goto("/#/settings/personalize/read-aloud");
  const card = page.getByRole("region", { name: "Read aloud", exact: true });
  const unused = card.getByRole("group", { name: "Voices of languages that are off" });
  // With no language chosen, the languages come from this browser, so another device may read the others.
  await expect(card.getByRole("group", { name: "Voices" })).toBeVisible();
  await expect(unused).toHaveCount(0);
  languages = ["en"];
  await page.reload();
  await expect(unused).toContainText("2 voices of languages that are off take 126 MB.");
  await unused.getByRole("button", { name: "Delete 2 voices" }).click();
  await expect(card.getByText("Deleted 2 voices and freed 126 MB.")).toBeVisible();
  await expect(unused).toHaveCount(0);
  expect(deleted.sort()).toEqual(["de_DE-thorsten-medium", "fr_FR-siwis-medium"]);
});

/** A microphone that opens after a moment, as a real one does, and keeps its tracks for the test. */
async function slowMicrophone(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const holder = window as unknown as { tracks: MediaStreamTrack[] };
    holder.tracks = [];
    navigator.mediaDevices.getUserMedia = async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      const context = new AudioContext();
      const tone = context.createOscillator();
      const output = context.createMediaStreamDestination();
      tone.connect(output);
      tone.start();
      holder.tracks.push(...output.stream.getTracks());
      return output.stream;
    };
  });
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...status, voiceNotes: true } });
  });
}

test("a double tap on the microphone starts one recording, and Cancel turns the microphone off", async ({ page }) => {
  await slowMicrophone(page);
  await logIn(page);
  await newChat(page);
  await page.getByRole("button", { name: "Record a voice note" }).first().dblclick();
  await expect(page.getByRole("status").filter({ hasText: /Recording \d:\d\d/ })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).first().click();
  const tracks = (): Promise<string[]> =>
    page.evaluate(() => (window as unknown as { tracks: MediaStreamTrack[] }).tracks.map((track) => track.readyState));
  await expect.poll(tracks).toEqual(["ended"]);
});

test("the words of a late voice note join the text that the person typed meanwhile", async ({ page }) => {
  await slowMicrophone(page);
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/api\/transcribe\?note=/, async (route) => {
    await held;
    await route.fulfill({ json: { text: "Heard words" } });
  });
  await logIn(page);
  await newChat(page);
  const other = page.url();
  await newChat(page);
  const chat = page.url();
  await page.getByRole("button", { name: "Record a voice note" }).first().click();
  await page.getByRole("button", { name: "Stop the recording" }).click();
  await expect(page.getByRole("progressbar", { name: "Eva turns the voice note into text" })).toBeVisible();
  // The switch closes the box of the chat, and the way back opens a new one.
  await page.goto(other);
  const box = page.getByRole("textbox", { name: "Message" }).first();
  await expect(box).toBeVisible();
  await page.goto(chat);
  await box.fill("Typed words");
  release();
  await expect(box).toHaveValue(/^Typed words\s+Heard words$/);
});

test("a microphone that goes away before the recording starts says so, and the next tap records", async ({ page }) => {
  await slowMicrophone(page);
  await page.addInitScript(() => {
    const real = Object.getOwnPropertyDescriptor(MediaRecorder.prototype, "start");
    MediaRecorder.prototype.start = () => {
      if (real !== undefined) Object.defineProperty(MediaRecorder.prototype, "start", real);
      throw new DOMException("The stream is inactive.", "NotSupportedError");
    };
  });
  await logIn(page);
  await newChat(page);
  const record = page.getByRole("button", { name: "Record a voice note" }).first();
  await record.click();
  await expect(page.getByText("The microphone stopped before the recording began.").first()).toBeVisible();
  // On a phone, the message covers the button.
  await page.getByRole("button", { name: "Close the message" }).click();
  await record.click();
  await expect(page.getByRole("status").filter({ hasText: /Recording \d:\d\d/ })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).first().click();
});
