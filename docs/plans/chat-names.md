# Plan: chat names at once, kept up to date (#1288)

## Goal

A chat shows the first line of its first message as soon as the person sends it. A model then names the chat after the first answer and every N turns, by settings in the vault. A rename by hand locks the automatic names.

## Parts

1. **`src/shared/chat-names.ts`** (new, pure). The settings type, the defaults, a tolerant parser `chatNameSettingsFrom`, `namesAfterTurn(turnCount, settings)` and `turnsToRead(turnCount, settings)`. The web drawing and the core use the same two functions.
   - Defaults: `enabled: null` (see part 2), `model: "haiku"`, `everyTurns: 10`, `lastTurns: 3`, `samplePercent: 30`, `sampleMax: 15`, `includeFirst: true`, `readEarlierNames: true`.
   - Eva asks the model after turn 1 and after each turn that is a multiple of `everyTurns`. `everyTurns: 0` names only after turn 1.
   - `turnsToRead`: the first turn when `includeFirst`, the last `lastTurns` turns, and `min(sampleMax, ceil(samplePercent% of the other turns))` turns spread evenly over the other turns. The result is sorted and has no duplicates.
2. **Settings** (`src/core/settings/home.ts`, `settings.ts`). A new vault key `chatNames`, parsed with `chatNameSettingsFrom`, so a bad value never drops the other settings.
   - `enabled` is `true`, `false` or `null`. `null` means: on, unless `chat-names.md` exists and is empty. Then the person turned names off before this change. This is a tolerant read, so no migration runs. A save from Settings writes an explicit value.
3. **Session record** (`session-store.ts`). Two new fields, read tolerantly, so old records need no migration:
   - `nameByHand: boolean`. For a chat, it locks the title. For a fork, it locks `forkName`.
   - `autoNames: string[]`, the last 5 automatic names of the branch, for "Read the earlier names".
   - A record without `nameByHand` gets it from rule 15 of the issue: unlocked when it has no turn, or its title is "New chat" or the first line of its first turn. A schedule run (`source: "schedule"`) and a continued chat (`continuedFrom` set) are locked. A fork record without the field is locked only when it has a `forkName`.
4. **Session manager** (`session-manager.ts`).
   - At the first send of a chat with the default title, set the first line and emit `session_renamed` with `automatic: true`.
   - `rename` and `nameFork` (by hand) set `nameByHand: true`.
   - New `renameAutomatically(sessionId, name)` for the menu: it clears the lock and emits a non-automatic event, as today.
   - After each finished turn, when `namesAfterTurn` says so and the branch is not locked, call `nameBranch` in the background. Apply the answer only when the lock is still off. A same name changes nothing and emits nothing.
   - The root chat's automatic name is its title. A fork's is its `forkName`.
5. **Chat namer** (`chat-namer.ts`). One call, `nameBranch`, for the periodic names and for the menu. It reads the settings, the rules or the default prompt, the picked turns, the current name and the earlier names. The model tier comes from the settings. pi maps the tier to its own model.
6. **Wiring** (`eva.ts`). Pass the settings and the branch turns. `renameAutomatically` uses the new session manager call.
7. **API** (`local-api.ts`). `GET /api/chat-names` also returns the default prompt and whether the rules file is empty. The settings save through `PUT /api/settings`.
8. **Web app.**
   - The Chat names card in Personalize: the switch, the model chips, the numbers, the two checkboxes, the rules box with the default prompt as placeholder, and the drawing.
   - The drawing: a sample chat of 30 turns as a row of dots. Read turns are filled. A mark sits under each turn where Eva asks the model. It updates at each change.
   - Chat info: one line when the branch is locked.
9. **Docs.** `docs/guide/reference.md` and `docs/guide/how-eva-works.md`.

## Gaps

- **G1. Is the lock a stored field or a migration?** Decision: a tolerant read (part 3). `AGENTS.md` allows "read an old name tolerantly". The default computes rule 15, so no dated migration is needed.
- **G2. Empty `chat-names.md`.** Decision: `enabled: null` (part 2), with no migration.
- **G3. Text size.** `chatTranscript` cuts by characters (12,000 in all, 300 per turn). Keep the same caps, after the turn pick. Turns stay the unit of the pick. The cap only protects the call.
- **G4. Telegram.** `renameTopic` already follows `session_renamed` with `automatic`. A fork name emits `fork_named` and renames no topic, as today.
- **G5. "Rename automatically" for a fork.** It clears the fork's lock, as for a chat.

## Decisions after the gap review

- **Two locks, not one.** A root branch has a `title` and can have a `forkName` (issue 647). `titleByHand` locks the title. `forkNameByHand` locks the fork name.
- **Old records** (tolerant read in the `.transform`, as `seenTurns`):
  - `titleByHand` is on for a schedule run or a continued chat. It is off for a chat with no turn, the title "New chat", or the first line of its first turn (whitespace collapsed). Every other root title is on. A fork's title is a copy, so it counts as off.
  - `forkNameByHand` is on when `forkName` is set.
- **Paths that set a name:**
  - `createSession` with a `title` sets `titleByHand`.
  - `continueFrom` sets `titleByHand`.
  - `createMovedBranch` copies the title lock of its source.
  - `fork`, `retryBranch` and `retryFromStart` start with `forkNameByHand` off and an empty `autoNames`.
  - `chatFields` copies `titleByHand` and `autoNames` to the heir.
- **Telegram `forward`** no longer renames the topic itself. The core event at send does it, with the redacted text.
- **The menu** saves the cleared lock and emits the event, even when the name stays the same, so Chat info updates on every device. It uses the same turn pick as the periodic names. Before, it read the whole chat.
- **`saveRules("")` deletes the file.** An empty rules box then means "use the default prompt".
- **`chatTranscript`** gets the picked turns with their numbers, and a gap note between turns that are not in a row. `keepFirst` follows `includeFirst`.
- `titleOf` and `cutTitle` move to `src/shared/chat-names.ts`, so the store and the manager share them.
