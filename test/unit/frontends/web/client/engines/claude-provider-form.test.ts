import { describe, expect, test } from "bun:test";
import {
  claudeProviderStatus,
  providerFromTexts,
  providerTexts,
} from "../../../../../../src/frontends/web/client/engines/claude-provider-form.ts";

const provider = {
  baseUrl: "https://api.example.com/anthropic",
  models: { opus: "example-large", sonnet: "example-medium", haiku: "example-small" },
};

describe("the provider form of Claude Code (#1215)", () => {
  test("a saved provider fills the fields, and no provider leaves them empty", () => {
    expect(providerTexts(provider)).toEqual({
      baseUrl: "https://api.example.com/anthropic",
      opus: "example-large",
      sonnet: "example-medium",
      haiku: "example-small",
    });
    expect(providerTexts(null)).toEqual({ baseUrl: "", opus: "", sonnet: "", haiku: "" });
  });

  test("full fields give a provider, empty fields give none, and half fields give nothing to save", () => {
    expect(providerFromTexts({ ...providerTexts(provider), opus: " example-large " })).toEqual({ ok: true, provider });
    expect(providerFromTexts(providerTexts(null))).toEqual({ ok: true, provider: null });
    expect(providerFromTexts({ ...providerTexts(provider), haiku: " " })).toEqual({ ok: false });
    // The key goes to this address, so plain http does not save.
    expect(providerFromTexts({ ...providerTexts(provider), baseUrl: "http://api.example.com" })).toEqual({ ok: false });
  });

  test("the status says which login Claude Code uses", () => {
    expect(claudeProviderStatus(provider, true)).toContain("api.example.com");
    expect(claudeProviderStatus(provider, false)).toContain("no key");
    expect(claudeProviderStatus(null, true)).toContain("no web address");
    expect(claudeProviderStatus(null, false)).toBeNull();
  });
});
