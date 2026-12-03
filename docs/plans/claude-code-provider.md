# Plan: Claude Code with an Anthropic-compatible provider (#1215)

## Goal

A person with a DeepSeek or OpenRouter API key runs Claude Code chats with that provider's models. pi stays. The Claude subscription still works as today.

## Design

- **Secret.** A new secret `claudeProviderKey` in `secrets.json` (`secretsSchema`). The settings page saves it (`pageSecretNames`). `Redactor` learns it like every secret.
- **Machine setting.** A new key `engines.claudeCode.provider` in `config.json`: `{ baseUrl, models: { opus, sonnet, haiku } }`, each a string or null, default all null. It is not in `sharedSettingKeys`, so it stays on the machine.
- **One shared module** `src/shared/claude-provider.ts`:
  - the presets (DeepSeek, OpenRouter) with their base URL and their models per tier;
  - `claudeProviderVariables(provider, key)`: the environment variables of a complete provider, or null;
  - `claudeLoginVariables`: every variable name that carries a Claude login or a provider, for pi to remove.
- **Engine environment.** `engineEnvironment(facts, secrets, provider)`. With a complete provider and a key, it sets `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY=""`, `ANTHROPIC_DEFAULT_OPUS_MODEL`, `ANTHROPIC_DEFAULT_SONNET_MODEL`, `ANTHROPIC_DEFAULT_HAIKU_MODEL` and `CLAUDE_CODE_SUBAGENT_MODEL` (the Fast model), and no `CLAUDE_CODE_OAUTH_TOKEN`. Otherwise, it sets the token as today.
- **pi.** `withoutClaudeLogin` removes every name in `claudeLoginVariables`, for the pi process and its shell commands.
- **Status.** Claude Code counts as logged in with a complete provider and a key, in `src/core/eva.ts` and `src/frontends/cli/setup.ts`.
- **Settings page.** The Claude Code card gets a part "Another provider": a preset choice, the base URL, the three model names, the key (`SecretField`), and a line that says which login Claude Code uses.
- **Docs.** `README.md`, `setup.md`, `reference.md`, `how-eva-works.md`, and the goal in `AGENTS.md`.

## Gaps

1. **A provider that is not complete.** The key is set, but a model name or the base URL is empty, or the reverse. What does Claude Code use?
2. **The preset models.** DeepSeek's guide gives `deepseek-flash[1m]` to Smart and Balanced, and `deepseek-flash` to Fast. Its model mapping sends `claude-opus` names to `deepseek-v4-pro`. OpenRouter's guide gives only Anthropic models, such as `~anthropic/claude-opus-latest[1m]`, and says that only Anthropic is guaranteed to work. What does each preset fill?
3. **`eva setup`.** The issue says `eva setup` offers the provider too. `AGENTS.md` asks for few setup questions. Add a question, or not?
4. **A saved Claude login in the config folder.** Does `ANTHROPIC_AUTH_TOKEN` win over a login that `claude /login` saved in `CLAUDE_CONFIG_DIR`?
5. **Effort.** DeepSeek's guide sets `CLAUDE_CODE_EFFORT_LEVEL=max`. Eva sends the effort of each chat. Keep Eva's effort?
6. **Where the page saves.** The provider is a config key and a secret: two requests. Is the order or a half save a problem?

## Decisions

1. **All or nothing.** The config holds either no provider (null) or a base URL and three model names. The schema refuses a half provider. A provider with no key, or a key with no provider, is inactive: Claude Code uses the subscription as today. Settings says what is missing. Source: the issue ("Eva refuses an empty model name"), and a half environment would send the key to Anthropic.
2. **Presets.** DeepSeek: the guide's values exactly (`deepseek-flash[1m]`, `deepseek-flash[1m]`, `deepseek-flash`). OpenRouter: the guide's values (`~anthropic/claude-opus-latest[1m]`, `~anthropic/claude-sonnet-latest[1m]`, `~anthropic/claude-haiku-latest`). The card says that OpenRouter guarantees only Anthropic models, and that the names are editable. #1217 can change them.
3. **`eva setup`: no new question** (the person chose this). It counts a complete provider as a Claude Code login, and prints one line that points to Settings > AI engines.
4. **The env token wins.** The bundled `claude` checks `ANTHROPIC_AUTH_TOKEN` before `CLAUDE_CODE_OAUTH_TOKEN` and the saved claude.ai login. #1217 confirms it with a real key.
5. **Eva's effort stays.** Eva sets no `CLAUDE_CODE_EFFORT_LEVEL`: it would override the effort of each chat.
6. **Two independent saves.** The page saves the provider with the settings update and the key with `SecretField`, as the Google card does. Under decision 1, a half save is inactive. Both need a restart.
