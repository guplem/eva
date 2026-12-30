import { describe, expect, test } from "bun:test";
import {
  answeredModel,
  commandFailure,
  answerFiles,
  sentFiles,
  isPreviewedImage,
  wholeMessages,
  engineLock,
  composerPlaceholder,
  counted,
  effortLabel,
  elapsedText,
  turnStartTime,
  engineLabel,
  foldSteps,
  followsBottom,
  inputFields,
  liveFace,
  missingDetail,
  stepState,
  modelLabel,
  modelNote,
  keptPending,
  restoredText,
  runningUntil,
  isWorking,
  shownOutbox,
  deliveryState,
  deliveryWords,
  heldSteps,
  sendsOnEnter,
  sentTurnCount,
  undoQuestion,
  stepIcon,
  stepHasPill,
  snapsToBottom,
  stepOrigin,
  stepParts,
  turnEndNotice,
  senderName,
  runningMessages,
  notInTurn,
  newMessageId,
  explainBody,
  explanationRows,
} from "../../../../../../src/frontends/web/client/sessions/conversation-parts.ts";
import type { TurnStep } from "../../../../../../src/shared/turn-steps.ts";

function step(kind: TurnStep["kind"], text: string, isError = false): TurnStep {
  return { kind, text, isError, id: null };
}

describe("foldSteps", () => {
  test("lists every step but the last message when it ends the steps, and keeps it for the bubble", () => {
    const steps = [step("message", "first"), step("tool", "Read a.md"), step("message", "last")];
    const { listed, lastMessage } = foldSteps(steps);
    expect(listed.map((each) => each.text)).toEqual(["first", "Read a.md"]);
    expect(lastMessage?.text).toBe("last");
  });

  test("also lists the last message in its place when steps come after it", () => {
    const steps = [step("message", "first"), step("tool", "Read a.md"), step("message", "last"), step("command", "ls")];
    const { listed, lastMessage } = foldSteps(steps);
    expect(listed.map((each) => each.text)).toEqual(["first", "Read a.md", "last", "ls"]);
    expect(lastMessage?.text).toBe("last");
  });

  test("lists every step when the turn has no message yet", () => {
    const { listed, lastMessage } = foldSteps([step("task", "Search")]);
    expect(listed).toHaveLength(1);
    expect(lastMessage).toBeUndefined();
  });
});

describe("stepIcon", () => {
  test("gives each kind its own icon, and a failed step the cross", () => {
    expect(stepIcon(step("message", "a"))).toBe("eve");
    expect(stepIcon(step("command", "ls"))).toBe("term");
    expect(stepIcon(step("tool", "Read"))).toBe("bolt");
    expect(stepIcon(step("task", "Search"))).toBe("sync");
    expect(stepIcon(step("command", "ls", true))).toBe("x");
  });
});

describe("stepHasPill", () => {
  test("gives a pill to each step but a message, whose text reads as the agent's own words", () => {
    expect(stepHasPill(step("message", "Let me look."))).toBe(false);
    expect(stepHasPill(step("command", "ls"))).toBe(true);
    expect(stepHasPill(step("tool", "Read a.md"))).toBe(true);
    expect(stepHasPill(step("task", "Search"))).toBe(true);
  });
});

describe("stepParts", () => {
  test("splits a tool step into the tool as the action and its target as the detail", () => {
    expect(stepParts(step("tool", "Read /demo-vault/Life/Notes.md"))).toEqual({
      action: "Read",
      detail: "/demo-vault/Life/Notes.md",
    });
    expect(stepParts(step("tool", "Skill eva:about-me"))).toEqual({ action: "Skill", detail: "eva:about-me" });
  });

  test("shows only the tool part of an MCP name", () => {
    expect(stepParts(step("tool", 'mcp__demo__list_notes {"limit":5}'))).toEqual({
      action: "list_notes",
      detail: '{"limit":5}',
    });
  });

  test("names a stored tool step without a name, a command, a message and a task by their kind", () => {
    expect(stepParts(step("tool", '{"skill":"eva:about-me"}'))).toEqual({
      action: "Tool",
      detail: '{"skill":"eva:about-me"}',
    });
    expect(stepParts(step("tool", "TodoWrite"))).toEqual({ action: "TodoWrite", detail: "" });
    expect(stepParts(step("command", "git status"))).toEqual({ action: "Command", detail: "git status" });
    expect(stepParts(step("message", "Let me look."))).toEqual({ action: "Message", detail: "Let me look." });
    expect(stepParts(step("task", "Search the notes"))).toEqual({ action: "Task", detail: "Search the notes" });
  });

  test("hides the file markers of a message, also one that the 200-character cut left open", () => {
    expect(stepParts(step("message", "Here it is.\n[[attach: .eva/scratch/example-app.zip]]"))).toEqual({
      action: "Message",
      detail: "Here it is.",
    });
    expect(stepParts(step("message", "Here it is.\n[[attach: .eva/scratch/exa…"))).toEqual({
      action: "Message",
      detail: "Here it is.",
    });
  });
});

describe("wholeMessages", () => {
  const cut = (text: string): string => `${text.slice(0, 199)}…`;
  const long = `${"a".repeat(150)}\n\n${"b".repeat(150)}`;

  test("gives a cut message its whole text from the answer, line breaks too", () => {
    const steps = [step("message", cut(long)), step("command", "ls"), step("message", "Done.")];
    const shown = wholeMessages(steps, `${long}\n\nDone.`);
    expect(shown.map((each) => each.text)).toEqual([long, "ls", "Done."]);
  });

  test("finds the messages after the earlier ones that the steps no longer keep", () => {
    const steps = [step("message", cut(long)), step("message", "short one"), step("message", "Done.")];
    const shown = wholeMessages(steps, `Not kept.\n\n${long}\n\nshort one\n\nDone.`);
    expect(shown.map((each) => each.text)).toEqual([long, "short one", "Done."]);
  });

  test("does not cut a long message where a later short message repeats its words", () => {
    const withDone = `${"a".repeat(250)}\n\nDone.\n\nMore after that.`;
    const steps = [step("message", cut(withDone)), step("message", "Done.")];
    const shown = wholeMessages(steps, `${withDone}\n\nDone.`);
    expect(shown.map((each) => each.text)).toEqual([withDone, "Done."]);
  });

  test("keeps the steps as they are when the answer does not hold them", () => {
    const steps = [step("message", cut(long)), step("message", "Done.")];
    expect(wholeMessages(steps, "Something else.")).toBe(steps);
  });
});

describe("answerFiles", () => {
  test("lists each file of the whole answer once, with its name, attach first", () => {
    const answer =
      "First.\n[[offer: Methods/Plan.md]]\n\nThen.\n[[attach: .eva/scratch/example-app.zip]]\n[[attach: Methods/Plan.md]]";
    expect(answerFiles(answer)).toEqual([
      { path: ".eva/scratch/example-app.zip", name: "example-app.zip" },
      { path: "Methods/Plan.md", name: "Plan.md" },
    ]);
  });

  test("names a file of a Windows path by its last part", () => {
    expect(answerFiles("[[attach: .eva\\scratch\\report.pdf]]")).toEqual([
      { path: ".eva\\scratch\\report.pdf", name: "report.pdf" },
    ]);
  });

  test("gives no file for a marker in a code fence", () => {
    expect(answerFiles("```\n[[attach: a.md]]\n```")).toEqual([]);
  });
});

describe("sentFiles", () => {
  test("gives the text without the notes, and each file with its vault path", () => {
    const message =
      "Look\n\n[The person sent a file, saved as .eva/scratch/received/a-1.jpg]\n" +
      "[The person sent a file, saved as /v/.eva/scratch/received/p/b-2.pdf. It is temporary and read-only: to keep it, copy it into the project folder.]\n" +
      "[The person sent a file, saved as .mentions/c-3.png]";
    expect(sentFiles(message)).toEqual({
      text: "Look",
      files: [
        { name: "a-1.jpg", path: ".eva/scratch/received/a-1.jpg" },
        { name: "b-2.pdf", path: ".eva/scratch/received/p/b-2.pdf" },
        { name: "c-3.png", path: null },
      ],
    });
  });
});

describe("isPreviewedImage", () => {
  test("an image of the vault shows small, other files and an SVG do not", () => {
    expect(isPreviewedImage({ name: "a.JPG", path: "x/a.JPG" })).toBe(true);
    expect(isPreviewedImage({ name: "a.png", path: null })).toBe(false);
    expect(isPreviewedImage({ name: "a.pdf", path: "x/a.pdf" })).toBe(false);
    expect(isPreviewedImage({ name: "a.svg", path: "x/a.svg" })).toBe(false);
  });
});

describe("stepOrigin", () => {
  test("names an MCP tool and its server", () => {
    expect(stepOrigin(step("tool", 'mcp__demo__list_notes {"limit":5}'))).toEqual({
      tool: "mcp__demo__list_notes",
      from: "The MCP server demo",
    });
  });

  test("names a tool of the engine, and a command of the shell", () => {
    expect(stepOrigin(step("tool", "Read /demo-vault/Life/Notes.md"))).toEqual({
      tool: "Read",
      from: "The engine",
    });
    expect(stepOrigin(step("command", "ls"))).toEqual({ tool: null, from: "The shell" });
  });

  test("names nothing for a stored tool step without a name, a message and a task", () => {
    expect(stepOrigin(step("tool", '{"skill":"eva:about-me"}'))).toBeNull();
    expect(stepOrigin(step("message", "Hi"))).toBeNull();
    expect(stepOrigin(step("task", "Search"))).toBeNull();
  });
});

describe("inputFields", () => {
  test("splits a JSON object into its description and its other fields", () => {
    const input = JSON.stringify({ command: "ls\npwd", description: "List the files", limit: 5, flags: ["-a"] });
    expect(inputFields(input)).toEqual({
      description: "List the files",
      fields: [
        { key: "command", value: "ls\npwd" },
        { key: "limit", value: "5" },
        { key: "flags", value: '[\n  "-a"\n]' },
      ],
    });
  });

  test("gives no fields for an input that is no JSON object", () => {
    expect(inputFields(undefined)).toBeNull();
    expect(inputFields("not json")).toBeNull();
    expect(inputFields("[1, 2]")).toBeNull();
    expect(inputFields('"text"')).toBeNull();
  });

  test("keeps a description that is no text as a field", () => {
    expect(inputFields('{"description": 3}')).toEqual({
      description: null,
      fields: [{ key: "description", value: "3" }],
    });
  });
});

describe("commandFailure", () => {
  test("reads the exit code and the last line of a Claude Code output", () => {
    const output =
      "Exit code 1\n# Notes\n\nSome text\ntail: cannot open 'b.md' for reading: No such file or directory\n";
    expect(commandFailure(step("command", "tail a.md b.md", true), output)).toEqual({
      code: 1,
      lastLine: "tail: cannot open 'b.md' for reading: No such file or directory",
    });
  });

  test("reads the exit code at the end of a pi output", () => {
    const output = "ls: cannot access 'x': No such file or directory\n\nCommand exited with code 2";
    expect(commandFailure(step("command", "ls x", true), output)).toEqual({
      code: 2,
      lastLine: "ls: cannot access 'x': No such file or directory",
    });
  });

  test("reads an output with Windows line ends", () => {
    expect(commandFailure(step("command", "dir x", true), "Exit code 1\r\nFile Not Found\r\n")).toEqual({
      code: 1,
      lastLine: "File Not Found",
    });
  });

  test("gives no last line for an output with only the exit code", () => {
    expect(commandFailure(step("command", "false", true), "Exit code 1")).toEqual({ code: 1, lastLine: null });
  });

  test("gives nothing for a step that did not fail, a tool, or an output with no exit code", () => {
    expect(commandFailure(step("command", "ls"), "Exit code 1\nx")).toBeNull();
    expect(commandFailure(step("tool", "Read a.md", true), "Exit code 1\nx")).toBeNull();
    expect(commandFailure(step("command", "ls", true), "Permission denied")).toBeNull();
    expect(commandFailure(step("command", "ls", true), undefined)).toBeNull();
  });
});

describe("elapsedText", () => {
  test("says seconds, then minutes and seconds", () => {
    expect(elapsedText(0)).toBe("0 s");
    expect(elapsedText(8_400)).toBe("8 s");
    expect(elapsedText(60_000)).toBe("1 min");
    expect(elapsedText(125_000)).toBe("2 min 5 s");
  });
});

describe("liveFace", () => {
  test("thinks before the first text, then focuses in project mode", () => {
    expect(liveFace(false, "assistant")).toBe("thinking");
    expect(liveFace(false, "project")).toBe("thinking");
    expect(liveFace(true, "project")).toBe("focused");
    expect(liveFace(true, "assistant")).toBe("neutral");
  });
});

describe("labels", () => {
  test("names the engines and the model tiers as people say them (#550)", () => {
    expect(engineLabel("claude-code")).toBe("Claude Code");
    expect(engineLabel("pi")).toBe("pi");
    expect(modelLabel("opus")).toBe("Smart");
    expect(modelLabel("sonnet")).toBe("Balanced");
    expect(modelLabel("haiku")).toBe("Fast");
  });

  test("names the model that answered beside its tier (#419, #550)", () => {
    expect(modelLabel("opus", "claude-opus-5-5")).toBe("Smart · Opus 5.5");
    expect(modelLabel("haiku", "claude-haiku-4-5-20251001")).toBe("Fast · Haiku 4.5");
    expect(modelLabel("sonnet", "claude-sonnet-4-6[1m]")).toBe("Balanced · Sonnet 4.6");
    // A date is no minor version.
    expect(modelLabel("opus", "claude-opus-4-20250514")).toBe("Smart · Opus 4");
    expect(modelLabel("opus", "claude-opus-4-1-20250805")).toBe("Smart · Opus 4.1");
    // A pi model keeps its own id.
    expect(modelLabel("opus", "fake-model")).toBe("Smart · fake-model");
    expect(modelLabel("opus", null)).toBe("Smart");
  });

  test("names each effort level in plain words (#419)", () => {
    expect(effortLabel("medium")).toBe("Medium effort");
    expect(effortLabel("xhigh")).toBe("Extra high effort");
    expect(effortLabel("max")).toBe("Max effort");
  });

  test("takes the model of the newest turn that names one", () => {
    expect(answeredModel([{ model: "claude-opus-5-5" }, { model: null }], "opus")).toBe("claude-opus-5-5");
    expect(answeredModel([{ model: "claude-opus-4-6" }, { model: "claude-opus-5-5" }], "opus")).toBe("claude-opus-5-5");
    expect(answeredModel([], "opus")).toBeNull();
  });

  test("names no answered model after a change of model, until a turn answers with the new one (#545)", () => {
    const turns = [{ model: "claude-haiku-5-5", modelAlias: "haiku" as const }];
    expect(answeredModel(turns, "haiku")).toBe("claude-haiku-5-5");
    expect(answeredModel(turns, "opus")).toBeNull();
    expect(answeredModel(turns, "sonnet")).toBeNull();
    // A turn from before the stored model choice ran with the only model the chat ever had.
    expect(answeredModel([{ model: "claude-opus-5-5" }], "opus")).toBe("claude-opus-5-5");
  });
});

describe("engineLock", () => {
  test("lets a new chat pick, and says why a fork or a started chat cannot", () => {
    expect(engineLock({ parentId: null, turns: [] }, false)).toBeNull();
    expect(engineLock({ parentId: null, turns: [] }, true)).toContain("first message");
    expect(engineLock({ parentId: null, turns: [{}] }, false)).toContain("first message");
    expect(engineLock({ parentId: "chat-1", turns: [] }, false)).toContain("fork");
  });
});

describe("modelNote", () => {
  test("warns about the cost only when the chat has a history, and waits for a running turn (#545)", () => {
    expect(modelNote({ parentId: null, turns: [] }, false)).toBeNull();
    expect(modelNote({ parentId: null, turns: [{}] }, false)).toContain("costs more");
    expect(modelNote({ parentId: "chat-1", turns: [] }, false)).toContain("costs more");
    expect(modelNote({ parentId: null, turns: [{}] }, true)).toContain("answer ends");
    expect(modelNote({ parentId: null, turns: [] }, true)).toContain("answer ends");
  });
});

describe("keptPending", () => {
  const texts = (pending: readonly { text: string }[]): string[] => pending.map((message) => message.text);

  test("keeps the sent text while the stored turns are the ones from before the send", () => {
    expect(texts(keptPending([{ text: "Hello", turnCount: 2 }], 2))).toEqual(["Hello"]);
  });

  test("drops the sent text once its stored turn arrives, before any effect clears it", () => {
    expect(keptPending([{ text: "Hello", turnCount: 2 }], 3)).toEqual([]);
  });

  test("keeps a message sent during a turn when that turn is stored, and drops it with its own turn", () => {
    const running = [
      { text: "First", turnCount: 2 },
      { text: "Queued", turnCount: sentTurnCount(2, true) },
    ];
    expect(texts(keptPending(running, 2))).toEqual(["First", "Queued"]);
    expect(texts(keptPending(running, 3))).toEqual(["Queued"]);
    expect(keptPending(running, 4)).toEqual([]);
  });
});

describe("runningUntil", () => {
  test("a turn that starts runs until one more turn is stored", () => {
    expect(runningUntil(null, false, true, 2)).toBe(3);
  });

  test("stays running after the live steps end, until the stored turn arrives", () => {
    // The live steps go away at the turn end, a moment before the list brings the stored turn.
    expect(runningUntil(3, true, false, 2)).toBe(3);
    expect(runningUntil(3, false, false, 3)).toBeNull();
  });

  test("a turn that starts before the stored turn of the one before arrives waits for both", () => {
    expect(runningUntil(3, false, true, 2)).toBe(4);
    expect(runningUntil(4, true, true, 3)).toBe(4);
  });

  test("a stored turn that arrives before the live steps end leaves nothing running after them", () => {
    // The list can read the record after the save and before the turn's end event.
    const stored = runningUntil(3, true, true, 3);
    expect(stored).toBeNull();
    expect(runningUntil(stored, true, false, 3)).toBeNull();
  });

  test("nothing runs while no turn started", () => {
    expect(runningUntil(null, false, false, 2)).toBeNull();
  });

  test("a message sent in the end gap waits for the turn after the ended one", () => {
    expect(sentTurnCount(2, runningUntil(3, true, false, 2) !== null)).toBe(3);
  });
});

describe("turnEndNotice", () => {
  test("says once that the turn ended, also for a turn that failed before its first step", () => {
    expect(turnEndNotice(true, false, "")).toBe("The turn ended.");
  });

  test("a new turn clears the words, so the next end is a change that the reader says", () => {
    expect(turnEndNotice(false, true, "The turn ended.")).toBe("");
  });

  test("keeps the words while nothing changes", () => {
    expect(turnEndNotice(false, false, "The turn ended.")).toBe("The turn ended.");
    expect(turnEndNotice(true, true, "")).toBe("");
  });
});

describe("isWorking", () => {
  const sent = (turnCount: number): { text: string; turnCount: number } => ({ text: "Hi", turnCount });

  test("a send with no running turn shows the working card at once", () => {
    expect(isWorking({ live: false, turnRuns: false, pending: [sent(2)], turnCount: 2 })).toBe(true);
  });

  test("a running turn shows the card", () => {
    expect(isWorking({ live: true, turnRuns: true, pending: [], turnCount: 2 })).toBe(true);
  });

  test("a queued message keeps the card off until the turn before it is stored, so its clock starts fresh", () => {
    // The live steps of the turn before ended, and its stored turn has not come yet.
    expect(isWorking({ live: false, turnRuns: true, pending: [sent(3)], turnCount: 2 })).toBe(false);
  });

  test("a queued message shows the card once the turn before it is stored, while Eva saves the vault", () => {
    expect(isWorking({ live: false, turnRuns: false, pending: [sent(3)], turnCount: 3 })).toBe(true);
  });

  test("no card when nothing runs and nothing waits", () => {
    expect(isWorking({ live: false, turnRuns: false, pending: [], turnCount: 3 })).toBe(false);
  });
});

describe("sentTurnCount", () => {
  test("waits for the next stored turn when no turn runs, since Eva gathers such messages into it", () => {
    expect(sentTurnCount(2, false)).toBe(2);
  });

  test("waits for one more stored turn while a turn runs, since the running turn is stored first", () => {
    expect(sentTurnCount(2, true)).toBe(3);
  });
});

describe("followsBottom", () => {
  const place = (top: number): { top: number; height: number; visible: number } => ({
    top,
    height: 2_000,
    visible: 500,
  });

  const before = (top: number, height = 2_000): { top: number; height: number } => ({ top, height });

  test("stops following as soon as the person scrolls up, even near the bottom", () => {
    expect(followsBottom(true, before(1_500), place(1_490))).toBe(false);
  });

  test("stops following when the person scrolls up while a bubble grows or shrinks a little (#1331)", () => {
    expect(followsBottom(true, before(1_500), { top: 900, height: 2_006, visible: 500 })).toBe(false);
    expect(followsBottom(true, before(1_500), { top: 900, height: 1_994, visible: 500 })).toBe(false);
  });

  test("follows again once the person scrolls back near the bottom", () => {
    expect(followsBottom(false, before(1_300), place(1_450))).toBe(true);
  });

  test("does not follow while the person scrolls down far from the bottom", () => {
    expect(followsBottom(false, before(500), place(800))).toBe(false);
  });

  test("follows when shorter content pulls the view up to the very bottom", () => {
    expect(followsBottom(true, before(1_800, 2_300), place(1_500))).toBe(true);
  });

  test("keeps the follow when a change of the content, not the person, moves the view up", () => {
    // Another chat opens, or the browser keeps a line in place while the content above it changes.
    const changed = { top: 600, height: 3_000, visible: 500 };
    expect(followsBottom(true, before(1_500), changed)).toBe(true);
    expect(followsBottom(false, before(1_500), changed)).toBe(false);
  });
});

describe("snapsToBottom", () => {
  test("a view that follows snaps to the newest message", () => {
    expect(snapsToBottom(true, false)).toBe(true);
  });

  test("a finger on the chat pauses the snap, so a render cannot pull back its drag", () => {
    expect(snapsToBottom(true, true)).toBe(false);
  });

  test("a view that does not follow never snaps", () => {
    expect(snapsToBottom(false, false)).toBe(false);
  });
});

describe("sendsOnEnter", () => {
  const key = { key: "Enter", ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, keyCode: 13 };
  const ctrl = { ...key, ctrlKey: true };
  const shift = { ...key, shiftKey: true };

  test("sends on Ctrl+Enter, and on Cmd+Enter for a Mac", () => {
    expect(sendsOnEnter(ctrl, ["ctrl-enter"])).toBe(true);
    expect(sendsOnEnter({ ...key, metaKey: true }, ["ctrl-enter"])).toBe(true);
    expect(sendsOnEnter({ ...ctrl, shiftKey: true }, ["ctrl-enter"])).toBe(true);
  });

  test("keeps a plain Enter and Shift+Enter for a new line", () => {
    expect(sendsOnEnter(key, ["ctrl-enter"])).toBe(false);
    expect(sendsOnEnter(shift, ["ctrl-enter"])).toBe(false);
  });

  test("with Enter to send, sends only on a plain Enter", () => {
    expect(sendsOnEnter(key, ["enter"])).toBe(true);
    expect(sendsOnEnter(ctrl, ["enter"])).toBe(false);
    expect(sendsOnEnter(shift, ["enter"])).toBe(false);
  });

  test("with Shift+Enter to send, sends only on Shift+Enter", () => {
    expect(sendsOnEnter(shift, ["shift-enter"])).toBe(true);
    expect(sendsOnEnter(key, ["shift-enter"])).toBe(false);
    expect(sendsOnEnter(ctrl, ["shift-enter"])).toBe(false);
  });

  test("with several send keys, each of them sends (#1097)", () => {
    const keys = ["ctrl-enter", "shift-enter"] as const;
    expect(sendsOnEnter(ctrl, keys)).toBe(true);
    expect(sendsOnEnter(shift, keys)).toBe(true);
    expect(sendsOnEnter(key, keys)).toBe(false);
  });

  test("with no send key, no key sends (#1097)", () => {
    for (const press of [key, ctrl, shift, { ...key, metaKey: true }]) expect(sendsOnEnter(press, [])).toBe(false);
  });

  test("sends on no other key", () => {
    const all = ["ctrl-enter", "enter", "shift-enter"] as const;
    expect(sendsOnEnter({ ...ctrl, key: "a" }, all)).toBe(false);
    expect(sendsOnEnter({ ...key, key: "a" }, all)).toBe(false);
    expect(sendsOnEnter({ ...shift, key: "a" }, all)).toBe(false);
  });

  test("leaves an Enter that ends an IME composition to the input method", () => {
    for (const sendKey of ["ctrl-enter", "enter", "shift-enter"] as const) {
      const press = { ...key, ctrlKey: sendKey === "ctrl-enter", shiftKey: sendKey === "shift-enter" };
      expect(sendsOnEnter({ ...press, isComposing: true }, [sendKey])).toBe(false);
      // Safari ends the composition before its keydown, and marks that key with the code 229.
      expect(sendsOnEnter({ ...press, keyCode: 229 }, [sendKey])).toBe(false);
    }
  });
});

describe("restoredText", () => {
  test("puts the failed message back in an empty box", () => {
    expect(restoredText("Hello", "")).toBe("Hello");
    expect(restoredText("Hello", "  \n")).toBe("Hello");
  });

  test("keeps the text typed during the send after the failed message", () => {
    expect(restoredText("Hello", "And more")).toBe("Hello\n\nAnd more");
  });
});

describe("composerPlaceholder", () => {
  test("addresses Eva in an Assistant chat", () => {
    expect(composerPlaceholder(null)).toBe("Message Eva");
  });

  test("addresses the project in a project chat, because there the harness answers, not the assistant", () => {
    expect(composerPlaceholder("Example App")).toBe("Message Example App");
  });
});

describe("step dialog", () => {
  const tool: TurnStep = { kind: "tool", text: "Read x", isError: false, id: "t1", input: "{}" };

  test("a live tool with no output yet still runs, and a failed step says so in a word", () => {
    expect(stepState(tool, true)).toBe("Running");
    expect(stepState({ ...tool, output: "x" }, true)).toBe("Done");
    expect(stepState(tool, false)).toBe("Done");
    expect(stepState({ ...tool, isError: true }, true)).toBe("Failed");
    expect(stepState({ kind: "message", text: "Hi", isError: false, id: "m1" }, true)).toBe("Done");
  });

  test("project work only started: its Project chat may still run, so its step never says Done (#571)", () => {
    const work: TurnStep = { kind: "task", text: "example-app: Fix it", isError: false, id: "p1", chatId: "p1" };
    expect(stepState(work, false)).toBe("Started");
    expect(stepState(work, true)).toBe("Started");
  });

  test("project work whose result came back says Done or Failed in its step dialog too", () => {
    const work: TurnStep = { kind: "task", text: "example-app: Fix it", isError: false, id: "p1", chatId: "p1" };
    expect(stepState(work, false, new Map([["p1", false]]))).toBe("Done");
    expect(stepState(work, false, new Map([["p1", true]]))).toBe("Failed");
    expect(stepState(work, false, new Map([["p2", true]]))).toBe("Started");
  });

  test("a missing part says why it is missing", () => {
    expect(missingDetail("output", true)).toBe("The tool still runs.");
    expect(missingDetail("output", false)).toBe("Eva kept no output for this step.");
    expect(missingDetail("input", true)).toBe("Eva kept no input for this step.");
  });
});

describe("undoQuestion", () => {
  const none = { restore: [], changed: [], notKept: [], answers: 1 };

  test("asks only when a file can go back, and names the later answers", () => {
    expect(undoQuestion(none)).toBeNull();
    expect(undoQuestion({ ...none, notKept: [".eva/scratch/a.pdf"], changed: ["Plan.md"] })).toBeNull();
    expect(undoQuestion({ ...none, restore: ["Plan.md"] })).toBe("Undo the changes of this answer?");
    expect(undoQuestion({ ...none, restore: ["Plan.md"], answers: 3 })).toBe(
      "Undo the changes of this answer and the later ones?",
    );
  });
});

describe("senderName", () => {
  test("names Eva on a message that she sent, such as a project work result", () => {
    expect(senderName(true)).toBe("Sent by Eva");
    expect(senderName(false)).toBe("You");
  });
});

describe("the messages of the running turns (#804)", () => {
  const message = {
    userText: "Update my vault",
    fromEva: false,
    personText: null,
    projectReports: [],
    turnIndex: 2,
    clientIds: ["page-1"],
  } as const;
  const next = { ...message, userText: "And this", turnIndex: 3, clientIds: [] };

  const live = { live: true, turnRuns: true };
  const waits = { live: false, turnRuns: true };
  const free = { live: false, turnRuns: false };

  test("shows while a turn runs and its stored turn has not come", () => {
    expect(runningMessages([message], 2, live)).toEqual([message]);
  });

  test("keeps showing after the live steps end, until the stored turn arrives, so it does not blink", () => {
    // The live steps end at the turn end event. The list brings the stored turn a moment later.
    expect(runningMessages([message], 2, waits)).toEqual([message]);
    expect(runningMessages([message], 3, waits)).toEqual([]);
  });

  test("shows each turn that is not stored yet, in order, when a turn starts before the list brings the one before", () => {
    expect(runningMessages([message, next], 2, live)).toEqual([message, next]);
    expect(runningMessages([message, next], 3, live)).toEqual([next]);
  });

  test("shows nothing while no turn runs, so an old message never shows beside a new send", () => {
    expect(runningMessages([message], 2, free)).toEqual([]);
    // An older Eva sends no message.
    expect(runningMessages(undefined, 2, live)).toEqual([]);
  });

  test("hides each message of this page that a running turn shows already", () => {
    const pending = [
      { text: "Update my vault", turnCount: 2, id: "page-1" },
      { text: "Queued", turnCount: 3, id: "page-2" },
      { text: "From an older page", turnCount: 2 },
    ];
    expect(notInTurn(pending, [message]).map((entry) => entry.text)).toEqual(["Queued", "From an older page"]);
    expect(notInTurn(pending, [message, { ...next, clientIds: ["page-2"] }]).map((entry) => entry.text)).toEqual([
      "From an older page",
    ]);
    expect(notInTurn(pending, [])).toBe(pending);
  });
});

describe("newMessageId", () => {
  test("gives a new id at each call", () => {
    expect(newMessageId()).not.toBe(newMessageId());
  });
});

describe("heldSteps", () => {
  test("shows the live steps while the turn runs", () => {
    const live = [step("message", "Working on it")];
    expect(heldSteps(null, live, true)).toBe(live);
  });

  test("shows the steps of the ended turn until the stored turn arrives", () => {
    // The answer must not blink out in the moment between the turn end and the stored turn.
    const last = [step("message", "Done")];
    expect(heldSteps(last, undefined, true)).toBe(last);
  });

  test("drops the kept steps once the stored turn shows the answer", () => {
    expect(heldSteps([step("message", "Done")], undefined, false)).toBeNull();
  });

  test("keeps nothing while no turn ran", () => {
    expect(heldSteps(null, undefined, false)).toBeNull();
  });
});

describe("isWorking with the outbox (#945)", () => {
  test("a message that waits for the network or failed shows no working card", () => {
    for (const state of ["waiting", "failed"] as const)
      expect(
        isWorking({ live: false, turnRuns: false, pending: [{ text: "Hi", turnCount: 2, state }], turnCount: 2 }),
      ).toBe(false);
    expect(
      isWorking({
        live: false,
        turnRuns: false,
        pending: [{ text: "Hi", turnCount: 2, state: "sending" }],
        turnCount: 2,
      }),
    ).toBe(true);
  });
});

describe("shownOutbox", () => {
  const entry = (state: "sending" | "waiting" | "failed" | "sent", turnCount: number) =>
    ({ sessionId: "s1", text: state, id: state, turnCount, state, reason: null, retried: false }) as const;

  test("a message that Eva does not have yet is the next message of the chat, so no stored turn hides it", () => {
    const shown = shownOutbox([entry("waiting", 0), entry("failed", 1), entry("sending", 3)], 1, 2);
    expect(shown.map((message) => message.turnCount)).toEqual([2, 2, 3]);
    expect(shown.map((message) => message.state)).toEqual(["waiting", "failed", "sending"]);
  });

  test("a sent message keeps its own turn count, so its stored turn hides it", () => {
    expect(shownOutbox([entry("sent", 0)], 2, 2)).toEqual([
      { text: "sent", id: "sent", turnCount: 0, state: "sent", reason: null, retried: false },
    ]);
  });

  test("a message on its first way stays above the answer of a turn that just started (#1585)", () => {
    // The turn runs one event before it names its messages. It is most likely the turn of this message.
    expect(shownOutbox([entry("sending", 1)], 1, 2)[0]?.turnCount).toBe(1);
    // A stored turn still never hides it.
    expect(shownOutbox([entry("sending", 1)], 2, 2)[0]?.turnCount).toBe(2);
    expect(shownOutbox([{ ...entry("sending", 1), retried: true }], 1, 2)[0]?.turnCount).toBe(2);
  });
});

describe("deliveryState (#1341)", () => {
  test("a message that Eva has shows only while it waits behind a running turn", () => {
    expect(deliveryState("sent", true)).toBe("queued");
    expect(deliveryState("sent", false)).toBeNull();
    expect(deliveryState(undefined, true)).toBeNull();
    // A message on its way shows its way, also behind a turn.
    expect(deliveryState("failed", true)).toBe("failed");
    expect(deliveryState("sending", false)).toBe("sending");
  });
});

describe("deliveryWords", () => {
  test("each state of an unsent message has its words, and a refusal says why", () => {
    expect(deliveryWords("sending", null)).toBe("Sending…");
    expect(deliveryWords("waiting", null)).toBe("Not sent, trying again");
    expect(deliveryWords("failed", null)).toBe("Not sent. Check the connection.");
    expect(deliveryWords("failed", "The chat is closed.")).toBe("Not sent: The chat is closed.");
    // Eva has it, but her turn must end first (#1341).
    expect(deliveryWords("queued", null)).toBe("Waiting for Eva to finish");
  });
});

describe("explainBody and explanationRows (#963)", () => {
  test("a command or a tool with an input gives a body, and anything else gives null", () => {
    expect(explainBody(step("command", "ls"), "{}", "ok")).toEqual({ kind: "command", input: "{}", output: "ok" });
    expect(explainBody(step("tool", "Read x"), "{}", undefined)).toEqual({ kind: "tool", input: "{}" });
    expect(explainBody(step("tool", "Read x"), "  ", "ok")).toBeNull();
    expect(explainBody(step("tool", "Read x"), undefined, "ok")).toBeNull();
    expect(explainBody(step("message", "hi"), "{}", "ok")).toBeNull();
  });

  test("the placeholder has as many rows as the input has lines, between 4 and 10", () => {
    expect(explanationRows("one line")).toBe(4);
    expect(explanationRows("a\nb\nc\nd\ne\nf")).toBe(6);
    expect(explanationRows("x\n".repeat(50))).toBe(10);
  });
});

describe("turnStartTime (#1226)", () => {
  const message = {
    userText: "Update my vault",
    fromEva: false,
    personText: null,
    projectReports: [],
    turnIndex: 2,
    clientIds: [],
    startedAt: "2026-10-14T12:00:00.000Z",
  } as const;
  const seenAt = Date.parse("2026-10-14T12:05:00.000Z");
  const now = Date.parse("2026-10-14T12:06:00.000Z");

  test("counts from the start that the core sent, not from when the page first saw the turn", () => {
    expect(turnStartTime([message], seenAt, now)).toBe(Date.parse("2026-10-14T12:00:00.000Z"));
  });

  test("takes the newest message: the turn that runs now", () => {
    const next = { ...message, turnIndex: 3, startedAt: "2026-10-14T12:03:00.000Z" };
    expect(turnStartTime([message, next], seenAt, now)).toBe(Date.parse("2026-10-14T12:03:00.000Z"));
  });

  test("falls back to the time the page saw the turn when the core sent no start", () => {
    // An older Eva sends no start, and a turn can run before its message arrives.
    const { startedAt: _unused, ...withoutStart } = message;
    expect(turnStartTime([withoutStart], seenAt, now)).toBe(seenAt);
    expect(turnStartTime([], seenAt, now)).toBe(seenAt);
    expect(turnStartTime([{ ...message, startedAt: "not a time" }], seenAt, now)).toBe(seenAt);
  });

  test("counts from the core even when the page first saw an older turn, as when a turn follows the one before at once", () => {
    expect(turnStartTime([{ ...message, startedAt: "2026-10-14T12:05:30.000Z" }], seenAt, now)).toBe(
      Date.parse("2026-10-14T12:05:30.000Z"),
    );
  });

  test("never starts after now, so a fast clock on the computer shows no negative time", () => {
    expect(turnStartTime([{ ...message, startedAt: "2026-10-14T12:09:00.000Z" }], seenAt, now)).toBe(now);
  });
});

test("a count names one thing without an s, and any other number with it", () => {
  expect(counted(1, "command")).toBe("1 command");
  expect(counted(0, "tool")).toBe("0 tools");
  expect(counted(3, "background task")).toBe("3 background tasks");
});
