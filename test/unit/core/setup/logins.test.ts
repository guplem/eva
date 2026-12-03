import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeCodeLoggedIn } from "../../../../src/core/setup/logins.ts";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-logins-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const provider = {
  baseUrl: "https://api.example.com/anthropic",
  models: { opus: "example-large", sonnet: "example-medium", haiku: "example-small" },
};

describe("the login of Claude Code", () => {
  test("a token, a login in the config folder, or a provider with its key counts (#1215)", () => {
    expect(claudeCodeLoggedIn({}, null, folder)).toBe(false);
    expect(claudeCodeLoggedIn({ claudeOauthToken: "sk-ant-oat-example" }, null, folder)).toBe(true);
    expect(claudeCodeLoggedIn({ claudeProviderKey: "sk-example" }, provider, folder)).toBe(true);
    writeFileSync(join(folder, ".credentials.json"), "{}");
    expect(claudeCodeLoggedIn({}, null, folder)).toBe(true);
  });

  test("a provider with no key, or a key with no provider, does not count", () => {
    expect(claudeCodeLoggedIn({}, provider, folder)).toBe(false);
    expect(claudeCodeLoggedIn({ claudeProviderKey: "sk-example" }, null, folder)).toBe(false);
  });
});
