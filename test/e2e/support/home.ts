import { type Page } from "@playwright/test";

// The home page of the web app.

/** A day with no special day, so the greeting and the faces are the usual ones. */
export const ordinaryDay = new Date("2026-07-15T12:00:00");

/**
 * Plays a person with no widget on. The demo has widgets on, so its home page is the day panel,
 * which shows no suggestions (#972).
 */
export async function showNoWidgets(page: Page): Promise<void> {
  await page.route("**/api/widgets/frames", async (route) => {
    await route.fulfill({ json: [] });
  });
}
