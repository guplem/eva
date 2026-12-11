# Plan: each Project chat's shell gets its own temporary folder (#1156)

## Motivation

Every sandboxed shell of a Project chat can write the whole temporary folder of the computer, `tmpdir()`.
A file there can carry from one chat to another chat, or to a run outside the sandbox.
#1149 moved the package caches out of the temporary folder for this reason. The temporary folder itself stayed shared.

## What the code does today

- `shellWallSettings` puts `tmpdir()` in `allowWrite` for every chat. Reads of `/tmp` are open.
- The sandbox library (`@anthropic-ai/sandbox-runtime` 0.0.83) sets `TMPDIR` of a command to `CLAUDE_CODE_TMPDIR`, or `/tmp/claude`.
  It always keeps `/tmp/claude` writable (`SANDBOX_OWN_WRITE_PATHS`).
- pi: `eva shell-sandbox` makes one folder for each command with `mkdtemp` inside `tmpdir()`, and sets `CLAUDE_CODE_TMPDIR` to it.
- Claude Code (the bundled binary) keeps its own folder `<CLAUDE_CODE_TMPDIR or tmpdir()>/claude-<uid>`, and adds it to the sandbox's writable list itself.
  For a sandboxed command, it sets `TMPDIR` to that folder only when the path is 44 bytes or less. Otherwise it falls back to `<tmpdir()>/claude-<uid>`.
  Eva's state folder is longer than that, so `CLAUDE_CODE_TMPDIR` alone cannot move a command's `TMPDIR` there.
- Claude Code sources `CLAUDE_ENV_FILE` inside the sandbox before each Bash command. Eva already writes the cache variables there (#1149).
- Linux: bubblewrap mounts `/` read-only and binds back each `allowWrite` path. So without `tmpdir()` in `allowWrite`, `/tmp` is read-only in the sandbox.

## Design

1. **One temporary folder for each wall area:** `<chat cache folder>/tmp`, inside Eva's closed state folder. Only the area's sandbox reads and writes it. Two chats of one area already share their files, so they share it.
2. **`allowWrite`** names that folder instead of `tmpdir()`. With no cache root, nothing changes: `tmpdir()` stays writable.
3. **`TMPDIR`** joins the cache variables (`toolCacheVariables`), so:
   - Claude Code: the env file exports it before each command, after Claude Code set its own.
   - pi: `eva shell-sandbox` makes each command's folder inside the `TMPDIR` of the variables, not inside `tmpdir()`.
4. **Old files:** each turn's preparation (`prepareToolCaches`) removes the files in the folder that nobody changed for 10 days, then the empty folders. This is the age that systemd uses for `/tmp`.
5. **The guide** says where a chat's temporary files live, and which tools break.

## Gaps

1. Is `<cache folder>/tmp` the right home, or should a short folder in `/tmp` (for Claude Code's 44-byte limit) be used?
2. Claude Code still keeps `/tmp/claude-<uid>` writable in its sandbox, by its own choice. Accept and document, or work around it?
3. Clean-up: when, what age, and how?
4. Tools that ignore `TMPDIR` and write `/tmp` directly (for example the JVM's `java.io.tmpdir`). Set extra variables, or only document?
5. With no cache root, keep `tmpdir()` writable, or give no temporary folder?

## Decisions

(Filled in after the gap review.)
