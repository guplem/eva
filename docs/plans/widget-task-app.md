# Plan: a widget input with live data from the task app (#1144)

## Goal

A widget of contract 6 with an `eva-task-app` input reads `GET eva/task-app.json`. Eva runs a command that the instance owner set, and serves its JSON as is.

## Steps

1. Contract 6: `docs/widgets/manifest-v6.json` (v5 plus `eva-task-app`, which takes no `access`, no `default` and no `schema`, like `eva-cases`), `docs/widgets/meta-schema-v6.json` (equal to v5), `widget-contract.ts`, `widget-kinds.ts`.
2. The grant: `taskApp: boolean` in the approval and the preview grant, default `false`, so an old record reads as "no task app". `grantChange` asks "Read your task app." `scripts/stored-names.txt` gets the new names.
3. The setting: `taskApp.command` in the machine's `config.json`, an array of strings or `null`. Not a vault key. `LiveSettings.update` refuses a patch that names `taskApp`.
4. The source: `TaskApp` runs the command through `ProcessRunner`, with the base environment allowlist plus `EVA_HOME`, a 20 s timeout, a 1 MB output limit, and the home as its folder. One shared run, an answer kept for 1 minute (`GoogleAnswerCache`). It returns `null` with no command. It throws `task_app_failed` for an exit code other than 0, a timeout, too much output or text that is not JSON, and logs the reason without the output.
5. The path: `taskAppAnswer` gives `404` without the grant, the JSON with it, and `502` on `task_app_failed`. `widgets.ts` and `widget-previews.ts` call it.
6. `ProcessRunner` gets an optional `maxOutputBytes`: past it, the runner stops the process tree and throws `process_failed`.
7. Docs: `docs/widgets.md` (input, path, contract 6, demo mock `example/task-app.json`), `docs/guide/reference.md` (the setting), `how-eva-works.md` if it lists the inputs.

## Decisions

Three sub-agents checked the gaps. They agree with each decision.

- **Where the command lives:** `config.json`, as `taskApp: { command: null }` by default. The vault never sets it (`withVaultSettings` reads only the vault keys). `LiveSettings.update` refuses any changed key that is `taskApp` or starts with `taskApp.`, with `config_invalid`. So the page and a running Eva's `eva settings set` cannot set it. The owner edits `config.json`, or runs `eva settings set` while Eva is stopped.
- **The output limit:** an optional `maxOutputBytes` in `ProcessRunOptions`. It counts stdout and stderr together. The real runner gets its own test.
- **The error code:** `task_app_failed`, added with `scripts/check-stored-names.ts --write`. A failed run stays in the cache for its life too, so a broken command runs at most once a minute.
- **No secret in the arguments:** `publicSettings` sends the machine config to the page. The docs say so.
- **The environment:** the base allowlist plus `EVA_HOME`, never the engine's environment.
