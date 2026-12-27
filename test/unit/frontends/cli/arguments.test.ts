import { describe, expect, test } from "bun:test";
import { cliCommands, parseArguments, usageText } from "../../../../src/frontends/cli/arguments.ts";

/** The command phrases of the usage text: the words before the first placeholder or description. */
function usagePhrases(): string[] {
  const section = usageText.slice(usageText.indexOf("Commands:"));
  return section
    .split("\n")
    .flatMap((line) => /^ {2}([a-z][a-z-]*(?: [a-z]+)*)/.exec(line)?.[1] ?? [])
    .sort();
}

describe("vault-upgrade", () => {
  test("takes one of its four steps (#773)", () => {
    expect(parseArguments(["vault-upgrade", "finish"])).toEqual({
      command: "vault-upgrade",
      instance: undefined,
      action: "finish",
    });
    expect(parseArguments(["vault-upgrade"]).command).toBe("usage-error");
    expect(parseArguments(["vault-upgrade", "later"]).command).toBe("usage-error");
  });
});

describe("vault-places", () => {
  test("takes only create (#1183)", () => {
    expect(parseArguments(["vault-places", "create"])).toEqual({ command: "vault-places", instance: undefined });
    expect(parseArguments(["vault-places"]).command).toBe("usage-error");
    expect(parseArguments(["vault-places", "list"]).command).toBe("usage-error");
  });
});

describe("help and version flags", () => {
  test.each([["--help"], ["-h"]])("%s shows the help, like the word help (#1067)", (flag) => {
    expect(parseArguments([flag])).toEqual({ command: "help", instance: undefined });
    expect(parseArguments(["chat", flag])).toEqual({ command: "help", instance: undefined });
    expect(parseArguments(["--instance", "work", flag])).toEqual({ command: "help", instance: "work" });
  });

  test.each([["--version"], ["-v"]])("%s shows the version, like the word version (#1067)", (flag) => {
    expect(parseArguments([flag])).toEqual({ command: "version", instance: undefined });
    expect(parseArguments([flag, "--instance", "work"])).toEqual({ command: "version", instance: "work" });
  });
});

describe("a short flag in free text", () => {
  // A request or a value can hold the word `-v` or `-h` (#1079).
  test("stays a word of the request of work", () => {
    expect(parseArguments(["work", "example-app", "add", "a", "-v", "flag"])).toEqual({
      command: "work",
      instance: undefined,
      projectId: "example-app",
      request: "add a -v flag",
    });
  });

  test("stays a word of a setting's value and of a project search", () => {
    expect(parseArguments(["settings", "set", "some.key", "-h"])).toMatchObject({ command: "settings", value: "-h" });
    expect(parseArguments(["projects", "cli", "-v"])).toMatchObject({ command: "projects", query: "cli -v" });
  });

  test("is still a flag before the free text starts", () => {
    expect(parseArguments(["projects", "-h"]).command).toBe("help");
    expect(parseArguments(["projects", "-v"]).command).toBe("version");
    expect(parseArguments(["settings", "-h"]).command).toBe("help");
    expect(parseArguments(["settings", "get", "-h"]).command).toBe("help");
    expect(parseArguments(["settings", "set", "-h"]).command).toBe("help");
    expect(parseArguments(["work", "-h"]).command).toBe("help");
  });

  test("the long flags still show the help and the version there", () => {
    expect(parseArguments(["work", "example-app", "--help"]).command).toBe("help");
    expect(parseArguments(["projects", "--version"]).command).toBe("version");
  });
});

describe("options and words that a command does not use (#1518)", () => {
  const message = (argv: readonly string[]): string | null => {
    const parsed = parseArguments(argv);
    return parsed.command === "usage-error" ? parsed.message : null;
  };

  test("a command refuses an option of another command", () => {
    expect(message(["hub", "--check"])).toBe("eva hub does not use --check.");
    expect(message(["sync", "--check"])).toBe("eva sync does not use --check.");
    expect(message(["--check"])).toBe("eva does not use --check without a command.");
    expect(message(["update", "--model", "fast"])).toBe("eva update does not use --model.");
    expect(message(["chat", "--non-interactive"])).toBe("eva chat does not use --non-interactive.");
    expect(message(["setup", "--check"])).toBe("eva setup does not use --check.");
    expect(message(["vault-upgrade", "undo", "--check"])).toBe("eva vault-upgrade does not use --check.");
    expect(message(["work", "example-app", "fix", "it", "--check"])).toBe(
      "eva work does not use --check. Put the request in quotes.",
    );
  });

  test("a command that takes no words refuses one", () => {
    expect(message(["status", "foo"])).toBe("eva status does not use the word foo.");
    expect(message(["chat", "hello", "there"])).toBe("eva chat does not use the word hello.");
    expect(message(["setup", "now"])).toBe("eva setup does not use the word now.");
    expect(message(["service", "install", "now"])).toBe("Use: eva service install");
  });

  test("an option that needs another one, or excludes a word, is refused without it", () => {
    expect(message(["chat", "--clone", "clone-0"])).toBe("--clone needs --project.");
    expect(message(["update", "1.2.0", "--check"])).toBe("Use: eva update [version], or eva update --check");
  });

  test("help shows the help, also with the name of a command", () => {
    expect(parseArguments(["help", "chat"]).command).toBe("help");
  });

  test("each command still takes its own options, and --instance", () => {
    for (const argv of [
      ["setup", "--non-interactive"],
      ["update", "--check"],
      ["chat", "--project", "p", "--clone", "c", "--model", "fast", "--engine", "pi"],
      ["supervise"],
      [],
    ])
      expect(message([...argv, "--instance", "ana"])).toBeNull();
  });

  test("help and version win over an option that the command does not use", () => {
    expect(parseArguments(["hub", "--check", "--help"]).command).toBe("help");
    expect(parseArguments(["status", "foo", "--version"]).command).toBe("version");
  });

  test("an unknown command is named before its options", () => {
    expect(message(["hubb", "--check"])).toBe("Unknown command hubb.");
  });
});

describe("cliCommands", () => {
  test("lists each command of the usage text, and no other", () => {
    expect([...cliCommands].sort()).toEqual(usagePhrases());
  });

  // A command takes no value, one value, two values such as `work <project> <request>`, or a version.
  const valueShapes = [[], ["value"], ["value", "more"], ["1.2.0"]];

  test.each(cliCommands)("%s parses to a command", (phrase) => {
    const words = phrase.split(" ");
    const parses = valueShapes.some((values) => parseArguments([...words, ...values]).command !== "usage-error");
    expect(parses).toBe(true);
  });
});

describe("shell-sandbox, the internal wrapper of a pi Project chat's shell (#759)", () => {
  test("takes the model's command as it is, even when it looks like an option or a word of help", () => {
    for (const command of ["-v", "--help", "--instance x", "help", "a 'b' \"c\" $(d) `e`", ""])
      expect(parseArguments(["shell-sandbox", "/srv/eva/wall.json", "/srv/vault/clone", command])).toEqual({
        command: "shell-sandbox",
        wallFile: "/srv/eva/wall.json",
        folder: "/srv/vault/clone",
        shellCommand: command,
      });
  });

  test("needs exactly a wall file, a folder and a command", () => {
    expect(parseArguments(["shell-sandbox"]).command).toBe("usage-error");
    expect(parseArguments(["shell-sandbox", "/srv/eva/wall.json"]).command).toBe("usage-error");
    expect(parseArguments(["shell-sandbox", "/srv/eva/wall.json", "ls"]).command).toBe("usage-error");
    expect(parseArguments(["shell-sandbox", "/srv/eva/wall.json", "/srv/c", "ls", "extra"]).command).toBe(
      "usage-error",
    );
  });

  test("a person never types it, so the help does not show it", () => {
    expect(usageText).not.toContain("shell-sandbox");
    expect(cliCommands).not.toContain("shell-sandbox");
  });
});
