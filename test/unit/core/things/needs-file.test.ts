import { expect, test } from "bun:test";
import { parseNeeds, withNeed, withoutNeed } from "../../../../src/core/things/needs-file.ts";

test("a Needs file with Windows line ends keeps them", () => {
  const text = withNeed("# Needs\r\n\r\n- **At home**\r\n", { name: "Rain", sentence: "It rains." });
  expect(text).toBe("# Needs\r\n\r\n- **At home**\r\n- **Rain**: It rains.\r\n");
  expect(parseNeeds(text).map(({ name }) => name)).toEqual(["At home", "Rain"]);
  expect(withoutNeed(text, "at home")).toBe("# Needs\r\n\r\n- **Rain**: It rains.\r\n");
});

test("a new Needs file starts with a heading", () => {
  expect(withNeed(null, { name: "Online", sentence: "" })).toContain("# Needs\n");
  expect(withNeed("", { name: "Online", sentence: "" })).toBe("- **Online**\n");
});
