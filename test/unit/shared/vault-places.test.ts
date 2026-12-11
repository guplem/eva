import { describe, expect, test } from "bun:test";
import { describeVaultPlaces, vaultPlacesPromptLine } from "../../../src/shared/vault-places.ts";

describe("vaultPlacesPromptLine", () => {
  test("a complete vault gets no line", () => {
    expect(vaultPlacesPromptLine([])).toBeNull();
  });

  test("names the missing places and the command that creates them", () => {
    expect(
      vaultPlacesPromptLine([
        { key: "projects", path: "Projects/", movable: false },
        { key: "cases", path: "Life/Cases/", movable: true },
      ]),
    ).toBe("[Vault places missing: Projects/, Life/Cases/. Run `eva vault-places create` when the person agrees.]");
  });
});

describe("describeVaultPlaces", () => {
  test("says what Eva created, and that the vault is complete", () => {
    expect(describeVaultPlaces({ created: ["Projects/AGENTS.md"], failed: [], missing: [] })).toBe(
      "Eva created Projects/AGENTS.md. The vault has every place that Eva needs.",
    );
  });

  test("names what Eva could not write, and what is still missing", () => {
    const text = describeVaultPlaces({
      created: [],
      failed: ["Projects/AGENTS.md"],
      missing: [{ key: "projects", path: "Projects/", movable: false }],
    });
    expect(text).toStartWith("Eva created no file. Eva could not write Projects/AGENTS.md");
    expect(text).toEndWith("Still missing: Projects/.");
  });
});
