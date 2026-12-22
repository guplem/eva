import { expect, test } from "bun:test";
import { covers, isStackNeutral } from "../../../../src/core/projects/allow-rules.ts";

test("a tool or a common program fits any project, and a tool of one stack does not", () => {
  for (const rule of ["Read", "WebFetch(domain:example.com)", "Bash(git log*)", "Bash(gh:*)", "Bash(ls)"])
    expect(isStackNeutral(rule)).toBe(true);
  for (const rule of ["Bash(bun run *)", "Bash(gitk)"]) expect(isStackNeutral(rule)).toBe(false);
});

test("a rule covers the same rule, a longer command, and each use of a bare tool", () => {
  expect(covers("Bash(git log*)", "Bash(git log*)")).toBe(true);
  expect(covers("Bash", "Bash(git log*)")).toBe(true);
  expect(covers("Bash(git:*)", "Bash(git log *)")).toBe(true);
  expect(covers("Read", "Bash(git log*)")).toBe(false);
  expect(covers("Bash(git log*)", "Bash(git *)")).toBe(false);
  expect(covers("Bash(git)", "Bash(git log)")).toBe(false);
  expect(covers("WebFetch(domain:example.com)", "Bash(git log)")).toBe(false);
});
