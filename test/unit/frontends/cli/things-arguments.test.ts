import { describe, expect, test } from "bun:test";
import { parseArguments } from "../../../../src/frontends/cli/arguments.ts";
import { thingsActions, thingsUsageText } from "../../../../src/frontends/cli/things-arguments.ts";

describe("eva things (#1411)", () => {
  test("reads a subcommand, its words and its options, also after --instance", () => {
    const parsed = parseArguments([
      "--instance",
      "ana",
      "things",
      "edit",
      "Life/Things/Call the bank.thing.md",
      "--need",
      "At home",
      "--need",
      "No rain",
      "--description",
      "-h is a word here",
      "--json",
    ]);
    expect(parsed).toEqual({
      command: "things",
      instance: "ana",
      action: "edit",
      words: ["Life/Things/Call the bank.thing.md"],
      options: new Map([
        ["need", ["At home", "No rain"]],
        ["description", ["-h is a word here"]],
      ]),
      switches: new Set(["json"]),
      json: true,
      eva: false,
    });
  });

  test("reads a subcommand of two words", () => {
    const parsed = parseArguments(["things", "needs", "add", "No rain", "It", "does", "not", "rain."]);
    expect(parsed.command === "things" && [parsed.action, parsed.words]).toEqual([
      "needs add",
      ["No rain", "It", "does", "not", "rain."],
    ]);
    const session = parseArguments(["things", "session"]);
    expect(session.command === "things" && session.action).toBe("session");
  });

  test("shows its own help with no command, or with --help", () => {
    expect(parseArguments(["things"])).toEqual({ command: "help", instance: undefined, topic: "things" });
    expect(parseArguments(["things", "list", "--help"])).toEqual({
      command: "help",
      instance: undefined,
      topic: "things",
    });
  });

  test("refuses an unknown command, a missing word, and an option of another command", () => {
    for (const argv of [
      ["things", "fly"],
      ["things", "show"],
      ["things", "show", "a", "b"],
      ["things", "list", "--to", "Life"],
      ["things", "list", "--clear"],
      ["things", "add", "--name"],
      ["things", "needs", "edit", "No rain"],
    ])
      expect(parseArguments(argv).command).toBe("usage-error");
  });

  test("the help names every subcommand", () => {
    for (const spec of Object.values(thingsActions)) expect(thingsUsageText).toContain(spec.usage);
  });

  test("reads --instance and --json before the subcommand, and a duration of two words", () => {
    const parsed = parseArguments(["things", "--json", "--instance", "ana", "session", "start", "1h", "30m"]);
    expect(parsed.command === "things" && [parsed.instance, parsed.json, parsed.action, parsed.words]).toEqual([
      "ana",
      true,
      "session start",
      ["1h", "30m"],
    ]);
  });

  test("keeps -h as a word in the sentence of a Need", () => {
    const parsed = parseArguments(["things", "needs", "add", "Odd", "-h", "is", "a", "word"]);
    expect(parsed.command === "things" && parsed.words).toEqual(["Odd", "-h", "is", "a", "word"]);
  });

  test("refuses a name that only an object has, such as toString", () => {
    for (const name of ["toString", "constructor", "hasOwnProperty"]) {
      const parsed = parseArguments(["things", name]);
      expect(parsed.command === "usage-error" && parsed.message).toBe(`Unknown command things ${name}.`);
    }
  });

  test("a usage error keeps --json and the help of things", () => {
    const parsed = parseArguments(["things", "list", "--bogus", "--json"]);
    expect(parsed).toMatchObject({ command: "usage-error", json: true, help: thingsUsageText });
  });
});

describe("eva things --eva (#1417)", () => {
  test("reads --eva before or after the subcommand, and the fields of Eva's work", () => {
    const before = parseArguments(["things", "--eva", "list"]);
    expect(before.command === "things" && [before.action, before.eva]).toEqual(["list", true]);
    const after = parseArguments([
      "things",
      "add",
      "--name",
      "Mail",
      "--model",
      "haiku",
      "--enabled",
      "false",
      "--text",
      "Hi.",
      "--file",
      "Notes/a.md",
      "--eva",
    ]);
    expect(after.command === "things" && [after.eva, [...after.options.keys()]]).toEqual([
      true,
      ["name", "model", "enabled", "text", "file"],
    ]);
    const person = parseArguments(["things", "list"]);
    expect(person.command === "things" && person.eva).toBe(false);
  });

  test("the help names --eva and the fields of Eva's work", () => {
    for (const word of ["--eva", "--model", "--enabled", "--text", "--file"]) expect(thingsUsageText).toContain(word);
  });
});
