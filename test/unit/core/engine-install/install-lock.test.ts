import { expect, test } from "bun:test";
import { InstallLock } from "../../../../src/core/engine-install/install-lock.ts";

test("one install at a time holds the lock", () => {
  const lock = new InstallLock();
  expect(lock.taken).toBe(false);
  expect(lock.take()).toBe(true);
  expect(lock.taken).toBe(true);
  expect(lock.take()).toBe(false);
  lock.release();
  expect(lock.taken).toBe(false);
  expect(lock.take()).toBe(true);
});
