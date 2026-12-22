import { expect, test } from "@playwright/test";
import { chooseFileAction, chooseFileView, fileViews } from "./support/files.ts";
import { logIn } from "./support/login.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Files: a CSV file shows as a table that sorts and filters, and its plain text stays one choice away (#1210)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/expenses.csv");
  const file = page.getByRole("region", { name: "File text" });
  const table = file.getByRole("table");
  const column = (index: number): Promise<string[]> => table.locator(`tbody tr td:nth-child(${index})`).allInnerTexts();
  await expect(table.getByRole("columnheader")).toHaveCount(5);
  await expect(file.getByRole("status")).toHaveText("4 rows");
  // A short cell stays on one line, and only a long cell wraps.
  const heightOf = (name: string): Promise<number> =>
    table.getByRole("cell", { name }).evaluate((cell) => cell.getBoundingClientRect().height);
  expect(await heightOf("A return ticket for the weekend trip")).toBeGreaterThan(await heightOf("2025-07-10"));
  await expect(table.getByRole("cell", { name: "2025-07-10" })).toHaveCSS("white-space", "pre");
  // A quoted cell keeps its comma.
  await expect(table.getByRole("cell", { name: "Corner bakery, north" })).toBeVisible();

  // The amounts sort by value, and the header says the direction.
  const amount = table.getByRole("columnheader", { name: "amount" });
  await amount.getByRole("button", { name: "amount" }).click();
  await expect(amount).toHaveAttribute("aria-sort", "ascending");
  expect(await column(3)).toEqual(["-33.50", "-9", "-6.50", "474.00"]);
  await amount.getByRole("button", { name: "amount" }).click();
  await expect(amount).toHaveAttribute("aria-sort", "descending");
  expect(await column(3)).toEqual(["474.00", "-6.50", "-9", "-33.50"]);
  await amount.getByRole("button", { name: "amount" }).click();
  await expect(amount).toHaveAttribute("aria-sort", "none");
  expect(await column(3)).toEqual(["-6.50", "474.00", "-33.50", "-9"]);

  // A filter keeps the rows that match, in any letter case.
  await table.getByRole("searchbox", { name: "Filter category" }).fill("FOOD");
  await expect(file.getByRole("status")).toHaveText("2 of 4 rows");
  expect(await column(2)).toEqual(["Corner bakery, north", "Market"]);
  await table.getByRole("searchbox", { name: "Filter shop" }).fill("train");
  await expect(file.getByText("No row matches the filters.")).toBeVisible();
  await file.getByRole("button", { name: "Clear the filters" }).click();
  await expect(file.getByRole("status")).toHaveText("4 rows");

  // The page never scrolls sideways: a wide table scrolls inside its own box.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (test.info().project.name === "phone") {
    const box = file.locator(".files-table-scroll");
    expect(await box.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  }

  await chooseFileView(page, "Raw");
  await expect(table).toHaveCount(0);
  await expect(file.locator("pre")).toContainText('2025-07-01,"Corner bakery, north",-6.50,food');
  await chooseFileView(page, "Formatted");
  await expect(table).toBeVisible();

  // Edit opens the text of the file, not the table. A sort never changes it: the rows keep the order of the file.
  await amount.getByRole("button", { name: "amount" }).click();
  await expect(amount).toHaveAttribute("aria-sort", "ascending");
  await file.getByRole("button", { name: "Edit" }).click();
  await expect(file.getByRole("textbox")).toHaveValue(
    /^date,shop,amount,category,note\n2025-07-01,.*\n2025-07-03,.*\n2025-07-06,.*\n2025-07-10,.*\n$/,
  );
});

test("Files: an HTML file shows as a page with no network, and its code stays one choice away (#1381)", async ({
  page,
}) => {
  await logIn(page);
  const name = `${test.info().project.name}-report`;
  await page.goto(`/#/files/Notes/Formats/${name}.html`);
  const file = page.getByRole("region", { name: "File text" });
  const frame = page.frameLocator(`iframe[aria-label="Page: ${name}"]`);
  await expect(frame.getByRole("heading", { name: "Year report" })).toBeVisible();
  await expect(frame.getByText("The script ran.")).toBeVisible();
  // The frame has no origin and no network, so the script reads nothing of Eva.
  await expect(frame.getByText("The page reached nothing.")).toBeVisible();
  await expect(file.locator("iframe")).toHaveAttribute("sandbox", "allow-scripts");

  await chooseFileView(page, "Raw");
  await expect(file.locator("iframe")).toHaveCount(0);
  await expect(file.locator("pre")).toContainText("<h1>Year report</h1>");
  await expect(file.locator("pre .code-tag").filter({ hasText: "<h1" })).toHaveCount(1);
  await chooseFileView(page, "Formatted");
  await expect(frame.getByRole("heading", { name: "Year report" })).toBeVisible();

  // A save shows the new text in the page.
  await file.getByRole("button", { name: "Edit" }).click();
  const editor = file.getByRole("textbox");
  await editor.fill((await editor.inputValue()).replace("<h1>Year report</h1>", "<h1>Month report</h1>"));
  await file.getByRole("button", { name: "Save" }).click();
  await expect(frame.getByRole("heading", { name: "Month report" })).toBeVisible();

  await file.getByRole("button", { name: `Open ${name} in full screen` }).click();
  await expect(page.frameLocator(".widget-full iframe").getByRole("heading", { name: "Month report" })).toBeVisible();
});

test("Files: an HTML file that Eva does not show as a page shows its code under a note (#1381)", async ({ page }) => {
  await logIn(page);
  await page.route("**/api/pages/frame", (route) =>
    route.fulfill({ json: { state: "too-large", reason: "The file is too large." } }),
  );
  await page.goto(`/#/files/Notes/Formats/${test.info().project.name}-report.html`);
  const file = page.getByRole("region", { name: "File text" });
  await expect(
    file.getByText("This page is larger than 2 MB, so Eva does not show it. Its code shows below."),
  ).toBeVisible();
  await expect(file.locator("iframe")).toHaveCount(0);
  await expect(file.locator("pre .code-tag").filter({ hasText: "<html" })).toHaveCount(1);
});

test("Files: an XML file and a file of JSON lines show as trees that fold, and a broken one shows as code (#1381)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/Formats/trips.xml");
  const file = page.getByRole("region", { name: "File text" });
  const tree = file.locator(".files-tree");
  await expect(tree.getByText("<name>North coast</name>")).toBeVisible();
  const trip = tree.getByRole("button", { name: '<trip id="1">' });
  await expect(trip).toHaveAttribute("aria-expanded", "true");
  await trip.click();
  // A folded node says how many items it holds, and hides them.
  await expect(trip).toHaveAttribute("aria-expanded", "false");
  await expect(trip).toHaveText('<trip id="1">2 items</trip>');
  await expect(tree.getByText("<name>North coast</name>")).toHaveCount(0);
  await trip.click();
  await expect(tree.getByText("<name>North coast</name>")).toBeVisible();
  await chooseFileView(page, "Raw");
  await expect(file.locator("pre")).toContainText('<?xml version="1.0"?>');
  await expect(file.locator("pre .code-tag").filter({ hasText: "<trips" })).toHaveCount(1);

  await page.goto("/#/files/Notes/Formats/steps.jsonl");
  await expect(tree.getByRole("button", { name: "{" })).toHaveCount(2);
  await expect(tree.getByText('"day": "Tuesday"')).toBeVisible();

  await page.goto("/#/files/Notes/Formats/broken.xml");
  await expect(file.locator("pre")).toHaveText("<trips><trip></trips>\n");
  await expect(file.locator(".code-tag").first()).toHaveText("<trips");
  await expect(tree).toHaveCount(0);
  // The only view is the code, so the bar offers no other one.
  await expect(fileViews(page)).toHaveCount(0);
});

test("Files: a large tree opens its first levels, and a long list shows 200 items and a button for more (#1381)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/Formats/readings.json");
  const tree = page.getByRole("region", { name: "File text" }).locator(".files-tree");
  await expect(tree.getByText('"unit": "steps"')).toBeVisible();
  // The days show, and each day stays folded.
  const days = tree.getByRole("button", { name: /^\{\d+ items\}$/ });
  await expect(days).toHaveCount(200);
  await expect(tree.getByText('"day": 1', { exact: true })).toHaveCount(0);
  await days.first().click();
  await expect(tree.getByText('"day": 1', { exact: true })).toBeVisible();
  await tree.getByRole("button", { name: "Show 50 more items" }).click();
  await expect(tree.getByRole("button", { name: /^\{\d+ items\}$/ })).toHaveCount(249);
});

test("Files: a long CSV table shows 200 rows and a button for more, and a broken one shows as plain text (#1210)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/readings.csv");
  const file = page.getByRole("region", { name: "File text" });
  const rows = file.getByRole("table").locator("tbody tr");
  // The semicolon is the separator, and the comma is the decimal mark.
  await expect(file.getByRole("table").getByRole("columnheader")).toHaveCount(2);
  await expect(rows).toHaveCount(200);
  await file.getByRole("button", { name: "Show 50 more rows" }).click();
  await expect(rows).toHaveCount(250);
  await expect(file.getByRole("button", { name: /more rows/ })).toHaveCount(0);
  const reading = file.getByRole("table").getByRole("columnheader", { name: "reading" });
  await reading.getByRole("button", { name: "reading" }).click();
  await expect(rows.first().locator("td").nth(1)).toHaveText("0,5");

  await page.goto("/#/files/Notes/broken.csv");
  await expect(file.locator("pre")).toContainText('Milk,"no end');
  await expect(file.getByRole("table")).toHaveCount(0);
  await file.getByRole("button", { name: "More actions" }).click();
  const menu = page.getByRole("menu", { name: "File actions" });
  await expect(
    menu
      .getByRole("menuitem", { name: "Wrap long lines" })
      .or(menu.getByRole("menuitem", { name: "Do not wrap long lines" })),
  ).toBeVisible();
  await expect(fileViews(page)).toHaveCount(0);
});

test("Files: long lines wrap, and the More actions menu turns the wrap off and on (issue 484)", async ({ page }) => {
  const text = `${"word ".repeat(400)}\nshort line\n`;
  await page.route("**/api/files?path=Notes%2Flong.txt", (route) =>
    route.fulfill({
      json: { kind: "file", path: "Notes/long.txt", size: text.length, text, version: "v1", editable: true },
    }),
  );
  await logIn(page);
  await page.goto("/#/files/Notes/long.txt");
  const shown = page.getByRole("region", { name: "File text" }).locator("pre");
  const overflows = (): Promise<boolean> => shown.evaluate((element) => element.scrollWidth > element.clientWidth);
  await expect(shown).toContainText("short line");
  expect(await overflows()).toBe(false);
  await chooseFileAction(page, "Do not wrap long lines");
  await expect.poll(overflows).toBe(true);
  // The choice stays for the next file, as the large view does.
  await page.goto("/#/files/Notes/settings.json");
  await page.goto("/#/files/Notes/long.txt");
  await expect(shown).toContainText("short line");
  expect(await overflows()).toBe(true);
  await chooseFileAction(page, "Wrap long lines");
  await expect.poll(overflows).toBe(false);
});

test("Files: the Copy button of a code block sits in its top right corner, clear of the code (#587)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const line = "echo word ".repeat(80).trim();
  const text = `# Setup\n\n\`\`\`sh\n${line}\n\`\`\`\n\n\`\`\`sh\nls\n\`\`\`\n`;
  await page.route("**/api/files?path=Notes%2Fsetup.md", (route) =>
    route.fulfill({
      json: { kind: "file", path: "Notes/setup.md", size: text.length, text, version: "v1", editable: true },
    }),
  );
  await logIn(page);
  await page.goto("/#/files/Notes/setup.md");
  const file = page.getByRole("region", { name: "File text" });
  const box = file.locator(".code-box").first();
  const block = box.locator("pre");
  const copy = box.getByRole("button", { name: "Copy the code" });
  await expect(copy).toBeVisible();
  // The button takes no line of its own: it sits in the corner, over the top of the code.
  const corner = await box.boundingBox();
  const button = await copy.boundingBox();
  const code = await block.boundingBox();
  expect(corner !== null && button !== null && code !== null).toBe(true);
  if (corner === null || button === null || code === null) return;
  expect(corner.x + corner.width - (button.x + button.width)).toBeLessThanOrEqual(8);
  expect(button.y - corner.y).toBeLessThanOrEqual(8);
  expect(button.y).toBeGreaterThan(code.y);
  expect(button.y + button.height).toBeLessThanOrEqual(corner.y + corner.height);
  // A wrapped line ends before the button, so no letter runs under it.
  // A space at the end of a wrapped line hangs past the edge, so only the letters count.
  const textRight = await block.locator("code").evaluate((element) => {
    const node = element.firstChild;
    const text = node?.textContent ?? "";
    const range = document.createRange();
    let right = 0;
    for (let index = 0; index < text.length; index += 1) {
      if (node === null || /\s/.test(text.charAt(index))) continue;
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      right = Math.max(right, range.getBoundingClientRect().right);
    }
    return right;
  });
  expect(textRight).toBeLessThanOrEqual(button.x);
  // A block of one line is as tall as its button, so the button does not stick out under it.
  const short = file.locator(".code-box").last();
  const shortBox = await short.boundingBox();
  const shortButton = await short.getByRole("button", { name: "Copy the code" }).boundingBox();
  expect((shortButton?.y ?? 0) + (shortButton?.height ?? 0)).toBeLessThanOrEqual(
    (shortBox?.y ?? 0) + (shortBox?.height ?? 0),
  );
  // A code block in a formatted note wraps too (issue 484).
  expect(await block.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(false);
  // A long line scrolls under a still button.
  await chooseFileAction(page, "Do not wrap long lines");
  const before = await copy.boundingBox();
  await block.evaluate((element) => element.scrollTo({ left: element.scrollWidth }));
  expect(await block.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  expect((await copy.boundingBox())?.x).toBe(before?.x);
  await copy.click();
  await expect(box.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(line);
});

test("Files: an image and a sound show on the page, and another file that is not text shows why not (issue 737)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Media/landscape.png");
  const preview = page.getByRole("region", { name: "File preview" });
  const picture = preview.getByRole("img", { name: "landscape.png" });
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(160);
  await expect(preview.getByText("857 B")).toBeVisible();
  // The page holds the bytes already, so Download does not read them again.
  let reads = 0;
  page.on("request", (request) => {
    if (request.url().includes("/api/files/download")) reads += 1;
  });
  await preview.getByRole("button", { name: "More actions" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: "Download" }).click();
  expect((await download).suggestedFilename()).toBe("landscape.png");
  expect(reads).toBe(0);

  await page.goto("/#/files/Media/silence.wav");
  const sound = page.getByRole("region", { name: "File preview" }).locator("audio");
  await expect(sound).toBeVisible();
  await expect.poll(() => sound.evaluate((audio: HTMLAudioElement) => audio.duration)).toBeCloseTo(0.1, 2);

  await page.goto("/#/files/Media/data.bin");
  await expect(page.getByText("This file is not plain text, so Eva cannot show it.")).toBeVisible();
  await expect(page.getByRole("region", { name: "File preview" })).toHaveCount(0);

  // The browser holds the whole file, so a very large one keeps the message.
  await page.route("**/api/files?path=Media%2Flandscape.png", (route) =>
    route.fulfill({
      json: {
        kind: "unreadable",
        path: "Media/landscape.png",
        size: 60 * 1024 * 1024,
        reason: "This file is larger than 1 MB, so Eva does not show it.",
        downloadable: true,
      },
    }),
  );
  await page.goto("/#/files/Media/landscape.png");
  await expect(page.getByText("This file is larger than 1 MB, so Eva does not show it.")).toBeVisible();
  await expect(page.getByRole("region", { name: "File preview" })).toHaveCount(0);
});

test("Files: a PDF shows in the browser's viewer, or offers Open in a browser without one (#1064)", async ({
  page,
}) => {
  await logIn(page);
  // The test browser has no PDF viewer, so the page offers Open.
  await page.goto("/#/files/Media/report.pdf");
  const preview = page.getByRole("region", { name: "File preview" });
  await expect(preview.getByRole("status")).toHaveText(
    "This browser cannot show a PDF inside the page. Tap Open to read it.",
  );
  // A PDF in a new tab downloads in the test browser, so the test reads the address that the page opens.
  await page.evaluate(() => {
    const opened: string[] = [];
    (window as unknown as { opened: string[] }).opened = opened;
    window.open = (address?: string | URL) => {
      opened.push(String(address));
      return null;
    };
  });
  await preview.getByRole("button", { name: "Open" }).click();
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual([
    expect.stringMatching(/^blob:/),
  ]);
  await preview.getByRole("button", { name: "More actions" }).click();
  await expect(
    page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: "Download" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // A browser with a viewer shows the PDF inside the page.
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "pdfViewerEnabled", { get: () => true });
  });
  await page.reload();
  const pdf = page.getByRole("region", { name: "File preview" }).locator("object");
  await expect(pdf).toHaveAttribute("type", "application/pdf");
  await expect(pdf).toHaveAttribute("data", /^blob:/);
  // The test browser has no PDF viewer to open a frame, so a frame of its own checks the policy.
  const framed = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener("securitypolicyviolation", () => resolve("blocked"), { once: true });
        const frame = document.createElement("iframe");
        frame.src = URL.createObjectURL(new Blob(["<p>PDF</p>"], { type: "text/html" }));
        frame.onload = () => resolve("loaded");
        document.body.append(frame);
      }),
  );
  expect(framed).toBe("loaded");

  // A larger PDF keeps its message and its Download button only.
  await page.route("**/api/files?path=Media%2Freport.pdf", (route) =>
    route.fulfill({
      json: {
        kind: "unreadable",
        path: "Media/report.pdf",
        size: 60 * 1024 * 1024,
        reason: "This file is larger than 1 MB, so Eva does not show it.",
        downloadable: true,
      },
    }),
  );
  await page.reload();
  await expect(page.getByText("This file is larger than 1 MB, so Eva does not show it.")).toBeVisible();
  await expect(page.getByRole("region", { name: "File preview" })).toHaveCount(0);
});

test("Files: an SVG shows as an image, and its text shows and edits as before (#1064)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files/Media/logo.svg");
  const file = page.getByRole("region", { name: "File text" });
  const image = file.getByRole("img", { name: "logo.svg" });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(40);
  await chooseFileView(page, "Raw");
  await expect(file.locator("pre")).toContainText('<rect width="40"');
  await expect(file.locator("pre .code-tag").filter({ hasText: "<rect" })).toHaveCount(1);
  await chooseFileView(page, "Formatted");
  await expect(image).toBeVisible();
  await file.getByRole("button", { name: "Edit" }).click();
  await expect(file.getByRole("textbox", { name: "Text of Media/logo.svg" })).toContainText("<svg");
  // The editor colours the source too (#1393).
  await expect(file.locator(".raw-editor-layer .code-tag").filter({ hasText: "<rect" })).toHaveCount(1);
  await file.getByRole("button", { name: "Cancel" }).click();
});

test("Files: JSON shows as a tree (#1381), Copy contents puts a text file or an image on the clipboard, and a sound has no such item (issue 738)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  await page.goto("/#/files/Notes/settings.json");
  const file = page.getByRole("region", { name: "File text" });
  const tree = file.locator(".files-tree");
  await expect(tree.getByRole("listitem").filter({ hasText: '"theme"' }).last()).toHaveText('"theme": "dark"');
  await expect(tree.locator(".code-key").first()).toHaveText('"theme"');
  // The copy and the plain text hold the file as on disk.
  await chooseFileAction(page, "Copy contents");
  await expect(file.getByRole("status").filter({ hasText: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('{"theme":"dark","size":2}');
  await chooseFileView(page, "Raw");
  await expect(file.locator("pre")).toHaveText('{"theme":"dark","size":2}');
  await expect(file.locator("pre .code-key")).toHaveText(['"theme"', '"size"']);
  // The text box of the editor copies and wraps by itself (issue 484).
  await file.getByRole("button", { name: "Edit" }).click();
  await file.getByRole("button", { name: "More actions" }).click();
  const menu = page.getByRole("menu", { name: "File actions" });
  await expect(menu.getByRole("menuitem", { name: "Download" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Copy contents" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: /wrap/ })).toHaveCount(0);
  // The editor shows only the source, so the bar offers no other view.
  await expect(fileViews(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await file.getByRole("button", { name: "Cancel" }).click();

  await page.goto("/#/files/Media/landscape.png");
  const preview = page.getByRole("region", { name: "File preview" });
  await expect(preview.getByRole("img", { name: "landscape.png" })).toBeVisible();
  await preview.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: "Copy contents" }).click();
  await expect(preview.getByRole("status").filter({ hasText: "Copied" })).toBeVisible();
  const types = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => item.types));
  expect(types).toContain("image/png");

  await page.goto("/#/files/Media/silence.wav");
  const sound = page.getByRole("region", { name: "File preview" });
  await expect(sound.locator("audio")).toBeVisible();
  await sound.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Download" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Copy contents" })).toHaveCount(0);
});
