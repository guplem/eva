/**
 * Contract tests for the pi adapter on records captured from pi 0.73.1 against a fake model
 * server (test/fixtures/pi/). A live run with a real login is issue #59.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import evaQuestions, {
  noAnswer,
  questionTitle as questionToolTitle,
  type QuestionContext,
  type QuestionPi,
} from "../../../../src/engines/pi/pi-question-tool.ts";
import { questionExtensionSource, questionTitle } from "../../../../src/engines/pi/pi-question-extension.ts";
import { askInTextMessage } from "../../../../src/shared/questions.ts";
import { type TurnRequest } from "../../../../src/shared/engine-port.ts";
import { FakePi, loadPiFixture, type PiRecord } from "../../../support/fake-pi.ts";
import { request, engine, drain, folder, usePiFolder } from "./pi-adapter-support.ts";

usePiFolder();

describe("the question form of a pi Assistant chat (#813)", () => {
  const formQuestion = {
    question: "Which format?",
    header: "Format",
    options: [
      { label: "PDF", description: "A printable file" },
      { label: "Markdown", description: "A note" },
    ],
    multiSelect: false,
  };

  /** pi's records of one turn in which the model's AskUserQuestion tool opens Eva's dialog. */
  function formTurn(input: Record<string, unknown>): PiRecord[] {
    return loadPiFixture("approval-allowed").map((record) =>
      record["type"] === "extension_ui_request"
        ? { ...record, method: "editor", title: questionTitle, prefill: JSON.stringify(input) }
        : record,
    );
  }

  test("Eva loads the question tool in Assistant chats only", async () => {
    const assistant = new FakePi([{ records: loadPiFixture("plain") }]);
    await drain(engine(assistant).runTurn(request()));
    const tool = join(folder, "pi", "eva-question-extension.ts");
    expect(assistant.runs[0]?.command).toContain(tool);
    expect(readFileSync(tool, "utf8")).toBe(questionExtensionSource);

    const project = new FakePi([{ records: loadPiFixture("plain") }]);
    await drain(engine(project).runTurn(request({ mode: "project", appendSystemPrompt: null, pluginFolders: [] })));
    expect(project.runs[0]?.command).not.toContain(tool);
  });

  test("the form reaches the person, and the answers go back by question text", async () => {
    const shown: unknown[] = [];
    const fake = new FakePi([{ records: formTurn({ questions: [formQuestion] }) }]);
    await drain(
      engine(fake).runTurn(
        request({
          askQuestions: (toolName, questions) => {
            shown.push({ toolName, questions });
            return Promise.resolve([{ selected: [1] }]);
          },
        }),
      ),
    );
    expect(shown).toEqual([{ toolName: "AskUserQuestion", questions: [formQuestion] }]);
    const answer = fake.runs[0]?.sent.find((record) => record["type"] === "extension_ui_response");
    expect(JSON.parse(String(answer?.["value"]))).toEqual({ answers: { "Which format?": "Markdown" } });
  });

  test("a declined form tells the model so", async () => {
    const fake = new FakePi([{ records: formTurn({ questions: [formQuestion] }) }]);
    await drain(engine(fake).runTurn(request({ askQuestions: () => Promise.resolve("declined") })));
    const answer = fake.runs[0]?.sent.find((record) => record["type"] === "extension_ui_response");
    expect(JSON.parse(String(answer?.["value"]))).toEqual({
      refused: "The person chose not to answer these questions.",
    });
  });

  test("a form that Eva cannot read asks the model to ask in plain text, with no question to the person", async () => {
    let asked = false;
    const fake = new FakePi([{ records: formTurn({ questions: [] }) }]);
    await drain(
      engine(fake).runTurn(
        request({
          askQuestions: () => {
            asked = true;
            return Promise.resolve("declined");
          },
        }),
      ),
    );
    expect(asked).toBe(false);
    const answer = fake.runs[0]?.sent.find((record) => record["type"] === "extension_ui_response");
    expect(JSON.parse(String(answer?.["value"]))).toEqual({ refused: askInTextMessage });
  });
});

describe("the question form when it cannot be answered (#813)", () => {
  const formQuestion = { question: "Which format?", options: [{ label: "PDF" }] };

  function formTurn(prefill: string): PiRecord[] {
    return loadPiFixture("approval-allowed").map((record) =>
      record["type"] === "extension_ui_request"
        ? { ...record, method: "editor", title: questionTitle, prefill }
        : record,
    );
  }

  async function reply(prefill: string, overrides: Partial<TurnRequest>): Promise<unknown> {
    const fake = new FakePi([{ records: formTurn(prefill) }]);
    await drain(engine(fake).runTurn(request(overrides)));
    const answer = fake.runs[0]?.sent.find((record) => record["type"] === "extension_ui_response");
    return JSON.parse(String(answer?.["value"]));
  }

  test("an expired form, a core that fails, or a broken input still answers pi", async () => {
    const prefill = JSON.stringify({ questions: [formQuestion] });
    expect(await reply(prefill, { askQuestions: () => Promise.resolve("expired") })).toEqual({
      refused: askInTextMessage,
    });
    expect(await reply(prefill, { askQuestions: () => Promise.reject(new Error("broken")) })).toEqual({
      refused: askInTextMessage,
    });
    expect(await reply("not JSON", {})).toEqual({ refused: askInTextMessage });
  });

  test("a form with Claude Code's optional fields left out still reaches the person", async () => {
    const shown: unknown[] = [];
    const answer = await reply(JSON.stringify({ questions: [formQuestion] }), {
      askQuestions: (_tool, questions) => {
        shown.push(...questions);
        return Promise.resolve([{ selected: [0] }]);
      },
    });
    expect(shown).toEqual([
      { question: "Which format?", header: "", options: [{ label: "PDF", description: "" }], multiSelect: false },
    ]);
    expect(answer).toEqual({ answers: { "Which format?": "PDF" } });
  });
});

describe("the question tool inside pi (#813)", () => {
  type Tool = Parameters<QuestionPi["registerTool"]>[0];

  function registered(): Tool {
    const tools: Tool[] = [];
    evaQuestions({
      registerTool: (definition) => {
        tools.push(definition);
      },
    });
    const [tool] = tools;
    if (tool === undefined) throw new Error("No tool registered.");
    return tool;
  }

  function context(reply: string | undefined): QuestionContext & { titles: string[]; prefills: string[] } {
    const titles: string[] = [];
    const prefills: string[] = [];
    return {
      titles,
      prefills,
      hasUI: true,
      ui: {
        editor: (title, prefill) => {
          titles.push(title);
          prefills.push(prefill ?? "");
          return Promise.resolve(reply);
        },
      },
    };
  }

  test("Eva's copy of the title matches the tool", () => {
    expect(questionToolTitle).toBe(questionTitle);
    expect(noAnswer).toBe(askInTextMessage);
    expect(questionExtensionSource).toContain(`"${questionTitle}"`);
    expect(registered().name).toBe("AskUserQuestion");
  });

  test("the answers become the tool result", async () => {
    const tool = registered();
    const ui = context(JSON.stringify({ answers: { "Which format?": "Markdown" } }));
    const result = await tool.execute(
      "call-1",
      { questions: [{ question: "Which format?" }] },
      undefined,
      undefined,
      ui,
    );
    expect(ui.titles).toEqual([questionTitle]);
    expect(JSON.parse(ui.prefills[0] ?? "")).toEqual({ questions: [{ question: "Which format?" }] });
    expect(result.content).toEqual([
      {
        type: "text",
        text: 'The person answered your questions, as JSON by question: {"Which format?":"Markdown"}. Go on with these answers.',
      },
    ]);
  });

  test("a refusal or a cancel fails the call with the reason", async () => {
    const tool = registered();
    const failure = async (reply: string | undefined): Promise<string> => {
      const error = await tool
        .execute("call-1", {}, undefined, undefined, context(reply))
        .catch((thrown: unknown) => thrown);
      return error instanceof Error ? error.message : "no failure";
    };
    expect(await failure(JSON.stringify({ refused: "No." }))).toBe("No.");
    expect(await failure(undefined)).toBe(askInTextMessage);
    expect(await failure("not JSON")).toBe(askInTextMessage);
  });
});
