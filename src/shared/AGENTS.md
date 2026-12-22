# Shared

- Run a child process through `ProcessRunner`. These children have their own seam:
  - `LineProcessStarter`: a long child, such as the Windows tray icon, that reads Eva's newest line from a file. It writes each answer as one line on its output. It has a bounded close instead of a timeout.
  - `LongProcessStarter`: only Eva herself, under her supervisor. She gets the supervisor's whole environment, and a bounded stop instead of a timeout.
  - `SandboxedCommandStarter`: only `eva shell-sandbox`, for the shell command of a pi Project chat. The command gets pi's environment, and pi's bash tool stops it instead of a timeout.
- Redact a text before you cut it. A cut can split a secret, and the `Redactor` then misses it (lesson 95).
