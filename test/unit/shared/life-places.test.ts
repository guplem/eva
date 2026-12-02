import { describe, expect, test } from "bun:test";
import {
  cleanVaultPath,
  defaultLifePlaces,
  lifeKindPlacesOf,
  lifePlacesFrom,
  lifePlacesProblem,
  olderLifeKindPlaceOf,
} from "../../../src/shared/life-places.ts";

describe("life places (#1182)", () => {
  test("the defaults are the paths that Eva used before the setting", () => {
    expect(defaultLifePlaces.aboutMe).toBe("Life/About me.md");
    expect(defaultLifePlaces.cases).toBe("Life/Cases");
    expect(lifePlacesProblem(defaultLifePlaces)).toBeNull();
  });

  test("cleans a typed path and refuses a path that leaves the vault", () => {
    expect(cleanVaultPath(" Matters\\Open/ ")).toBe("Matters/Open");
    for (const bad of ["", "/abs", "C:/x", "../x", "a/../b", "a//b", "a/./b", "a./b", "a /b"])
      expect(cleanVaultPath(bad)).toBeNull();
  });

  test("keeps .eva and Projects fixed, and refuses a clash between places", () => {
    expect(lifePlacesProblem({ ...defaultLifePlaces, cases: "Projects/Cases" })).toContain(".eva, .git or Projects");
    expect(lifePlacesProblem({ ...defaultLifePlaces, cases: ".EVA/cases" })).toContain(".eva, .git or Projects");
    expect(lifePlacesProblem({ ...defaultLifePlaces, cases: ".git/cases" })).toContain(".eva, .git or Projects");
    expect(lifePlacesProblem({ ...defaultLifePlaces, aboutMe: ".eva/me.md" })).toContain(".eva, .git or Projects");
    expect(lifePlacesProblem({ ...defaultLifePlaces, aboutMe: "Life/Me.txt" })).toContain("Markdown");
    expect(lifePlacesProblem({ ...defaultLifePlaces, cases: "Life/People/Cases" })).toContain("inside");
    expect(lifePlacesProblem({ ...defaultLifePlaces, cases: "Life/people" })).toContain("same as");
    expect(lifePlacesProblem({ ...defaultLifePlaces, aboutMe: "Life/Cases/me.md" })).toContain("About me");
  });

  test("refuses the rules files as the About me note, and the older folder of another kind", () => {
    expect(lifePlacesProblem({ ...defaultLifePlaces, aboutMe: "AGENTS.md" })).toContain("AGENTS.md");
    expect(lifePlacesProblem({ ...defaultLifePlaces, aboutMe: "Life/readme.md" })).toContain("README.md");
    expect(lifePlacesProblem({ ...defaultLifePlaces, people: "Life/Objects" })).toContain("older folder");
  });

  test("refuses a change of letter case only", () => {
    expect(lifePlacesProblem({ ...defaultLifePlaces, cases: "life/cases" })).toContain("letter case");
  });

  test("a stored value that is bad or clashes falls back to the defaults", () => {
    expect(lifePlacesFrom(undefined)).toEqual(defaultLifePlaces);
    expect(lifePlacesFrom({ cases: "Matters" })).toEqual({ ...defaultLifePlaces, cases: "Matters" });
    expect(lifePlacesFrom({ cases: 3, people: "../x" })).toEqual(defaultLifePlaces);
    expect(lifePlacesFrom({ cases: "Projects/x" })).toEqual(defaultLifePlaces);
  });

  test("a moved kind keeps its main file and loses its older place", () => {
    const moved = { ...defaultLifePlaces, cases: "Matters", inventory: "Things" };
    expect(lifeKindPlacesOf(moved).cases).toEqual({ folder: "Matters", mainFile: "Case.md" });
    expect(olderLifeKindPlaceOf(defaultLifePlaces, "inventory")?.folder).toBe("Life/Objects");
    expect(olderLifeKindPlaceOf(moved, "inventory")).toBeUndefined();
  });
});
