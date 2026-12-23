# Plan: show Eva in the Installed apps of Windows (#1492)

## Parts

1. `src/core/instance/windows-app-list.ts`: `listInstalledApp()` writes the uninstall script beside the executable, then the registry entry through `ProcessRunner` and `reg add`, with `DisplayName` last. It does nothing when this process is not the installed release: another system, a source checkout, or an executable that is not `%LOCALAPPDATA%\Programs\Eva\eva.exe`. It returns a reason after a failure, and never throws.
2. `src/main.ts`: `serve` calls it after the local API starts, and does not wait for it. A failure is one line in the log.
3. `eva setup` calls it at its start.
4. `install/uninstall.ps1`: the answer `none`, the program folder without the script, the script file and the entry last, the current folder, Enter at the end, and words that fit both starts.
5. `scripts/smoke-install.ps1`: the proof on Windows.
6. `docs/guide/setup.md` and `docs/guide/how-eva-works.md`.

## Gaps

1. **How to prove "installed release at its usual place".** `process.execPath` can hold a short name, such as `RUNNER~1`, or another letter case. Proposal: compare the real paths (`realpathSync.native`) without case.
2. **When to write.** Proposal: at each good start, and at the start of `eva setup`. The install script itself writes nothing.
3. **How to say no.** Proposal: the answer `none` (also `no` or `n`) at the question "Which Eva", unless an Eva has that name.
4. **What "the program went" means.** Proposal: `eva.exe` is gone. The script removes everything in the folder except itself, asks about the shared programs, then removes itself, the empty folder and the entry.
5. **How the script knows that it runs from its file.** Proposal: `$PSCommandPath` ends with `\uninstall.ps1`. Under `irm | iex` it is empty.

## Decisions

1. As proposed. `src/shared/path-area.ts` compares paths the same way. The entry holds the `%LOCALAPPDATA%` path, not `process.execPath`.
2. As proposed, before the first question of setup. Setup waits for the write, and a start does not.
3. The answer `none` always removes nothing, because the question promises it. For `no` and `n`, the name of an Eva wins.
4. Every file of the folder is gone, not only `eva.exe`: a supervisor can still hold `eva.exe.old`. A delete tries for 10 seconds, because a stopped program holds its file for a moment. A step that stops, also of a shared program, keeps the entry.
5. A `$PSCommandPath` that is not empty. It only adds the last Enter. The script deletes `uninstall.ps1` in the program folder, never a copy at another place.

The release build runs on Linux, where Bun cannot give the executable an icon (`--windows-icon` works only on Windows). So the list shows the icon that Bun gives to `eva.exe`. A face of her own there is another change.
