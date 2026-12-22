import { expect, type Locator, type Page } from "@playwright/test";

// Measuring size, position and colour in the page.

/**
 * Right-clicks an element after it scrolls into view. A scroll event comes a frame later, and a scroll
 * closes an open context menu, so the click waits for that frame.
 */
export async function rightClickInView(locator: Locator): Promise<void> {
  await locator.scrollIntoViewIfNeeded();
  await locator.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  await locator.click({ button: "right" });
}

/** The bottom edge of a dialog after it slides or grows in, so a test measures where it rests. */
export async function restingBottom(dialog: Locator): Promise<number> {
  await dialog.evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished)).then(() => undefined),
  );
  const box = await dialog.boundingBox();
  return (box?.y ?? 0) + (box?.height ?? 0);
}

/**
 * The height that a finger can tap on each element: its box, and the `::after` of an invisible tap
 * margin, which can reach past the box. A pseudo-element has no box of its own, so its computed style gives it.
 */
export async function tapHeights(locator: Locator): Promise<number[]> {
  return locator.evaluateAll((elements) =>
    elements.map((element) => {
      const box = element.getBoundingClientRect();
      const margin = getComputedStyle(element, "::after");
      const holdsMargin =
        margin.content !== "none" &&
        margin.position === "absolute" &&
        margin.pointerEvents !== "none" &&
        getComputedStyle(element).position !== "static";
      if (!holdsMargin) return box.height;
      // An absolute `::after` starts at the padding box, inside the border.
      const top = element.clientTop + parseFloat(margin.top);
      const bottom = top + parseFloat(margin.height);
      return Math.max(box.height, bottom) - Math.min(0, top);
    }),
  );
}

/**
 * Checks that each pill is smaller than 36 px, and that a tap 1 px inside the top or the bottom
 * edge of its 36 px target reaches it. The taps are at the left, the middle and the right of the
 * pill, because another pill's margin can cover only the columns that the two share.
 */
export async function expectSmallPills(pills: Locator): Promise<void> {
  const found = await pills.evaluateAll((elements) =>
    elements.map((element) => {
      element.scrollIntoView({ block: "center" });
      const box = element.getBoundingClientRect();
      const middle = box.top + box.height / 2;
      // The margin starts inside the 1 px border, at the sides too.
      const hits = [box.left + 2, box.left + box.width / 2, box.right - 2].flatMap((x) =>
        [middle - 17, middle + 17].map((y) => document.elementFromPoint(x, y)?.closest("button")),
      );
      return { name: element.textContent, height: box.height, hit: hits.every((hit) => hit === element) };
    }),
  );
  expect(found.length).toBeGreaterThan(0);
  for (const pill of found) expect(pill.hit, pill.name).toBe(true);
  expect(Math.max(...found.map((pill) => pill.height))).toBeLessThan(36);
}

/**
 * A single choice is one track with a pill under the chosen option (#1314). The pill slides, so the check waits
 * until it covers the option.
 */
export async function expectPillOn(group: Locator, name: string): Promise<void> {
  await expect(group).toHaveClass(/\bsegmented\b/);
  const option = group.getByRole("button", { name, exact: true });
  await expect(option).toHaveAttribute("aria-pressed", "true");
  await expect(group.locator("button[aria-pressed='true']")).toHaveCount(1);
  const pill = group.locator(".segmented-pill");
  await expect
    .poll(async () => {
      const [a, b] = await Promise.all([pill.boundingBox(), option.boundingBox()]);
      if (a === null || b === null) return Number.POSITIVE_INFINITY;
      return Math.max(
        Math.abs(a.x - b.x),
        Math.abs(a.y - b.y),
        Math.abs(a.width - b.width),
        Math.abs(a.height - b.height),
      );
    })
    .toBeLessThan(1);
}

/** The browser resolves a token to the same form as a computed style, so the two compare as text. */
export async function tokenColour(page: Page, name: string): Promise<string> {
  return page.evaluate((each) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${each})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, name);
}

export async function style(
  locator: Locator,
  property: "backgroundColor" | "backgroundImage" | "borderTopColor" | "borderTopWidth" | "borderLeftWidth",
): Promise<string> {
  return locator.evaluate((element, each) => getComputedStyle(element)[each], property);
}

/** True when the middle of `target` shows `target` itself, or a part of it, and no other layer over it. */
export async function isOnTop(target: Locator): Promise<boolean> {
  return target.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return hit !== null && element.contains(hit);
  });
}
