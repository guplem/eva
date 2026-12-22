import { describe, expect, test } from "bun:test";
import { requireVault } from "../../../../src/core/vault/vault-presence.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";

describe("requireVault", () => {
  test("gives the vault folder back", () => {
    expect(requireVault("/some/vault")).toBe("/some/vault");
  });

  test("refuses with vault_not_found when no vault is configured", () => {
    let thrown: unknown = null;
    try {
      requireVault(null);
    } catch (error) {
      thrown = error;
    }
    expect(isEvaError(thrown) && thrown.code).toBe("vault_not_found");
    expect((thrown as Error).message).toBe("Eva needs your vault. Finish the setup in Settings, on Eva's page.");
  });
});
