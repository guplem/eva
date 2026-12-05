# A separate default model and effort for Project chats (#1261)

## Goal

Settings holds one default model and effort for Assistant chats, and one for Project chats. A new chat uses the default of its mode. After the update, both defaults hold the old value.

## Facts

- `engines.defaultModel` and `engines.defaultEffort` live in the vault (`sharedSettingKeys` in `src/core/settings/settings.ts`).
- `SessionManager.createSession` fills a missing model and effort from `chatDefaults()` (`src/core/eva.ts`). Every new chat passes its `mode`: Project chats from the web, Telegram and `eva work` (`src/core/projects/project-work.ts`) name no model, so they get the default.
- Forks, moved branches and retries copy their parent's model. They do not change.
- `saveSettings` writes every vault key of the config in memory. So a value that Eva fills at read time reaches the file at the next save.
- The local API resets a chat's model or effort to the default when the request sends `null` (`src/frontends/api/local-api.ts`).
- The web app shows the defaults in the "New chats" card (`EnginesSection.tsx`), and lists the keys in `settings-routes.ts`. `NewChatDraft.tsx` shows the Assistant default on the home page.
- A scheduled chat is an Assistant chat. `useChatDefaults` (#1260) keeps the Assistant default.

## Plan

1. `chatDefaults(mode)`: the session manager passes the mode of the new chat.
2. New vault keys for Project chats. Eva fills each missing key from the Assistant key when she reads the settings.
3. The local API reset uses the default of the chat's mode.
4. Settings: the "New chats" card shows both defaults. The settings list names the new keys.
5. Docs: `docs/guide/reference.md` and `docs/guide/setup.md` where they name the default model.

## Gaps

1. **Key names and the upgrade path.** Names for the Project keys. A read-time fill or a dated migration.
2. **Settings layout.** Where the Project fields go, and their labels.

## Decisions

1. **Keys:** `engines.projectDefaultModel` and `engines.projectDefaultEffort`, beside the old keys. The old keys stay and hold the Assistant default: a rename needs the owner.
   - **Upgrade:** a read-time fill in `withOldEngineSettings` copies each missing Project key from its Assistant key. No dated migration: no stored value moves or changes, and an old file reads the same. The next save writes both keys.
   - **Known limit:** an older Eva that saves the vault settings drops the new nested keys. The next read fills them again from the Assistant keys, so nothing breaks, but a separate Project value is lost. A migration would not prevent this.
2. **Settings layout:** the same "New chats" card. Order: engine, Assistant model and effort, Project model and effort, permission mode. Labels "Model for Assistant chats", "Effort for Assistant chats", "Model for Project chats", "Effort for Project chats".
   - `settings-routes.ts`: two entries, one for each mode, both linked to `default-engine`. The card's search words get "assistant project".
   - The e2e test that uses the old labels changes with them. The design guide captures do not show this page.
   - Telegram `/new` and the home page draft open Assistant chats only, so they keep the Assistant default. A new Project chat in the web app takes its model from the server.
