# Tests

- Fake only at the seams: the clock and sleep, the process runner, the long-process starter, the engine port and the fakes in `test/support/`. Use local bare remotes for git. Never mock our own modules.
- Put unit tests under `test/unit/`, at the same path as the `src/` file.
- Use a temporary folder, never the real home. Write no absolute home path in a fixture.
- For git, use `createGitSandbox` (it clears `GIT_*`). In a git environment that you build by hand, set `GIT_CONFIG_NOSYSTEM: "1"`: the Windows system config runs the credential manager, which opens a sign-in window. When a `beforeEach` or `afterEach` function runs git, pass `gitHookTimeoutMs` as its timeout: Bun gives these functions 5 seconds.
- When you run `bun test <file>` directly, pass `--timeout 30000`: without it, each test gets 5 seconds.
- After a timeout, Bun runs the hooks and the next test while the body still runs. In a block with shared state, make the hooks wait for the body, as `setupTest` in `test/unit/frontends/cli/cli-support.ts` does (#1287).
- The test scripts run the files in parallel worker processes. Keep each test file independent of the others. Listen on port 0. Write only in the file's own temporary folder.
- A call that blocks the thread, such as `Bun.spawnSync`, stops every timer, the test timeout too. With `--parallel`, `test/support/file-watchdog.ts` ends such a worker after 10 minutes and names its file (#742).
- Turn the vault sync off in a test that runs Assistant turns but does not check the sync: each turn runs git, which is slow on Windows.
- `eva.idle()` returns at once when no work runs yet. After `startBackgroundWork()`, wait for a sign of the run first. Otherwise, a check that nothing came always passes (#1519).
- Coverage is per file (90% lines, 80% functions). A unit test that imports a React page file, such as `ProjectDetailsEditor.tsx`, adds that whole file to the report and can fail the threshold. Put the logic under test in a `.ts` module instead. Set class fields in the constructor, not in field initializers. When no test runs a call to `AbortSignal.timeout`, the coverage of its whole file can drop to 0%. Add a base-URL seam, as `src/core/checks.ts` does, so a test runs the call against a fake server.
- After you split a file of `src/`, look at the coverage of each new file. Lines with no test pass in a large file and fail in a small one.
- `test/windows-timings.json` balances the Windows CI shards by the time of each file. When you add or split a slow file, add its time on a Windows runner.
- The CI splits the e2e tests into shards by single test, and each shard has its own demo server. So a test must not need data that an earlier test made.
- To run `bun run test:e2e` in two checkouts at once, set `EVA_E2E_PORT=auto` and `EVA_E2E_GALLERY_PORT=auto` in each.
- The e2e tests share one demo server, and each chat title shows as a button in the list. `getByRole` matches part of a name, with any case. So a message such as "send the file" makes a later `{ name: "Send" }` find two buttons. Give a new demo message words that no button name holds.
- In a browser test, wait for the state after the work, not for a sign that also shows during it. Save is off while a save runs, so wait until Cancel is off too. A live answer still moves, and keeps the browser's own menu, so wait until the answer is done.
- Browser tests live in `test/e2e/<module>[-subject].spec.ts`, with the module names of `src/`. A helper that several files use lives in `test/e2e/support/<subject>.ts`, once.
