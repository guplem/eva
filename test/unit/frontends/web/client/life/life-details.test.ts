import { describe, expect, test } from "bun:test";
import type { LifeEntity } from "../../../../../../src/frontends/web/client/api/api.ts";
import { bodyWithoutTitle, lifeHeader } from "../../../../../../src/frontends/web/client/life/life-details.ts";

const now = new Date(2026, 10, 11, 12, 0);

describe("bodyWithoutTitle", () => {
  test("drops a first heading that repeats the title", () => {
    expect(bodyWithoutTitle("\n# Phone repair\n\n- A line\n", "Phone repair")).toBe("- A line\n");
    expect(bodyWithoutTitle("# Other\n\nText", "Phone repair")).toBe("# Other\n\nText");
    expect(bodyWithoutTitle("Text", "Text")).toBe("Text");
  });
});

describe("lifeHeader", () => {
  const pet = (fields: Record<string, unknown>): LifeEntity => ({
    kind: "pets",
    id: "Luna",
    folder: "Life/Pets/Luna",
    path: "Life/Pets/Luna/Main.md",
    title: "Luna",
    summary: null,
    aliases: [],
    tags: [],
    fields,
    warnings: [],
  });

  test("a pet with no species and no breed has no sub line", () => {
    expect(lifeHeader(pet({ species: "dog", breed: "Beagle" }), now)).toEqual({ title: "Luna", sub: "Dog · Beagle" });
    expect(lifeHeader(pet({}), now)).toEqual({ title: "Luna", sub: null });
  });
});
