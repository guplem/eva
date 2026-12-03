/**
 * Claude Code with the API key of another provider, through that provider's Anthropic-compatible
 * endpoint (#1215). Eva sends a tier name (`opus`, `sonnet`, `haiku`), and these variables give
 * each tier the provider's model.
 */
import type { ModelAlias } from "./engine-port.ts";

/** A provider of the config: all of it, or none (null). */
export interface ClaudeProvider {
  readonly baseUrl: string;
  readonly models: Readonly<Record<ModelAlias, string>>;
}

export interface ClaudeProviderPreset {
  readonly id: "deepseek" | "openrouter";
  readonly name: string;
  readonly provider: ClaudeProvider;
}

/** The values of each provider's own guide for Claude Code. */
export const claudeProviderPresets: readonly ClaudeProviderPreset[] = [
  {
    id: "deepseek",
    name: "DeepSeek",
    provider: {
      baseUrl: "https://api.deepseek.com/anthropic",
      models: { opus: "deepseek-flash[1m]", sonnet: "deepseek-flash[1m]", haiku: "deepseek-flash" },
    },
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    provider: {
      // Not `/api/v1`: Claude Code adds `/v1/messages` itself.
      baseUrl: "https://openrouter.ai/api",
      models: {
        opus: "~anthropic/claude-opus-latest[1m]",
        sonnet: "~anthropic/claude-sonnet-latest[1m]",
        haiku: "~anthropic/claude-haiku-latest",
      },
    },
  },
];

/**
 * Every variable that gives Claude Code a login or sends it to a provider. pi never gets one
 * (AGENTS.md: never a Claude login through pi).
 */
export const claudeLoginVariables: readonly string[] = [
  "CLAUDE_CODE_OAUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "CLAUDE_CODE_SUBAGENT_MODEL",
];

/** The variables of a provider with its key, or null when one of the two is missing. */
export function claudeProviderVariables(
  provider: ClaudeProvider | null,
  key: string | undefined,
): Record<string, string> | null {
  if (provider === null || key === undefined) return null;
  return {
    ANTHROPIC_BASE_URL: provider.baseUrl,
    // Claude Code checks this token before a saved claude.ai login, so the provider answers.
    ANTHROPIC_AUTH_TOKEN: key,
    // Claude Code checks an API key first of all. Empty, it counts as none, as OpenRouter's guide asks.
    ANTHROPIC_API_KEY: "",
    ANTHROPIC_DEFAULT_OPUS_MODEL: provider.models.opus,
    ANTHROPIC_DEFAULT_SONNET_MODEL: provider.models.sonnet,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: provider.models.haiku,
    // Without it, a subagent asks the provider for a Claude model name.
    CLAUDE_CODE_SUBAGENT_MODEL: provider.models.haiku,
  };
}

/** The environment with no Claude login and no provider. */
export function withoutClaudeLogin(environment: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(environment).filter(([name]) => !claudeLoginVariables.includes(name)));
}
