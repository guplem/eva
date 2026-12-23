# Plan: keep the prompt of an Assistant chat after a restart and in its forks (#1464)

## Goal

An Assistant chat sends the prompt of its first turn for its whole life, also after a restart of Eva. A fork that continues the history of its parent sends the prompt of its parent.

## Facts

- `AssistantPreparer` keeps the prompt of each chat in memory only. A restart and a fork build it again.
- **What Claude Code does with the 400 error.** Tested with Claude Code 2.1.357, Eva's adapter and a local fake API that refuses each request with old thinking blocks. Claude Code drops the old thinking blocks, sends the request again in the same turn, and the turn finishes. The next turn works the same way. So the chat does not stay blocked, and Eva needs no recovery code.
- With the recording of the Agent SDK on, a resumed chat sends the recorded prompt, not the one that Eva gives.

## Design

1. **`src/core/sessions/chat-prompt-store.ts`** keeps one file for each chat, `state/chat-prompts/<session id>.json`, like the step details.
   - It holds the whole text that the engine gets, and each part of it. The text keeps the bytes the same when an update changes how Eva joins the parts. The parts serve the details and the local time of each message.
   - A copy stays in memory, so a failed write or a file that breaks while Eva runs does not change the prompt.
   - A missing or damaged file reads as null. Eva then builds a new prompt and stores it.
2. **`AssistantPreparer`** reads and writes the prompt through this store, in place of its map. The kept prompt also holds Eva's base prompt.
3. **`SessionCreation.fork`** copies the prompt of the parent when it makes the fork. So a later change or delete of the parent does not matter. A retry of the first answer continues no history, so it copies nothing. A retry of a later answer is a fork at the answer before it.
4. **`SessionDeletion.dropRecord`** deletes the stored prompt. Each fork has its own copy.
5. **pi's copy:** see gap 1.
6. **Docs and texts:** `how-eva-works.md`, `reference.md`, the note in the chat details, the "What Eva reads" page, `src/core/modes/AGENTS.md`, `scripts/stored-names.txt`.

## Gaps

1. **When does pi's copy, `prompts/<engine session id>.md`, go away?** Options:
   - (a) At the end of each turn, as pi's MCP list and shell wall do.
   - (b) When the person deletes the chat, through a new optional method of `EnginePort`. A fork turn that fails leaves a file under an id that no record knows.
2. **When does a fork take the prompt of its parent?** When Eva makes the fork, or at the first turn of the fork.

## Decisions

1. **Option (a), with a new file name for each turn.** Three sub-agents agreed. The MCP list and the shell wall of pi already work this way, and a failed fork turn leaves nothing. pi reads the file only when it starts. A stopped turn that still closes must not delete the file of the next turn, so each turn has its own name. The prompt files of subagents and model calls work the same way: a subagent file holds the whole prompt of its chat. At its start, Eva empties the `prompts/` folder of pi. This deletes the files from before this change, and each file that a crash left.
2. **When Eva makes the fork.** Three sub-agents agreed. A fork already copies its model, its effort and its history point then, and a delete of the branch can remove the parent before the first turn of the fork.

The assumptions in the issue stay as they are. A parent with no stored prompt gives nothing to copy: the fork then builds its own prompt, and stores it.
