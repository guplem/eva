import { describe, expect, test } from "bun:test";
import { parseArguments } from "../../../../src/frontends/cli/arguments.ts";
import { runDoctor, type DoctorOptions } from "../../../../src/frontends/cli/doctor.ts";
import { type ProcessResult, type ProcessRunner } from "../../../../src/shared/process-runner.ts";

describe("parseArguments", () => {
  test("no command runs the core", () => {
    expect(parseArguments([])).toEqual({ command: "run", instance: undefined });
  });

  test("reads --instance anywhere, and the options of each command", () => {
    expect(parseArguments(["--instance", "ana", "status"])).toEqual({ command: "status", instance: "ana" });
    expect(
      parseArguments([
        "chat",
        "--project",
        "2025-03-02-1015-example-app",
        "--clone",
        "example-app-0",
        "--model",
        "haiku",
      ]),
    ).toEqual({
      command: "chat",
      instance: undefined,
      projectId: "2025-03-02-1015-example-app",
      clone: "example-app-0",
      model: "haiku",
    });
    expect(parseArguments(["projects", "photo", "booth"])).toEqual({
      command: "projects",
      instance: undefined,
      query: "photo booth",
    });
    expect(parseArguments(["service", "install"])).toEqual({ command: "service-install", instance: undefined });
    expect(parseArguments(["supervise", "--instance", "ana"])).toEqual({ command: "supervise", instance: "ana" });
    expect(parseArguments(["setup"])).toEqual({ command: "setup", instance: undefined, nonInteractive: false });
    expect(parseArguments(["setup", "--non-interactive", "--instance", "ana"])).toEqual({
      command: "setup",
      instance: "ana",
      nonInteractive: true,
    });
    expect(parseArguments(["doctor"])).toEqual({ command: "doctor", instance: undefined });
    expect(parseArguments(["work", "2025-03-02-1015-example-app", "fix", "the", "bug"])).toEqual({
      command: "work",
      instance: undefined,
      projectId: "2025-03-02-1015-example-app",
      request: "fix the bug",
    });
    expect(parseArguments(["work", "only-a-project"])).toMatchObject({ command: "usage-error" });
    expect(parseArguments(["chat", "--engine", "pi"])).toEqual({ command: "chat", instance: undefined, engine: "pi" });
    expect(parseArguments(["chat", "--engine", "codex"])).toMatchObject({ command: "usage-error" });
    expect(parseArguments(["update"])).toEqual({
      command: "update",
      instance: undefined,
      checkOnly: false,
      version: null,
    });
    expect(parseArguments(["update", "--check"])).toEqual({
      command: "update",
      instance: undefined,
      checkOnly: true,
      version: null,
    });
    expect(parseArguments(["update", "1.2.0"])).toEqual({
      command: "update",
      instance: undefined,
      checkOnly: false,
      version: "1.2.0",
    });
    expect(parseArguments(["update", "v1.2.0"])).toMatchObject({ version: "1.2.0" });
    expect(parseArguments(["update", "latest"])).toMatchObject({ command: "usage-error" });
    expect(parseArguments(["sync"])).toEqual({ command: "sync", instance: undefined });
    expect(parseArguments(["hub"])).toEqual({ command: "hub", instance: undefined });
    expect(parseArguments(["link"])).toEqual({ command: "link", instance: undefined });
    expect(parseArguments(["open"])).toEqual({ command: "open", instance: undefined });
    expect(parseArguments(["devices", "allow", "AB2C"])).toEqual({
      command: "devices-allow",
      instance: undefined,
      code: "AB2C",
    });
    expect(parseArguments(["devices", "allow"])).toMatchObject({ command: "usage-error" });
    expect(parseArguments(["devices"])).toMatchObject({ command: "usage-error" });
    expect(parseArguments(["settings"])).toEqual({ command: "settings", instance: undefined, action: "list" });
    expect(parseArguments(["settings", "get", "updates.frequency"])).toEqual({
      command: "settings",
      instance: undefined,
      action: "get",
      key: "updates.frequency",
    });
    expect(parseArguments(["settings", "set", "timeZone", "Europe/Madrid"])).toEqual({
      command: "settings",
      instance: undefined,
      action: "set",
      key: "timeZone",
      value: "Europe/Madrid",
    });
    expect(parseArguments(["settings", "set", "timeZone"])).toMatchObject({ command: "usage-error" });
    expect(parseArguments(["settings", "remove", "x"])).toMatchObject({ command: "usage-error" });
  });

  test("--model takes a tier, or its alias; the old default means the settings' model (#550)", () => {
    expect(parseArguments(["chat", "--model", "fast"])).toMatchObject({ command: "chat", model: "haiku" });
    expect(parseArguments(["chat", "--model", "Smart"])).toMatchObject({ command: "chat", model: "opus" });
    expect(parseArguments(["chat", "--model", "sonnet"])).toMatchObject({ command: "chat", model: "sonnet" });
    expect(parseArguments(["chat", "--model", "default"])).toEqual({ command: "chat", instance: undefined });
  });

  test("an unknown command or a bad option is a usage error", () => {
    expect(parseArguments(["fly"])).toMatchObject({ command: "usage-error" });
    expect(parseArguments(["chat", "--model", "giant"])).toMatchObject({ command: "usage-error" });
    expect(parseArguments(["--instance"])).toMatchObject({ command: "usage-error" });
    // An option that Eva does not know is never dropped without a word, such as the old --home.
    expect(parseArguments(["--home", "/h", "status"])).toMatchObject({
      command: "usage-error",
      message: "Unknown option --home.",
    });
    expect(parseArguments(["help"])).toEqual({ command: "help", instance: undefined });
  });
});

describe("runDoctor", () => {
  const doctorBasics = {
    standalone: false,
    platform: "win32",
    userName: "person",
    userHome: "/srv/person",
    defaultEngine: "claude-code",
    google: () => Promise.resolve(null),
  } as const satisfies Partial<DoctorOptions>;

  test("reports the Google state, which never fails the doctor", async () => {
    const runner: ProcessRunner = {
      run: () => Promise.resolve({ exitCode: 0, stdout: "1.0\n", stderr: "" }),
    };
    const report = async (google: DoctorOptions["google"]): Promise<{ healthy: boolean; text: string }> => {
      const lines: string[] = [];
      const healthy = await runDoctor({
        ...doctorBasics,
        runner,
        environment: {},
        write: (line) => lines.push(line),
        google,
      });
      return { healthy, text: lines.join("\n") };
    };
    expect((await report(() => Promise.resolve(null))).text).toContain("off     Google: not set up.");
    const works = await report(() =>
      Promise.resolve({ ok: true, detail: "The Google login of person@example.com works." }),
    );
    expect(works.text).toContain("ok      Google: The Google login of person@example.com works.");
    const broken = await report(() => Promise.resolve({ ok: false, detail: "Log in to Google again (step 4)." }));
    expect(broken).toEqual({
      healthy: true,
      text: expect.stringContaining("failed  Google: Log in to Google again (step 4).") as string,
    });
  });

  test("reports each tool, grouped by feature, and fails only on a missing required tool", async () => {
    const runner: ProcessRunner = {
      run: (command) => {
        const program = command[0] ?? "";
        const found: Record<string, string> = {
          git: "git version 2.50.0",
          bun: "1.4.2",
          claude: "2.1.286 (Claude Code)",
        };
        const result: ProcessResult =
          program in found
            ? { exitCode: 0, stdout: `${found[program] ?? ""}\n`, stderr: "" }
            : { exitCode: 1, stdout: "", stderr: "not found" };
        return program in found ? Promise.resolve(result) : Promise.reject(new Error("not found"));
      },
    };
    const lines: string[] = [];
    const healthy = await runDoctor({
      ...doctorBasics,
      runner,
      environment: { PATH: "/bin" },
      write: (line) => lines.push(line),
    });
    expect(healthy).toBe(true);
    expect(lines.join("\n")).toContain("ok      git: git version 2.50.0");
    expect(lines.join("\n")).toContain("missing gh");
    expect(lines.join("\n")).toContain("Optional:");
    // Each tool shows how to update it (lesson 94).
    expect(lines.join("\n")).toContain("ok      claude: 2.1.286 (Claude Code) (update: claude update)");
  });

  test("a missing required tool fails the check", async () => {
    const runner: ProcessRunner = { run: () => Promise.reject(new Error("not found")) };
    expect(await runDoctor({ ...doctorBasics, runner, environment: {}, write: () => undefined })).toBe(false);
  });

  test("the single executable carries its own Bun, so bun is not checked", async () => {
    const asked: string[] = [];
    const runner: ProcessRunner = {
      run: (command) => {
        asked.push(command[0] ?? "");
        return Promise.resolve({ exitCode: 0, stdout: "v1\n", stderr: "" });
      },
    };
    expect(
      await runDoctor({ ...doctorBasics, runner, environment: {}, write: () => undefined, standalone: true }),
    ).toBe(true);
    expect(asked).not.toContain("bun");
    expect(asked).toContain("git");
  });

  /** On Windows, cmd runs pi, so the program is the fourth word. */
  function finding(programs: readonly string[]): ProcessRunner {
    return {
      run: (command) =>
        programs.includes((command[0] === "cmd" ? command[3] : command[0]) ?? "")
          ? Promise.resolve({ exitCode: 0, stdout: "v1\n", stderr: "" })
          : Promise.reject(new Error("not found")),
    };
  }

  test("the default engine's program is required, and setup installs it", async () => {
    const lines: string[] = [];
    const runner = finding(["git", "bun"]);
    const write = (line: string): number => lines.push(line);
    expect(await runDoctor({ ...doctorBasics, runner, environment: {}, write, platform: "linux" })).toBe(false);
    expect(lines.join("\n")).toContain("missing claude (for the Claude Code engine): run `eva setup`");
    // Eva installs Tailscale herself, with no root.
    expect(lines.join("\n")).toContain(
      "missing tailscale (for opening Eva on your phone and other computers): run `eva setup`",
    );
    expect(lines.indexOf("Optional:")).toBeGreaterThan(lines.findIndex((line) => line.includes("missing claude")));
    expect(await runDoctor({ ...doctorBasics, runner, environment: {}, write, defaultEngine: "pi" })).toBe(false);
    const withPi = finding(["git", "bun", "pi"]);
    expect(await runDoctor({ ...doctorBasics, runner: withPi, environment: {}, write, defaultEngine: "pi" })).toBe(
      true,
    );
  });

  test("finds an engine in its installer's folder when the PATH lacks it", async () => {
    const lines: string[] = [];
    const runner = finding(["git", "bun", "/srv/person/.local/bin/claude"]);
    const write = (line: string): number => lines.push(line);
    expect(await runDoctor({ ...doctorBasics, runner, environment: {}, write, platform: "linux" })).toBe(true);
    expect(lines.join("\n")).toContain("ok      claude: v1");
  });

  test("on Linux, it reports whether the user's services run while the user is logged out", async () => {
    const asked: string[][] = [];
    const linger = (answer: string): ProcessRunner => ({
      run: (command) => {
        asked.push([...command]);
        return Promise.resolve({
          exitCode: 0,
          stdout: command[0] === "loginctl" ? `Linger=${answer}\n` : "v1\n",
          stderr: "",
        });
      },
    });
    const lines: string[] = [];
    const options = {
      ...doctorBasics,
      environment: {},
      write: (line: string) => lines.push(line),
      platform: "linux" as const,
    };
    expect(await runDoctor({ ...options, runner: linger("yes") })).toBe(true);
    expect(asked).toContainEqual(["loginctl", "show-user", "person", "--property=Linger"]);
    expect(lines.join("\n")).toContain("ok      linger");
    lines.length = 0;
    expect(await runDoctor({ ...options, runner: linger("no") })).toBe(true);
    expect(lines.join("\n")).toContain("loginctl enable-linger");
    asked.length = 0;
    await runDoctor({ ...doctorBasics, runner: linger("yes"), environment: {}, write: () => undefined });
    expect(asked.some((command) => command[0] === "loginctl")).toBe(false);
  });
});
