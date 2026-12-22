import type { Logger } from "./logger.ts";

/** Runs a task that nobody awaits. */
export type InBackground = (what: string, task: () => Promise<unknown>) => void;

/**
 * Makes the runner of a background task: it logs the failure of the task instead of losing it (lesson 50). It calls
 * `task().catch(...)` and is no `async` function, so a task that throws at once still reaches the caller.
 */
export function backgroundRunner(logger: Logger | undefined): InBackground {
  return (what, task) => {
    task().catch((error: unknown) => {
      logger?.log("error", `${what} failed.`, {
        reason: error instanceof Error ? (error.stack ?? error.message) : String(error),
      });
    });
  };
}
