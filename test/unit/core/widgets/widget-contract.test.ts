import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  checkData,
  checkDataSchema,
  checkManifest,
  checkWidget,
} from "../../../../src/core/widgets/widget-contract.ts";

const manifest = {
  contract: 1,
  name: "Habits",
  size: "medium",
  inputs: [
    {
      id: "habits",
      type: "folder",
      label: "Habits folder",
      description: "One file for each habit.",
      why: "The widget shows and checks your habits.",
      required: true,
      access: "write",
      schema: "schemas/habits.json",
      files: "*.json",
    },
    {
      id: "place",
      type: "eva-location",
      label: "Location",
      description: "Your last location.",
      why: "The widget shows where you are.",
      required: false,
    },
  ],
  hosts: [{ url: "https://api.example.com", why: "The widget reads the weather." }],
};

function schema(properties: Record<string, unknown>, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties,
    ...extra,
  });
}

describe("checkManifest", () => {
  test("accepts a valid manifest", () => {
    const result = checkManifest(JSON.stringify(manifest));
    expect(result.problems).toEqual([]);
    expect(result.manifest?.inputs[0]?.id).toBe("habits");
  });

  test("refuses text that is not JSON", () => {
    expect(checkManifest("{").problems).toEqual(["eva-widget.json is not valid JSON."]);
  });

  test("refuses a contract that Eva does not know, and asks for an update", () => {
    const result = checkManifest(JSON.stringify({ ...manifest, contract: 8 }));
    expect(result.manifest).toBeNull();
    expect(result.problems).toEqual(["This widget follows contract 8. Update Eva to use this widget."]);
    expect(result.newerContract).toBe(true);
    expect(checkWidget(() => JSON.stringify({ ...manifest, contract: 8 })).newerContract).toBe(true);
  });

  test("accepts contract 2, with its sizes and its inputs of Eva's data", () => {
    const calendar = {
      id: "calendar",
      type: "eva-google-calendar",
      access: "read",
      label: "Calendar",
      description: "Your Google Calendar.",
      why: "The widget shows your events.",
      required: true,
    };
    const cases = {
      id: "cases",
      type: "eva-cases",
      label: "Cases",
      description: "Your open cases.",
      why: "The widget shows the next step of each case.",
      required: false,
    };
    for (const size of ["tall", "xlarge"] as const) {
      const result = checkManifest(
        JSON.stringify({ ...manifest, contract: 2, size, inputs: [...manifest.inputs, calendar, cases] }),
      );
      expect(result.problems).toEqual([]);
      expect(result.manifest?.size).toBe(size);
    }
    const write = { ...calendar, access: "write" };
    expect(checkManifest(JSON.stringify({ ...manifest, contract: 2, inputs: [write] })).problems).toEqual([]);
  });

  test("keeps the rules of each new input of contract 2", () => {
    const calendar = {
      id: "calendar",
      type: "eva-google-calendar",
      access: "read",
      label: "Calendar",
      description: "Your Google Calendar.",
      why: "The widget shows your events.",
      required: true,
    };
    const cases = { ...calendar, id: "cases", type: "eva-cases" };
    const { access: _access, ...noAccess } = calendar;
    const fails = (input: object): boolean =>
      checkManifest(JSON.stringify({ ...manifest, contract: 2, inputs: [input] })).problems.length > 0;
    expect(fails(noAccess)).toBe(true);
    expect(fails({ ...calendar, default: "x" })).toBe(true);
    expect(fails({ ...calendar, schema: "schemas/calendar.json" })).toBe(true);
    expect(fails(cases)).toBe(true);
    const { access: _caseAccess, ...readCases } = cases;
    expect(fails(readCases)).toBe(false);
    expect(fails({ ...readCases, default: true })).toBe(true);
  });

  test("accepts contract 3, with its asks and the header size", () => {
    const asks = [
      { type: "chat", why: "Starts a chat about a habit." },
      { type: "open", why: "Opens the habit's file." },
    ] as const;
    const result = checkManifest(JSON.stringify({ ...manifest, contract: 3, size: "header", asks }));
    expect(result.problems).toEqual([]);
    expect(result.manifest?.size).toBe("header");
    expect(result.manifest?.asks).toEqual(asks);
    // With no key, the manifest asks for nothing.
    expect(checkManifest(JSON.stringify({ ...manifest, contract: 3 })).manifest?.asks).toEqual([]);
  });

  test("keeps the rules of the asks of contract 3", () => {
    const fails = (asks: unknown): boolean =>
      checkManifest(JSON.stringify({ ...manifest, contract: 3, asks })).problems.length > 0;
    expect(fails([{ type: "send", why: "x" }])).toBe(true);
    expect(fails([{ type: "chat" }])).toBe(true);
    expect(fails([{ type: "chat", why: "" }])).toBe(true);
    expect(fails([{ type: "chat", why: "x", text: "y" }])).toBe(true);
    expect(
      fails([
        { type: "chat", why: "x" },
        { type: "chat", why: "y" },
      ]),
    ).toBe(true);
    // Contract 2 has no asks and no header size.
    expect(checkManifest(JSON.stringify({ ...manifest, contract: 2, asks: [] })).problems.length).toBeGreaterThan(0);
    expect(checkManifest(JSON.stringify({ ...manifest, contract: 2, size: "header" })).problems.length).toBeGreaterThan(
      0,
    );
  });

  test("accepts contract 4, with the Google Tasks input, and keeps everything of contract 3", () => {
    const tasks = {
      id: "tasks",
      type: "eva-google-tasks",
      access: "read",
      label: "Tasks",
      description: "Your Google Tasks.",
      why: "The widget shows the tasks with a due day next to your events.",
      required: false,
    } as const;
    const asks = [{ type: "open", why: "Opens a case." }];
    const result = checkManifest(
      JSON.stringify({ ...manifest, contract: 4, size: "header", asks, inputs: [...manifest.inputs, tasks] }),
    );
    expect(result.problems).toEqual([]);
    expect(result.manifest?.inputs.at(-1)).toEqual(tasks);
  });

  test("accepts contract 5, the calendar writes, with the manifest of contract 4 (#974)", async () => {
    const calendar = {
      id: "calendar",
      type: "eva-google-calendar",
      access: "write",
      label: "Calendar",
      description: "Your Google Calendar.",
      why: "The widget adds the events that you create.",
      required: true,
    } as const;
    const result = checkManifest(JSON.stringify({ ...manifest, contract: 5, inputs: [...manifest.inputs, calendar] }));
    expect(result.problems).toEqual([]);
    expect(result.manifest?.inputs.at(-1)).toEqual(calendar);
    // Contract 5 adds only contract paths: its manifest rules are those of contract 4.
    const rules = async (contract: number): Promise<unknown> => {
      const text = await Bun.file(
        join(import.meta.dir, `../../../../docs/widgets/manifest-v${String(contract)}.json`),
      ).text();
      const { $id: _id, title: _title, properties, ...rest } = JSON.parse(text) as Record<string, unknown>;
      const { contract: _contract, ...others } = properties as Record<string, unknown>;
      return { ...rest, properties: others };
    };
    expect(await rules(5)).toEqual(await rules(4));
  });

  test("accepts contract 6, with the task app input, and keeps everything of contract 5 (#1144)", () => {
    const taskApp = {
      id: "taskApp",
      type: "eva-task-app",
      label: "Task app",
      description: "The tasks of your task app.",
      why: "The widget shows what you have to do today.",
      required: false,
    } as const;
    const result = checkManifest(JSON.stringify({ ...manifest, contract: 6, inputs: [...manifest.inputs, taskApp] }));
    expect(result.problems).toEqual([]);
    expect(result.manifest?.inputs.at(-1)).toEqual(taskApp);
  });

  test("keeps the rules of the task app input, and keeps it out of contract 5", () => {
    const taskApp = {
      id: "taskApp",
      type: "eva-task-app",
      label: "Task app",
      description: "The tasks of your task app.",
      why: "The widget shows your tasks.",
      required: true,
    };
    const fails = (input: object, contract = 6): boolean =>
      checkManifest(JSON.stringify({ ...manifest, contract, inputs: [input] })).problems.length > 0;
    expect(fails(taskApp)).toBe(false);
    // Eva serves only a read, and the command, not the widget, decides what comes.
    expect(fails({ ...taskApp, access: "read" })).toBe(true);
    expect(fails({ ...taskApp, default: "x" })).toBe(true);
    expect(fails({ ...taskApp, schema: "schemas/tasks.json" })).toBe(true);
    expect(fails(taskApp, 5)).toBe(true);
  });

  test("contract 7 drops the task app input and keeps the rules of contract 5 (#1420)", async () => {
    const taskApp = {
      id: "taskApp",
      type: "eva-task-app",
      label: "Task app",
      description: "The tasks of your task app.",
      why: "The widget shows your tasks.",
      required: false,
    };
    expect(checkManifest(JSON.stringify({ ...manifest, contract: 7 })).problems).toEqual([]);
    expect(checkManifest(JSON.stringify({ ...manifest, contract: 7, inputs: [taskApp] })).problems).not.toEqual([]);
    const rules = async (contract: number): Promise<unknown> => {
      const text = await Bun.file(
        join(import.meta.dir, `../../../../docs/widgets/manifest-v${String(contract)}.json`),
      ).text();
      const { $id: _id, title: _title, properties, ...rest } = JSON.parse(text) as Record<string, unknown>;
      const { contract: _contract, ...others } = properties as Record<string, unknown>;
      return { ...rest, properties: others };
    };
    expect(await rules(7)).toEqual(await rules(5));
  });

  test("keeps the rules of the Google Tasks input, and keeps it out of contract 3", () => {
    const tasks = {
      id: "tasks",
      type: "eva-google-tasks",
      access: "read",
      label: "Tasks",
      description: "Your Google Tasks.",
      why: "The widget shows your tasks.",
      required: true,
    };
    const fails = (input: object, contract = 4): boolean =>
      checkManifest(JSON.stringify({ ...manifest, contract, inputs: [input] })).problems.length > 0;
    const { access: _access, ...noAccess } = tasks;
    expect(fails(tasks)).toBe(false);
    expect(fails({ ...tasks, access: "write" })).toBe(false);
    expect(fails(noAccess)).toBe(true);
    expect(fails({ ...tasks, default: "x" })).toBe(true);
    expect(fails({ ...tasks, schema: "schemas/tasks.json" })).toBe(true);
    expect(fails(tasks, 3)).toBe(true);
  });

  test("keeps contract 1 as it was: no new size and no new input type", () => {
    expect(checkManifest(JSON.stringify({ ...manifest, size: "tall" })).problems.length).toBeGreaterThan(0);
    const cases = {
      id: "cases",
      type: "eva-cases",
      label: "Cases",
      description: "Your open cases.",
      why: "The widget shows them.",
      required: false,
    };
    expect(checkManifest(JSON.stringify({ ...manifest, inputs: [cases] })).problems.length).toBeGreaterThan(0);
  });

  test("a contract below 1 is a mistake of the manifest, not a newer widget", () => {
    const result = checkManifest(JSON.stringify({ ...manifest, contract: 0 }));
    expect(result.problems).toEqual(["eva-widget.json has the contract 0, which does not exist. Use 1."]);
    expect(result.newerContract).toBeUndefined();
  });

  test("refuses a manifest with no contract", () => {
    const { contract: _contract, ...rest } = manifest;
    expect(checkManifest(JSON.stringify(rest)).problems).toEqual(["eva-widget.json has no contract number."]);
  });

  test("names the key that fails", () => {
    const problems = checkManifest(JSON.stringify({ ...manifest, size: "huge", colour: "red" })).problems;
    expect(problems.some((problem) => problem.includes("/size"))).toBe(true);
    expect(problems.some((problem) => problem.includes("colour"))).toBe(true);
  });

  test("needs access for a folder, and a schema for a write", () => {
    const [folder] = manifest.inputs;
    const withoutSchema = { ...folder, schema: undefined };
    const problems = checkManifest(JSON.stringify({ ...manifest, inputs: [withoutSchema] })).problems;
    expect(problems.some((problem) => problem.includes("schema"))).toBe(true);
  });

  test("refuses a host that is not https", () => {
    const problems = checkManifest(
      JSON.stringify({ ...manifest, hosts: [{ url: "http://api.example.com", why: "x" }] }),
    ).problems;
    expect(problems.some((problem) => problem.includes("/hosts/0/url"))).toBe(true);
  });
});

describe("checkDataSchema", () => {
  test("accepts camelCase full words", () => {
    expect(
      checkDataSchema(
        "schemas/habits.json",
        schema({
          name: { type: "string" },
          durationMinutes: { type: "number" },
          location: { type: "object", properties: { latitude: { type: "number" }, longitude: { type: "number" } } },
          checks: {
            type: "array",
            items: { type: "object", properties: { date: { type: "string", format: "date" } } },
          },
        }),
      ),
    ).toEqual([]);
  });

  test("names an abbreviation", () => {
    expect(checkDataSchema("schemas/a.json", schema({ loc: { type: "string" } }))).toEqual([
      'schemas/a.json: the field name "loc" breaks the naming rules (camelCase, full English words, no abbreviation).',
    ]);
  });

  test("names a field that is not camelCase, at any depth", () => {
    const text = schema({
      checks: { type: "array", items: { type: "object", properties: { my_field: { type: "string" } } } },
    });
    expect(checkDataSchema("schemas/a.json", text)).toEqual([
      'schemas/a.json: the field name "my_field" breaks the naming rules (camelCase, full English words, no abbreviation).',
    ]);
  });

  test("names an abbreviation inside a camelCase name", () => {
    expect(checkDataSchema("schemas/a.json", schema({ maxTemp: { type: "number" } }))[0]).toContain('"maxTemp"');
    expect(checkDataSchema("schemas/a.json", schema({ maxTemperature: { type: "number" } }))).toEqual([]);
  });

  test("refuses a closed object at any level", () => {
    const text = schema(
      { note: { type: "object", properties: { text: { type: "string" } }, additionalProperties: false } },
      {},
    );
    expect(checkDataSchema("schemas/a.json", text)).toEqual([
      "schemas/a.json: /properties/note closes the object (additionalProperties: false), so another widget cannot add its fields.",
    ]);
  });

  test("refuses a schema that is not an object schema of draft 2020-12", () => {
    const problems = checkDataSchema("schemas/a.json", JSON.stringify({ type: "array" }));
    expect(problems.length).toBeGreaterThan(0);
  });

  test("refuses text that is not JSON", () => {
    expect(checkDataSchema("schemas/a.json", "nope")).toEqual(["schemas/a.json is not valid JSON."]);
  });

  test("refuses a schema that a validator cannot compile", () => {
    const problems = checkDataSchema("schemas/a.json", schema({ name: { type: "text" } }));
    expect(problems[0]).toContain("schemas/a.json is not a valid JSON Schema");
  });
});

describe("checkWidget", () => {
  const habits = schema({ name: { type: "string" } });

  test("checks the manifest and each schema that it names", () => {
    const files: Record<string, string> = {
      "eva-widget.json": JSON.stringify(manifest),
      "schemas/habits.json": habits,
    };
    expect(checkWidget((path) => files[path] ?? null)).toEqual({ manifest: [], schemas: [] });
  });

  test("names a missing schema file", () => {
    const files: Record<string, string> = { "eva-widget.json": JSON.stringify(manifest) };
    expect(checkWidget((path) => files[path] ?? null).schemas).toEqual([
      "schemas/habits.json is missing. The input habits names it.",
    ]);
  });

  test("names a missing manifest", () => {
    expect(checkWidget(() => null)).toEqual({ manifest: ["eva-widget.json is missing."], schemas: [] });
  });

  test("names a schema field that fails", () => {
    const files: Record<string, string> = {
      "eva-widget.json": JSON.stringify(manifest),
      "schemas/habits.json": schema({ qty: { type: "number" } }),
    };
    expect(checkWidget((path) => files[path] ?? null).schemas[0]).toContain('"qty"');
  });
});

describe("checkData", () => {
  const habit = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    required: ["name", "checks"],
    properties: {
      name: { type: "string" },
      checks: {
        type: "array",
        items: { type: "object", required: ["date"], properties: { date: { type: "string", format: "date" } } },
      },
    },
  };

  test("passes a file that fits, with fields of another widget", () => {
    expect(checkData({ name: "Walk", checks: [{ date: "2026-01-01" }], place: "Park" }, habit)).toEqual([]);
  });

  test("says which field is missing or wrong", () => {
    expect(checkData({ checks: [{ date: "yesterday" }] }, habit)).toEqual([
      'the field "name" is missing',
      'the field "checks.0.date" must match format "date"',
    ]);
    expect(checkData([], habit)).toEqual(["the file must be object"]);
  });

  test("passes any file for a schema that does not compile", () => {
    expect(checkData({}, { type: "object", properties: { name: { type: "nothing" } } })).toEqual([]);
    expect(checkData({}, null)).toEqual([]);
  });
});

describe("the meta-schemas", () => {
  test("each contract keeps the data rules of contract 1, so a data schema passes or fails the same", async () => {
    const rules = async (contract: number): Promise<unknown> => {
      const text = await Bun.file(
        join(import.meta.dir, `../../../../docs/widgets/meta-schema-v${String(contract)}.json`),
      ).text();
      const {
        $id: _id,
        title: _title,
        description: _description,
        ...rest
      } = JSON.parse(text) as Record<string, unknown>;
      return rest;
    };
    expect(await rules(2)).toEqual(await rules(1));
    expect(await rules(3)).toEqual(await rules(1));
    expect(await rules(4)).toEqual(await rules(1));
    expect(await rules(5)).toEqual(await rules(1));
    expect(await rules(6)).toEqual(await rules(1));
    expect(await rules(7)).toEqual(await rules(1));
  });
});
