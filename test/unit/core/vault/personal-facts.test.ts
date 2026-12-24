import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PersonalFacts } from "../../../../src/core/vault/personal-facts.ts";
import { EvaError } from "../../../../src/shared/errors.ts";
import type { ProcessRunner } from "../../../../src/shared/process-runner.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-facts-"));
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

test("a git that takes too long leaves out the day, and the next read asks again (#1511)", async () => {
  let calls = 0;
  const runner: ProcessRunner = {
    run: () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new EvaError("process_timeout", "git took too long."))
        : Promise.resolve({ exitCode: 0, stdout: "2026-01-31\n", stderr: "" });
    },
  };
  const facts = new PersonalFacts({ vaultPath: vault, runner, gitEnvironment: {} });
  expect(await facts.read()).toMatchObject({ installedOn: null });
  expect(await facts.read()).toMatchObject({ installedOn: "2026-01-31" });
  await facts.read();
  expect(calls).toBe(2);
});
