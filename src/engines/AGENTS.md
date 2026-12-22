# Engines

- Map structured engine fields, never English text (lesson 36).
- End every turn stream with exactly one `turn_finished` or `turn_failed`.
- Capture parser fixtures from the neutral demo vault (`scripts/capture-claude-fixtures.ts`). Pin the exact SDK options and argument lists of each mode with a contract test.
- Never embed `claude`: it adds about 270 MB and breaks updates. Never run pi inside the core process: it would see every secret.
- Run a model call with no tools, no settings and no saved session, and deny every approval: its text can come from other people, such as a chat message.
- The pi MCP bridge runs inside pi, so it spawns its servers without a seam.
- pi loads some files of `pi/` as text, such as `pi-mcp-bridge.ts`. Such a file imports nothing but Node modules.
- Never import such a file as code in `src/`. The bundler keeps one of the two forms, and the executable breaks.
- Copy the constants that Eva needs to the `-extension.ts` file beside it. Keep the copies equal with a test.
- Start `eva shell-sandbox` in `/`: Bun reads `bunfig.toml` and `.env` from its start folder, which a pi chat can write (#759).

# File wall

- Keep each Project chat's file tools out of `request.fileWall.closed`, but inside its `area`, in every permission mode, through `src/shared/path-area.ts` (#711). Name no vault in the refusal.
- Open a `request.fileWall.readOnly` folder only to a tool that the engine knows as a read. Never let a write or an unknown tool, such as an MCP tool, into it (#774).
- Turn off Claude Code's socket filter where a nested sandbox fails (`nestedSandboxWorks`). Ubuntu 25.04 and later block a user namespace inside bubblewrap's, and the filter then breaks every command (#760). On Ubuntu 24.04, the profile that the install command adds allows it (#903).
