import { describe, expect, test } from "bun:test";
import { describeVaultPlaces, vaultPlacesPromptLine, vaultPlacesSetupLines } from "../../../src/shared/vault-places.ts";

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

describe("vaultPlacesSetupLines", () => {
  test("a complete vault shows nothing", () => {
    expect(vaultPlacesSetupLines([])).toEqual([]);
  });

  test("names the places, and offers another location only for a movable one", () => {
    expect(
      vaultPlacesSetupLines([
        { key: "projects", path: "Projects/", movable: false },
        { key: "cases", path: "Life/Cases/", movable: true },
      ]),
    ).toEqual([
      "The vault lacks places that Eva needs: Projects/, Life/Cases/. They are essential: their pages stay empty without them.",
      "You can also choose another location for Life/Cases/ in Settings, Vault and sync, Where your notes live.",
    ]);
    expect(vaultPlacesSetupLines([{ key: "eva", path: ".eva/", movable: false }])).toHaveLength(1);
  });
});
