import { describe, expect, test } from "bun:test";
import {
  formatProjectId,
  parseProjectId,
  projectCreatedAt,
  projectSlug,
} from "../../../../src/core/projects/project-id.ts";
import { EvaError } from "../../../../src/shared/errors.ts";

describe("parseProjectId", () => {
  test("reads a full id to the minute", () => {
    expect(parseProjectId("2025-03-02-1015-example-app")).toEqual({
      id: "2025-03-02-1015-example-app",
      created: { year: 2025, month: 3, day: 2, hour: 10, minute: 15 },
      slug: "example-app",
    });
  });

  test("reads an id known only to the day, month or year", () => {
    expect(parseProjectId("2019-03-15-tool")?.created).toEqual({ year: 2019, month: 3, day: 15 });
    expect(parseProjectId("2019-03-tool")?.created).toEqual({ year: 2019, month: 3 });
    expect(parseProjectId("2019-tool")).toMatchObject({ created: { year: 2019 }, slug: "tool" });
  });

  test("keeps a slug that starts with digits", () => {
    expect(parseProjectId("2018-10-08-1223-4utumn")?.slug).toBe("4utumn");
  });

  test("rejects a folder that is not a project id", () => {
    for (const name of [
      "_inventory.csv",
      "P93-old-style-name",
      "2025-13-01-1015-bad-month",
      "2025-03-02-2460-bad-time",
      "2025-03-02-1015-Upper",
      "2025-03-02-1015-",
    ]) {
      expect(parseProjectId(name)).toBeNull();
    }
  });
});

describe("formatProjectId", () => {
  test("writes the creation time to the minute and the slug", () => {
    expect(formatProjectId("2026-10-13T15:42", "Wall-I Rewrite")).toBe("2026-10-13-1542-wall-i-rewrite");
  });

  test("turns any name into lowercase words joined by hyphens", () => {
    expect(formatProjectId("2026-01-05T09:07", "  Café: Ñoño & co.  ")).toBe("2026-01-05-0907-cafe-nono-co");
  });

  test("refuses a name with no letters or digits", () => {
    expect(() => formatProjectId("2026-01-05T09:07", "!!!")).toThrow("a to z");
    expect(() => formatProjectId("2026-01-05T09:07", "!!!")).toThrow(EvaError);
  });
});

describe("projectSlug", () => {
  test("is the name part of the id", () => {
    expect(projectSlug("Wall-I Rewrite")).toBe("wall-i-rewrite");
  });
});

describe("formatProjectId for a long name", () => {
  test("cuts the slug at a hyphen, so the folder and the repository name stay short", () => {
    const id = formatProjectId("2026-01-05T09:07", "word ".repeat(40));
    const slug = id.slice("2026-01-05-0907-".length);
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug).toMatch(/^word(-word)*$/);
    expect(formatProjectId("2026-01-05T09:07", "a".repeat(80))).toBe(`2026-01-05-0907-${"a".repeat(60)}`);
  });
});

describe("formatProjectId with an offset", () => {
  test("keeps only the wall clock digits of a created moment", () => {
    expect(formatProjectId("2026-10-13T15:42+02:00", "Example App")).toBe("2026-10-13-1542-example-app");
    expect(formatProjectId("2026-01-05T09:07-05:00", "Example App")).toBe("2026-01-05-0907-example-app");
  });
});

describe("projectCreatedAt", () => {
  test("writes the wall clock of the zone with its UTC offset at that moment", () => {
    expect(projectCreatedAt(new Date("2026-07-01T05:30:00Z"), "Europe/Madrid")).toBe("2026-07-01T07:30+02:00");
    expect(projectCreatedAt(new Date("2026-01-31T08:15:00Z"), "Europe/Madrid")).toBe("2026-01-31T09:15+01:00");
    expect(projectCreatedAt(new Date("2026-01-31T14:15:00Z"), "America/New_York")).toBe("2026-01-31T09:15-05:00");
    expect(projectCreatedAt(new Date("2026-01-31T03:30:00Z"), "Asia/Kathmandu")).toBe("2026-01-31T09:15+05:45");
  });

  test("writes +00:00, never Z, for a zone at UTC", () => {
    expect(projectCreatedAt(new Date("2026-07-01T00:05:59Z"), "UTC")).toBe("2026-07-01T00:05+00:00");
  });

  test("crosses the day line with the zone", () => {
    expect(projectCreatedAt(new Date("2026-07-01T23:30:00Z"), "Europe/Madrid")).toBe("2026-07-02T01:30+02:00");
  });
});
