import { expect, test } from "bun:test";
import {
  hiddenSetupQuestions,
  setupEnvironmentNames,
  splitList,
} from "../../../../src/frontends/cli/setup-questions.ts";

test("each question has its own variable, and the terminal hides only the passwords", () => {
  const names = Object.values(setupEnvironmentNames);
  expect(new Set(names).size).toBe(names.length);
  expect([...hiddenSetupQuestions]).toEqual(["vaultPassword", "vaultPasswordAgain"]);
});

test("splitList drops the spaces and the empty items", () => {
  expect(splitList(" work, family,, music ,")).toEqual(["work", "family", "music"]);
  expect(splitList("")).toEqual([]);
});
