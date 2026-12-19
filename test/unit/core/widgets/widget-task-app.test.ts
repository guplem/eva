import { describe, expect, test } from "bun:test";
import { taskAppAnswer } from "../../../../src/core/widgets/widget-task-app.ts";

describe("taskAppAnswer", () => {
  const text = (body: unknown): string => (typeof body === "string" ? body : "");

  test("answers 404 without the input in the grant", () => {
    expect(taskAppAnswer("eva/task-app.json", false)).toEqual({ status: 404 });
  });

  test("answers null with the input: Things inside Eva replaced the task app (#1420)", () => {
    const answer = taskAppAnswer("eva/task-app.json", true);
    expect(answer?.status).toBe(200);
    expect(answer?.contentType).toContain("application/json");
    expect(text(answer?.body)).toBe("null");
  });

  test("leaves every other path to the other answers", () => {
    expect(taskAppAnswer("eva/cases.json", true)).toBeNull();
    expect(taskAppAnswer("eva/task-app.json/x", true)).toBeNull();
  });
});
