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

## First design (replaced, see Decisions)

A folder `<chat cache folder>/tmp`, with `TMPDIR` exported in Claude Code's env file, and a clean-up of files older than 10 days.

## Gaps

1. Is `<cache folder>/tmp` the right home, or should a short folder in `/tmp` (for Claude Code's 44-byte limit) be used?
2. Claude Code still keeps `/tmp/claude-<uid>` writable in its sandbox, by its own choice. Accept and document, or work around it?
3. Clean-up: when, what age, and how?
4. Tools that ignore `TMPDIR` and write `/tmp` directly (for example the JVM's `java.io.tmpdir`). Set extra variables, or only document?
5. With no cache root, keep `tmpdir()` writable, or give no temporary folder?

## Decisions

The gap review (3 sub-agents) changed the design. The env file alone leaves Claude Code's own `/tmp/claude-<uid>` writable and shared, with task output and `cwd-<id>` files of every chat.

1. **Home:** `/tmp/eva-<uid>/<8 hex of the area>`, the literal `/tmp`. The path plus `/claude-<uid>` stays under Claude Code's 44 bytes for a uid of up to 8 digits, so Claude Code keeps its own folder there too.
   `/tmp/eva-<uid>` joins the closed folders of the wall (`projectWallRoots`, as `temporaryRoot`). The area's own folder opens again for its shell and its file tools, as the caches do.
   Eva makes the root with mode 0700. She refuses it when it is a link or another user owns it. Then the chat gets no temporary folder, and the wall stays.
2. **Claude Code:** Eva sets `CLAUDE_CODE_TMPDIR` of the Claude Code process to the area's folder. Its own folder, its task output and the `TMPDIR` of each command then live there. `/tmp/claude-<uid>` leaves its write list.
   The library still keeps `/tmp/claude` writable where it exists. The guide names it as a known gap.
3. **pi:** the wall file names the area's folder. `eva shell-sandbox` makes each command's folder inside it.
4. **Clean-up:** the system already removes old files in `/tmp` (systemd after 10 days, macOS after 3 days). Eva adds no code.
5. **Tools that ignore `TMPDIR`:** document only. Setting `JAVA_TOOL_OPTIONS` prints noise on every JVM start and overrides the person's options. The JVM and a script with a fixed `/tmp/...` path fail with "Read-only file system".
6. **No temporary root** (Windows, or a test): `tmpdir()` stays writable, as before.
