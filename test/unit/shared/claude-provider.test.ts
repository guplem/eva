import { describe, expect, test } from "bun:test";
import {
  claudeLoginVariables,
  claudeProviderPresets,
  claudeProviderVariables,
  withoutClaudeLogin,
} from "../../../src/shared/claude-provider.ts";

const provider = {
  baseUrl: "https://api.example.com/anthropic",
  models: { opus: "example-large", sonnet: "example-medium", haiku: "example-small" },
};

describe("the environment of an Anthropic-compatible provider (#1215)", () => {
  test("sends the key to the provider's URL, with a model for each tier and for subagents", () => {
    expect(claudeProviderVariables(provider, "sk-example")).toEqual({
      ANTHROPIC_BASE_URL: "https://api.example.com/anthropic",
      ANTHROPIC_AUTH_TOKEN: "sk-example",
      // OpenRouter asks for an empty key, so no Anthropic key of the machine can win.
      ANTHROPIC_API_KEY: "",
      ANTHROPIC_DEFAULT_OPUS_MODEL: "example-large",
      ANTHROPIC_DEFAULT_SONNET_MODEL: "example-medium",
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "example-small",
      CLAUDE_CODE_SUBAGENT_MODEL: "example-small",
    });
  });

  test("gives nothing without a key or without a provider", () => {
    expect(claudeProviderVariables(provider, undefined)).toBeNull();
    expect(claudeProviderVariables(null, "sk-example")).toBeNull();
  });

  test("names every variable that it sets as a Claude login", () => {
    for (const name of Object.keys(claudeProviderVariables(provider, "sk-example") ?? {}))
      expect(claudeLoginVariables).toContain(name);
    expect(claudeLoginVariables).toContain("CLAUDE_CODE_OAUTH_TOKEN");
  });

  test("an environment without a Claude login keeps every other variable", () => {
    const environment = {
      PATH: "/usr/bin",
      CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat-example",
      ...claudeProviderVariables(provider, "sk-example"),
    };
    expect(withoutClaudeLogin(environment)).toEqual({ PATH: "/usr/bin" });
  });

  test("each preset fills the URL and the three tiers", () => {
    expect(claudeProviderPresets.map((preset) => preset.id)).toEqual(["deepseek", "openrouter"]);
    for (const preset of claudeProviderPresets) {
      expect(preset.provider.baseUrl).toStartWith("https://");
      expect(Object.values(preset.provider.models).every((model) => model !== "")).toBe(true);
    }
  });
});
