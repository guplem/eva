/** `eva chat`: a conversation in the terminal, as a client of the local API. */
import type { EngineName, ModelAlias } from "../../shared/engine-port.ts";
import type { ApprovalQuestion, QuestionAnswer, SessionEvent } from "../../shared/events.ts";
import { EvaError } from "../../shared/errors.ts";
import { extractFileMarkers, untrimmedAnswerText } from "../../shared/file-markers.ts";
import { describeUsageLimit } from "../../shared/usage-limit.ts";
import { isClock, type Clock } from "../../shared/time-format.ts";
import { refusalOf } from "./client.ts";

export interface ChatOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly mode: "assistant" | "project";
  /** Without one, the settings' model for new chats. */
  readonly model?: ModelAlias;
  readonly engine?: EngineName;
  readonly projectId?: string;
  readonly clone?: string;
  /** The next line the person typed, or null at the end of input. */
  readonly readLine: () => Promise<string | null>;
  readonly write: (text: string) => void;
}

/** The person's clock, from Eva's status. Null when an older Eva does not say, or the read fails. */
async function readClock(baseUrl: string, headers: Readonly<Record<string, string>>): Promise<Clock | null> {
  try {
    const response = await fetch(`${baseUrl}/api/status`, { headers });
    if (!response.ok) return null;
    const clock = ((await response.json()) as { format?: { clock?: unknown } }).format?.clock;
    return isClock(clock) ? clock : null;
  } catch {
    return null;
  }
}

export async function runChat(options: ChatOptions): Promise<void> {
  const headers = { authorization: `Bearer ${options.token}`, "content-type": "application/json" };
  const created = await fetch(`${options.baseUrl}/api/sessions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      mode: options.mode,
      ...(options.model === undefined ? {} : { model: options.model }),
      ...(options.engine === undefined ? {} : { engine: options.engine }),
      ...(options.projectId === undefined ? {} : { projectId: options.projectId }),
      ...(options.clone === undefined ? {} : { clone: options.clone }),
    }),
  });
  if (!created.ok) {
    const refusal = await refusalOf(created);
    throw new EvaError(refusal.code, `Eva refused the chat: ${refusal.message}`);
  }
  const session = (await created.json()) as { id: string; startFolder: string };
  options.write(`Chat ${session.id} in ${session.startFolder}. Type /rename <title> to name it, or /exit to leave.\n`);

  // Before the stream opens, so the wait never drops an event.
  const clock = await readClock(options.baseUrl, headers);
  const socket = new WebSocket(`${options.baseUrl.replace(/^http/, "ws")}/api/events`, {
    headers,
  } as unknown as string[]);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener(
      "open",
      () => {
        resolve();
      },
      { once: true },
    );
    socket.addEventListener(
      "error",
      () => {
        reject(new Error("Could not open the event stream."));
      },
      { once: true },
    );
  });

  let wake: (() => void) | null = null;
  const turn = { over: false };
  // A function, so TypeScript reads the flag that the socket listener sets, not the value it last saw here.
  const turnIsOver = (): boolean => turn.over;
  // A stream that drops, such as when Eva restarts, sends no turn end: without this the loop waits for good.
  const stream = { closed: false, leaving: false };
  const streamIsClosed = (): boolean => stream.closed;
  let markClosed: (closed: null) => void = () => undefined;
  const closed = new Promise<null>((resolve) => (markClosed = resolve));
  socket.addEventListener("close", () => {
    if (stream.leaving) return;
    stream.closed = true;
    markClosed(null);
    wake?.();
  });
  // A prompt that waits for a line must not outlive the stream: a line typed then would go nowhere.
  const readLineOrClose = (): Promise<string | null> => Promise.race([options.readLine(), closed]);
  const waiting: Extract<SessionEvent, { kind: "approval_needed" }>[] = [];
  /** The requests that another front end answered, so the terminal stops asking about them. */
  const resolved = new Map<string, Extract<SessionEvent, { kind: "approval_resolved" }>>();
  // A Project chat stays a plain harness (AGENTS.md), so only a chat with Eva lists replies.
  const print = createEventPrinter(clock, options.mode === "assistant");
  socket.addEventListener("message", (message) => {
    const event = JSON.parse(String(message.data)) as SessionEvent;
    if (event.sessionId !== session.id) return;
    const text = print(event);
    if (text !== null) options.write(text);
    if (event.kind === "approval_needed") waiting.push(event);
    if (event.kind === "approval_resolved") resolved.set(event.requestId, event);
    const answered =
      event.kind === "approval_resolved" ? waiting.findIndex((asked) => asked.requestId === event.requestId) : -1;
    if (answered !== -1) waiting.splice(answered, 1);
    if (event.kind === "turn_finished" || event.kind === "turn_failed") turn.over = true;
    // Only this branch went: the chat goes on in the fork that took its place (issue 647).
    if (event.kind === "session_deleted" && event.heirId !== undefined) session.id = event.heirId;
    wake?.();
  });
  const nextChange = (): Promise<void> => new Promise<void>((resolve) => (wake = resolve));

  try {
    while (!streamIsClosed()) {
      options.write("\n> ");
      const line = await readLineOrClose();
      if (line === null || line.trim() === "/exit" || streamIsClosed()) break;
      if (line.trim() === "") continue;
      if (/^\/rename(\s|$)/.test(line.trim())) {
        options.write(await renameChat(options.baseUrl, headers, session.id, line.trim().slice("/rename".length)));
        continue;
      }
      turn.over = false;
      const sent = await fetch(`${options.baseUrl}/api/sessions/${session.id}/messages`, {
        method: "POST",
        headers,
        body: JSON.stringify({ text: line }),
      });
      if (!sent.ok) {
        options.write(`Eva refused the message: ${(await refusalOf(sent)).message}\n`);
        continue;
      }
      // Wait for the turn end; answer each approval here, with y or n, and each question of the model.
      while (!turnIsOver() && !streamIsClosed()) {
        const asked = waiting.shift();
        if (asked === undefined) {
          await nextChange();
          continue;
        }
        const isOpen = (): boolean => !resolved.has(asked.requestId);
        const body =
          asked.questions === undefined
            ? await readApproval(readLineOrClose, options.write, isOpen)
            : await readQuestionAnswers(asked.questions, readLineOrClose, options.write, isOpen);
        if (streamIsClosed()) break;
        if (body === null) {
          const timedOut = resolved.get(asked.requestId)?.timedOut === true;
          options.write(timedOut ? "  (Not answered in time.)\n" : "  (Answered elsewhere.)\n");
          continue;
        }
        await fetch(`${options.baseUrl}/api/approvals/${encodeURIComponent(asked.requestId)}`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        });
      }
    }
    // The person did not leave, so the chat failed: `eva chat` exits 1.
    if (streamIsClosed()) throw new EvaError("request_failed", "Eva closed the connection.");
  } finally {
    stream.leaving = true;
    socket.close();
  }
}

type ApprovalBody = { answer: "allow"; answers: QuestionAnswer[] } | { answer: "allow" | "deny" };

/** An input that ends denies, as no answer is coming. Null when another front end answered first (#1514). */
async function readApproval(
  readLine: () => Promise<string | null>,
  write: (text: string) => void,
  isOpen: () => boolean,
): Promise<ApprovalBody | null> {
  write("  Allow it? [y/N] ");
  const line = await readLine();
  if (!isOpen()) return null;
  return { answer: line?.trim().toLowerCase().startsWith("y") === true ? "allow" : "deny" };
}

/**
 * One answer for each question, or a skip of them all. An input that ends skips. Null when another
 * front end answered first: the rest of the questions would wait for nobody.
 */
async function readQuestionAnswers(
  questions: readonly ApprovalQuestion[],
  readLine: () => Promise<string | null>,
  write: (text: string) => void,
  isOpen: () => boolean,
): Promise<ApprovalBody | null> {
  const answers: QuestionAnswer[] = [];
  for (const [index, question] of questions.entries()) {
    for (;;) {
      if (!isOpen()) return null;
      const which = questions.length === 1 ? "" : ` ${String(index + 1)}`;
      write(`  Answer${which} (a number, or your own text; an empty line skips): `);
      const line = await readLine();
      if (line === null) return { answer: "deny" };
      if (!isOpen()) return null;
      const read = readQuestionAnswer(question, line);
      if (read.kind === "skip") return { answer: "deny" };
      if (read.kind === "answer") {
        answers.push(read.answer);
        break;
      }
      write(`  ${read.message}\n`);
    }
  }
  return isOpen() ? { answer: "allow", answers } : null;
}

/**
 * Reads one typed answer. Numbers in range pick options, with commas for several. Text with a
 * letter is an own answer. Any other line of digits, commas and signs asks again, so a typo never
 * becomes an own answer.
 */
export function readQuestionAnswer(
  question: ApprovalQuestion,
  line: string,
): { kind: "answer"; answer: QuestionAnswer } | { kind: "skip" } | { kind: "again"; message: string } {
  const text = line.trim();
  if (text === "") return { kind: "skip" };
  if (!/^[\d\s,+-]+$/.test(text)) return { kind: "answer", answer: { selected: [], other: text } };
  const parts = text.split(",").map((part) => part.trim());
  const picked = [...new Set(parts.map((part) => Number(part) - 1))].sort((a, b) => a - b);
  if (
    parts.some((part) => !/^\d+$/.test(part)) ||
    picked.some((option) => option < 0 || option >= question.options.length)
  ) {
    return { kind: "again", message: `Pick a number from 1 to ${String(question.options.length)}.` };
  }
  if (!question.multiSelect && picked.length > 1) return { kind: "again", message: "Pick one option." };
  return { kind: "answer", answer: { selected: picked } };
}

/** The questions with their numbered options, as `eva chat` asks them. */
function describeQuestions(questions: readonly ApprovalQuestion[]): string {
  const intro = questions.length === 1 ? "Eva has a question." : `Eva has ${String(questions.length)} questions.`;
  const lines = questions.flatMap((question) => [
    `    ${question.header === "" ? "" : `[${question.header}] `}${question.question}${question.multiSelect ? " (one or more)" : ""}`,
    ...question.options.map(
      (option, index) =>
        `      ${String(index + 1)}. ${option.label}${option.description === "" ? "" : `: ${option.description}`}`,
    ),
  ]);
  return [`  ? ${intro}`, ...lines].join("\n") + "\n";
}

/** Renames the chat and returns the line to show: the new title, or the reason Eva refused it. */
async function renameChat(
  baseUrl: string,
  headers: Record<string, string>,
  sessionId: string,
  title: string,
): Promise<string> {
  if (title.trim() === "") return "Use: /rename <title>\n";
  const renamed = await fetch(`${baseUrl}/api/sessions/${sessionId}/rename`, {
    method: "POST",
    headers,
    body: JSON.stringify({ title }),
  });
  if (!renamed.ok) return `Eva refused the new title: ${(await refusalOf(renamed)).message}\n`;
  return `The chat is now called ${((await renamed.json()) as { title: string }).title}.\n`;
}

/**
 * Prints each event of one chat. It writes the pieces of a block as they come, so at the block's
 * final text it writes only the rest. A final text that differs, such as a redacted one, comes again in full.
 * It never writes a marker line (#1128). With `offersReplies`, a finished turn ends with the replies that Eva suggests.
 */
export function createEventPrinter(
  clock: Clock | null = null,
  offersReplies = false,
): (event: SessionEvent) => string | null {
  /** The pieces of the block so far. */
  let pieces = "";
  /** The part of the block that is on the screen: the pieces with no marker lines. */
  let written = "";
  let lineOpen = false;
  let answerParts: string[] = [];
  /** The text to add to what is on the screen. A text that does not go on from it starts again on its own line. */
  const rest = (shown: string): string => {
    if (shown.startsWith(written)) return shown.slice(written.length);
    // A line that may start a marker waits, so the screen can be ahead of the shown text for a moment.
    if (written.startsWith(shown)) return "";
    const endLine = lineOpen ? "\n" : "";
    written = "";
    return `${endLine}${shown}`;
  };
  return (event) => {
    if (event.kind === "text_delta") {
      // A block that starts again leaves the old pieces on their own line.
      const endLine = event.startsBlock === true && lineOpen ? "\n" : "";
      if (event.startsBlock === true) {
        pieces = "";
        written = "";
        lineOpen = false;
      }
      pieces += event.text;
      const shown = untrimmedAnswerText(pieces, true);
      const added = rest(shown);
      if (shown.startsWith(written)) written = shown;
      if (added !== "") lineOpen = !added.endsWith("\n");
      return `${endLine}${added}`;
    }
    if (event.kind === "text") answerParts.push(event.text);
    const described = describeEvent(event, clock);
    if (event.kind === "text" && pieces !== "") {
      const added = rest(untrimmedAnswerText(event.text, false).trimEnd());
      const screen = written + added;
      pieces = "";
      written = "";
      const endLine = (lineOpen || added !== "") && !screen.endsWith("\n") ? "\n" : "";
      lineOpen = false;
      return `${added}${endLine}${pageLines(event.text)}`;
    }
    const isEnd = event.kind === "turn_finished" || event.kind === "turn_failed";
    const replies = event.kind === "turn_finished" && offersReplies ? repliesLine(answerParts) : "";
    if (isEnd) {
      pieces = "";
      written = "";
      answerParts = [];
    }
    if (!lineOpen || (described === null && event.kind !== "turn_finished"))
      return described === null && replies === "" ? null : `${described ?? ""}${replies}`;
    // The pieces left a line open: end it before anything else.
    lineOpen = false;
    return `\n${described ?? ""}${replies}`;
  };
}

/** The terminal cannot show a page (#1129), so it names the file of each one. */
function pageLines(blockText: string): string {
  return extractFileMarkers(blockText)
    .show.map((path) => `Page: ${path}\n`)
    .join("");
}

/** The line of the replies that the whole answer suggests, or nothing. The core joins the blocks of an answer this way. */
function repliesLine(answerParts: readonly string[]): string {
  const replies = extractFileMarkers(answerParts.join("\n\n")).replies;
  return replies.length === 0 ? "" : `Suggested replies: ${replies.join(" · ")}\n`;
}

/** `clock` shapes the reset time of a usage limit. */
export function describeEvent(event: SessionEvent, clock: Clock | null = null): string | null {
  switch (event.kind) {
    case "text": {
      const text = extractFileMarkers(event.text).text;
      const shown = `${text === "" ? "" : `${text}\n`}${pageLines(event.text)}`;
      return shown === "" ? null : shown;
    }
    case "tool_started":
      return `  · ${event.summary}\n`;
    case "task_changed":
      return `  · task ${event.state}: ${event.description}\n`;
    case "approval_needed":
      if (event.questions !== undefined) return describeQuestions(event.questions);
      return `  ! Eva wants to run ${event.toolName}: ${event.summary}\n`;
    case "notice":
      return `  (${event.text})\n`;
    case "history_lost":
      return "  (The earlier history of this chat is lost.)\n";
    case "usage_limit":
      return `  (${describeUsageLimit(event, new Date(), undefined, clock)})\n`;
    case "turn_failed":
      return `  The turn failed: ${event.reason}\n`;
    case "session_deleted":
      return event.heirId === undefined
        ? "  (This chat was deleted elsewhere.)\n"
        : "  (This branch was deleted elsewhere. The chat goes on in the fork that took its place.)\n";
    case "text_delta":
      // The printer writes the pieces, because only it knows which part of the block is out.
      return event.text;
    // The person typed the message in this terminal, and `eva work` prints the Project chat it started.
    case "message_received":
    case "turn_started":
    case "project_work_started":
    case "turn_finished":
    case "tool_finished":
    case "approval_resolved":
      return null;
    case "session_renamed":
      // The terminal shows no title, and its own /rename answers from the request.
      return null;
    case "session_seen":
    case "session_archived":
    case "fork_named":
    case "page_pinned":
      // Only the web app has a list with unread and archived chats, fork names and pinned pages.
      return null;
    case "session_model_changed":
      // The terminal shows no model header.
      return null;
    case "session_closed":
      return "Eva closed this chat to reuse its clone. Start a new chat to go on.\n";
  }
}
