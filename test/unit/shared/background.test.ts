import { describe, expect, test } from "bun:test";
import { backgroundRunner } from "../../../src/shared/background.ts";
import type { LogLevel } from "../../../src/shared/logger.ts";

interface Line {
  readonly level: LogLevel;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

function loggerThatKeeps(): {
  readonly lines: Line[];
  readonly log: (level: LogLevel, message: string, details?: Readonly<Record<string, unknown>>) => void;
} {
  const lines: Line[] = [];
  return {
    lines,
    log: (level, message, details) => {
      lines.push({ level, message, ...(details === undefined ? {} : { details }) });
    },
  };
}

describe("backgroundRunner", () => {
  test("logs the stack of a task that fails, and names the task", async () => {
    const logger = loggerThatKeeps();
    const inBackground = backgroundRunner(logger);
    inBackground("The test task", () => Promise.reject(new Error("broken")));
    await Bun.sleep(0);
    expect(logger.lines).toHaveLength(1);
    expect(logger.lines[0]?.level).toBe("error");
    expect(logger.lines[0]?.message).toBe("The test task failed.");
    expect(String(logger.lines[0]?.details?.["reason"])).toContain("broken");
  });

  test("logs nothing for a task that works, and loses a failure quietly with no logger", async () => {
    const logger = loggerThatKeeps();
    let ran = 0;
    backgroundRunner(logger)("The test task", () => Promise.resolve(++ran));
    backgroundRunner(undefined)("The test task", () => Promise.reject(new Error("lost with no logger")));
    await Bun.sleep(0);
    expect(ran).toBe(1);
    expect(logger.lines).toEqual([]);
  });

  test("lets a task that throws at once reach the caller", () => {
    const inBackground = backgroundRunner(undefined);
    expect(() =>
      inBackground("The test task", () => {
        throw new Error("sync throw");
      }),
    ).toThrow("sync throw");
  });
});
