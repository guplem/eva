/** The fields of the provider of Claude Code in Settings (#1215), apart from the page so a test reads them. */
import type { ClaudeProvider } from "../../../../shared/claude-provider.ts";
import { modelAliases, type ModelAlias } from "../../../../shared/engine-port.ts";

export type ProviderTexts = Readonly<Record<"baseUrl" | ModelAlias, string>>;

export function providerTexts(provider: ClaudeProvider | null): ProviderTexts {
  return {
    baseUrl: provider?.baseUrl ?? "",
    opus: provider?.models.opus ?? "",
    sonnet: provider?.models.sonnet ?? "",
    haiku: provider?.models.haiku ?? "",
  };
}

/** Every field filled gives a provider, every field empty removes it. A half provider is not saved. */
export function providerFromTexts(
  texts: ProviderTexts,
): { readonly ok: true; readonly provider: ClaudeProvider | null } | { readonly ok: false } {
  const trimmed = {
    baseUrl: texts.baseUrl.trim(),
    opus: texts.opus.trim(),
    sonnet: texts.sonnet.trim(),
    haiku: texts.haiku.trim(),
  };
  const values = [trimmed.baseUrl, ...modelAliases.map((model) => trimmed[model])];
  if (values.every((value) => value === "")) return { ok: true, provider: null };
  if (values.some((value) => value === "")) return { ok: false };
  // The key goes to this address with each request, so it needs https, as the server checks too.
  if (!trimmed.baseUrl.startsWith("https://")) return { ok: false };
  return {
    ok: true,
    provider: {
      baseUrl: trimmed.baseUrl,
      models: { opus: trimmed.opus, sonnet: trimmed.sonnet, haiku: trimmed.haiku },
    },
  };
}

/** Which login Claude Code uses, or null when no part of a provider is saved. */
export function claudeProviderStatus(provider: ClaudeProvider | null, keySaved: boolean): string | null {
  if (provider !== null && keySaved)
    return `Claude Code uses the provider at ${provider.baseUrl}, not your Claude subscription. Remove the key to use the subscription again.`;
  if (provider !== null)
    return "The provider has no key yet, so Claude Code uses your Claude subscription. Save the key below.";
  if (keySaved)
    return "A provider key is saved, but the provider has no web address and models, so Claude Code uses your Claude subscription.";
  return null;
}
