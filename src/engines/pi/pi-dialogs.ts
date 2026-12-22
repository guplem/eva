/**
 * The dialogs and notices that Eva's own extensions send from pi. Eva answers an approval and a
 * question form through the person. The shared outward-action rule and the file wall decide on a tool call.
 */
import type { ApprovalAnswer, TurnRequest } from "../../shared/engine-port.ts";
import { wallRefusesCall } from "../../shared/path-area.ts";
import { decideOutwardAction, outwardDenyMessage, summarizeToolCall } from "../../shared/outward-actions.ts";
import { approvalReasonTitle, approvalTitle } from "./pi-approval-extension.ts";
import { questionTitle } from "./pi-question-extension.ts";
import { askInTextMessage, collectAnswers } from "../../shared/questions.ts";
import { contextNoticePrefix } from "./pi-context-extension.ts";
import { mcpNoticePrefix } from "./pi-mcp-extension.ts";
import type { PiProcess } from "./pi-process.ts";

/** Extension dialogs that wait for an answer; Eva answers the ones that are not hers with a cancel. */
const answeredDialogMethods: readonly string[] = ["confirm", "select", "input", "editor"];

/** The text of a problem line from one of Eva's own extensions, or null for any other record. */
export function extensionNotice(record: Record<string, unknown>): string | null {
  const message = record["message"];
  if (record["method"] !== "notify" || typeof message !== "string") return null;
  const prefix = [mcpNoticePrefix, contextNoticePrefix].find((candidate) => message.startsWith(candidate));
  return prefix === undefined ? null : message.slice(prefix.length);
}

/**
 * Answers Eva's approval dialog and question form through the person, and cancels any other
 * dialog. Never blocks the stream.
 */
export function answerDialog(pi: PiProcess, request: TurnRequest, record: Record<string, unknown>): void {
  const id = record["id"];
  const method = String(record["method"]);
  if (typeof id !== "string" || !answeredDialogMethods.includes(method)) return;
  if (method === "editor" && record["title"] === questionTitle) {
    // A failure in the core must still answer pi: an open dialog holds the turn until a hard stop.
    void answerForm(request, record["prefill"])
      .catch(() => ({ refused: askInTextMessage }))
      .then((reply) => {
        pi.send({ type: "extension_ui_response", id, value: JSON.stringify(reply) });
      });
    return;
  }
  if (method === "editor" && record["title"] === approvalReasonTitle) {
    const call = parseToolCall(record["prefill"]);
    pi.send({ type: "extension_ui_response", id, value: denyReason(request, call.toolName, call.input) });
    return;
  }
  if (method !== "confirm" || record["title"] !== approvalTitle) {
    pi.send({ type: "extension_ui_response", id, cancelled: true });
    return;
  }
  const call = parseToolCall(record["message"]);
  void decide(request, call.toolName, call.input)
    .catch((): ApprovalAnswer => "deny")
    .then((answer) => {
      pi.send({ type: "extension_ui_response", id, confirmed: answer === "allow" });
    });
}

/** The reply to the question tool of pi-question-tool.ts: the answers, or why there are none. */
async function answerForm(
  request: TurnRequest,
  prefill: unknown,
): Promise<{ answers: Readonly<Record<string, string>> } | { refused: string }> {
  // Only an Assistant chat loads the tool, and nobody waits for a question in a model call.
  if (request.mode !== "assistant") return { refused: askInTextMessage };
  let input: unknown;
  try {
    input = JSON.parse(String(prefill));
  } catch {
    return { refused: askInTextMessage };
  }
  if (typeof input !== "object" || input === null) return { refused: askInTextMessage };
  const collected = await collectAnswers(input as Record<string, unknown>, request.askQuestions);
  return collected.kind === "answered" ? { answers: collected.answers } : { refused: collected.message };
}

/** pi's fields that hold a file pattern, by tool. Every path field of every tool is walled. */
const piPatternFields: Readonly<Record<string, readonly string[]>> = { find: ["pattern"], grep: ["glob"] };
/** pi's tools that write a file. A write to the folder's own settings could run code at the next turn. */
const piWriteTools = new Set(["write", "edit"]);
/** pi's tools that only read. Only they open a read-only folder, so an extension's tool cannot write there (#774). */
const piReadTools = new Set(["read", "grep", "find", "ls"]);

function decide(request: TurnRequest, toolName: string, input: Record<string, unknown>): Promise<ApprovalAnswer> {
  // A model call has no tools, and nobody waits for a question.
  if (request.mode === "model-call") return Promise.resolve("deny");
  // A Project chat's file tools may not open a closed folder, such as the vault (#711). The shell wall is the
  // sandbox around each bash command (#759), so a bash call passes here.
  const wall = request.fileWall;
  const options = {
    patternKeys: piPatternFields[toolName] ?? [],
    write: piWriteTools.has(toolName),
    reads: piReadTools.has(toolName),
    lists: toolName === "ls",
    dropsAt: true,
  };
  if (wall !== null && wallRefusesCall(wall, request.startFolder, input, options)) return Promise.resolve("deny");
  // Project mode is pi exactly as the person runs it, and pi itself asks nothing.
  if (request.mode === "project") return Promise.resolve("allow");
  const decision = decideOutwardAction(
    toolName,
    input,
    request.outwardActionLevels(),
    request.environment["EVA_HOME"] ?? null,
  );
  if (decision.level === "deny") return Promise.resolve("deny");
  if (decision.level === "allow") return Promise.resolve("allow");
  return request.requestApproval({
    requestId: "",
    toolName,
    summary: summarizeToolCall(toolName, input),
    ...(decision.categories.length === 0 ? {} : { categories: decision.categories }),
  });
}

/**
 * The reason that the model reads after a call on Deny, or an empty text for any other block. The
 * extension asks for it after a `false` answer: a confirm cannot carry it (see pi-approval-extension.ts).
 */
function denyReason(request: TurnRequest, toolName: string, input: Record<string, unknown>): string {
  if (request.mode !== "assistant") return "";
  const decision = decideOutwardAction(
    toolName,
    input,
    request.outwardActionLevels(),
    request.environment["EVA_HOME"] ?? null,
  );
  return decision.level === "deny" ? outwardDenyMessage(decision.categories) : "";
}

function parseToolCall(message: unknown): { toolName: string; input: Record<string, unknown> } {
  try {
    const value = JSON.parse(String(message)) as { toolName?: unknown; input?: unknown };
    return {
      toolName: typeof value.toolName === "string" ? value.toolName : "unknown",
      input: typeof value.input === "object" && value.input !== null ? (value.input as Record<string, unknown>) : {},
    };
  } catch {
    return { toolName: "unknown", input: {} };
  }
}
