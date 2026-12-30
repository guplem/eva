/** The rules of the conversation view that need no React: the step line, the faces and the chips. */
import { modelTierName, type EffortLevel, type EngineName, type ModelAlias } from "../../../../shared/engine-port.ts";
import { extractFileMarkers, shownAnswerText } from "../../../../shared/file-markers.ts";
import { receivedVaultPath, splitReceivedFiles } from "../../../../shared/received-files.ts";
import type { TurnMessage } from "../../../../shared/events.ts";
import type { TurnStep } from "../../../../shared/turn-steps.ts";
import type { UndoPreview } from "../api/api.ts";
import { mediaOf } from "../files/file-kinds.ts";
import type { IconName } from "../ui/icons.tsx";
import type { OutboxEntry, OutboxState } from "../composer/outbox.ts";
import type { SendKey } from "../composer/send-key.ts";
import { stateFaces, type Face } from "../visor/visor-faces.ts";

/**
 * The bubble shows the last message in full. The step list shows every other step, in order, so an
 * earlier message is one line there. When steps come after the last message, as while a turn runs,
 * the list also keeps that message in its place. Otherwise those steps read as if they follow the
 * message before it.
 */
export function foldSteps(steps: readonly TurnStep[]): {
  listed: readonly TurnStep[];
  lastMessage: TurnStep | undefined;
} {
  const last = steps.findLastIndex((step) => step.kind === "message");
  if (last === -1) return { listed: steps, lastMessage: undefined };
  if (last < steps.length - 1) return { listed: steps, lastMessage: steps[last] };
  return { listed: steps.slice(0, last), lastMessage: steps[last] };
}

const kindIcons: Readonly<Record<TurnStep["kind"], IconName>> = {
  message: "eve",
  command: "term",
  tool: "bolt",
  task: "sync",
};

export function stepIcon(step: TurnStep): IconName {
  return step.isError ? "x" : kindIcons[step.kind];
}

/** A message in the step list is the agent's own words, so it shows without a pill, beside the face of Eva. */
export function stepHasPill(step: TurnStep): boolean {
  return step.kind !== "message";
}

const kindActions: Readonly<Record<TurnStep["kind"], string>> = {
  message: "Message",
  command: "Command",
  tool: "Tool",
  task: "Task",
};

/**
 * What a step did, for its pill, and what it did it to, as plain text. A tool step reads
 * "Read /path", so its first word is the tool. A step stored before the name came first starts
 * with JSON, so it falls back to its kind.
 */
export function stepParts(step: TurnStep): { action: string; detail: string } {
  // A long message step is cut, and the cut can fall inside a marker.
  if (step.kind === "message")
    return { action: kindActions.message, detail: shownAnswerText(step.text, step.text.endsWith("…")) };
  if (step.kind !== "tool" || step.text.startsWith("{")) return { action: kindActions[step.kind], detail: step.text };
  const space = step.text.indexOf(" ");
  const name = space === -1 ? step.text : step.text.slice(0, space);
  const detail = space === -1 ? "" : step.text.slice(space + 1);
  return { action: name.split("__").at(-1) ?? name, detail };
}

/** The length at which `storedSteps` cuts a message, with its "…". */
const cutMessageLength = 200;

/**
 * The steps, with each message whole. A stored step keeps 200 characters of a message, but the
 * step list shows each message in full. The whole answer joins every message with a blank line,
 * and a message can hold a blank line too. So the search runs back from the end: the last
 * message is always whole, and a cut message starts with its 199 kept characters. When one is
 * not found, the steps stay as they are. Give every step of the turn, the last message too.
 */
export function wholeMessages(steps: readonly TurnStep[], wholeAnswer: string): readonly TurnStep[] {
  const isCut = (text: string): boolean => text.endsWith("…") && Array.from(text).length === cutMessageLength;
  const messages = steps.filter((step) => step.kind === "message");
  const whole = new Map<TurnStep, string>();
  let end = wholeAnswer.length;
  for (const message of messages.toReversed()) {
    const known = isCut(message.text) ? message.text.slice(0, -1) : message.text;
    const start = isCut(message.text) ? lastStart(wholeAnswer, known, end - known.length) : end - known.length;
    if (start < 0 || !startsMessage(wholeAnswer, start) || !wholeAnswer.startsWith(known, start)) return steps;
    whole.set(message, wholeAnswer.slice(start, end));
    end = start - 2;
  }
  return steps.map((step) => {
    const text = whole.get(step);
    return text === undefined || text === step.text ? step : { ...step, text };
  });
}

/** Each message starts the answer or follows a blank line, as the core joins them. */
function startsMessage(wholeAnswer: string, at: number): boolean {
  return at === 0 || wholeAnswer.slice(at - 2, at) === "\n\n";
}

/** The last place, at or before `from`, where a message starts with `known`, or -1. */
function lastStart(wholeAnswer: string, known: string, from: number): number {
  let at = from < 0 ? -1 : wholeAnswer.lastIndexOf(known, from);
  while (at > 0 && !startsMessage(wholeAnswer, at)) at = wholeAnswer.lastIndexOf(known, at - 1);
  return at;
}

/** A file of a chat message. */
export interface ChatFile {
  readonly name: string;
  /** The path from the vault root, or null for a file outside the vault, such as in a clone. */
  readonly path: string | null;
}

/** The name at the end of a path, with either kind of slash. */
function fileNameOf(path: string): string {
  return (
    path
      .split(/[/\\]/)
      .filter((part) => part !== "")
      .at(-1) ?? path
  );
}

/**
 * The files that the markers of a whole answer name, for the buttons under it. Telegram
 * also reads every message of the turn, so a file from an earlier message is not lost.
 */
export function answerFiles(answer: string): { path: string; name: string }[] {
  const { attach, offer } = extractFileMarkers(answer);
  return [...attach, ...offer].map((path) => ({ path, name: fileNameOf(path) }));
}

/** The person's text without the note of each sent file, and the files, to show as files (#1302). */
export function sentFiles(message: string): { text: string; files: ChatFile[] } {
  const { text, files } = splitReceivedFiles(message);
  return { text, files: files.map((path) => ({ name: fileNameOf(path), path: receivedVaultPath(path) })) };
}

/** True for a file that shows as a small image. An SVG is no such image (`mediaOf`). */
export function isPreviewedImage(file: ChatFile): boolean {
  return file.path !== null && mediaOf(file.name)?.kind === "image";
}

/**
 * Where a step comes from, for the step dialog: the whole tool name, and what gave the tool.
 * A command keeps no tool name. A stored tool step that starts with JSON has no name either.
 */
export function stepOrigin(step: TurnStep): { tool: string | null; from: string } | null {
  if (step.kind === "command") return { tool: null, from: "The shell" };
  if (step.kind !== "tool" || step.text.startsWith("{")) return null;
  const tool = step.text.split(" ", 1)[0] ?? step.text;
  const server = /^mcp__(.+?)__/.exec(tool)?.[1];
  return { tool, from: server === undefined ? "The engine" : `The MCP server ${server}` };
}

/**
 * The input of a tool as named fields, so the dialog shows a command whole and once. The
 * description goes on its own line. An input that is no JSON object gives null.
 */
export function inputFields(
  input: string | undefined,
): { description: string | null; fields: { key: string; value: string }[] } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input ?? "");
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const entries = Object.entries(parsed as Record<string, unknown>);
  const description = entries.find(([key, value]) => key === "description" && typeof value === "string")?.[1];
  return {
    description: typeof description === "string" ? description : null,
    fields: entries
      .filter(([key, value]) => !(key === "description" && typeof value === "string"))
      .map(([key, value]) => ({ key, value: typeof value === "string" ? value : JSON.stringify(value, null, 2) })),
  };
}

/** Only a tool or a command has an input and an output for the step dialog. */
export function hasToolDetails(step: TurnStep): boolean {
  return step.kind === "tool" || step.kind === "command";
}

/** The state word of the step dialog. A word, so a failed step shows by more than colour. */
export function stepState(
  step: TurnStep,
  live: boolean,
  endedWork: ReadonlyMap<string, boolean> = new Map(),
): "Running" | "Done" | "Failed" | "Started" {
  if (step.isError) return "Failed";
  // The Project chat of project work goes on after the answer, so only its result, back in this chat, ends it.
  if (step.chatId !== undefined) {
    const failed = endedWork.get(step.chatId);
    return failed === undefined ? "Started" : failed ? "Failed" : "Done";
  }
  return live && hasToolDetails(step) && step.output === undefined ? "Running" : "Done";
}

/**
 * The exit code of a failed command, and the last line of its output. Claude Code starts the
 * output with "Exit code N" and pi ends it with "Command exited with code N". Both put the error
 * text after the normal output, so a long output hides the reason below the fold.
 */
export function commandFailure(
  step: TurnStep,
  output: string | undefined,
): { code: number; lastLine: string | null } | null {
  if (!step.isError || step.kind !== "command" || output === undefined) return null;
  const lines = output.split(/\r?\n/).filter((line) => line.trim() !== "");
  const first = /^Exit code (\d+)$/.exec(lines[0] ?? "");
  const last = /^Command exited with code (\d+)$/.exec(lines.at(-1) ?? "");
  const match = first ?? last;
  if (match === null) return null;
  const rest = first === null ? lines.slice(0, -1) : lines.slice(1);
  return { code: Number(match[1]), lastLine: rest.at(-1)?.trim() ?? null };
}

export function missingDetail(part: "input" | "output", live: boolean): string {
  return part === "output" && live ? "The tool still runs." : `Eva kept no ${part} for this step.`;
}

/** "8 s", "2 min 5 s": the time of a running turn. */
export function elapsedText(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${String(seconds)} s`;
  const rest = seconds % 60;
  return `${String(Math.floor(seconds / 60))} min${rest === 0 ? "" : ` ${String(rest)} s`}`;
}

/**
 * When the running turn started, from the newest message of the running turns. Without a start from
 * the core, it is `seenAt`: the time the page first saw the turn. The clocks of the computer and the
 * phone can differ, so the start is never after `now`, and the time never shows below 0.
 */
export function turnStartTime(messages: readonly TurnMessage[], seenAt: number, now: number): number {
  const sent = messages.at(-1)?.startedAt;
  const start = sent === undefined ? Number.NaN : Date.parse(sent);
  return Number.isNaN(start) ? seenAt : Math.min(start, now);
}

/** The visor beside a running answer. */
export function liveFace(hasText: boolean, mode: "assistant" | "project"): Face {
  if (!hasText) return stateFaces.thinking;
  return mode === "project" ? stateFaces.projectWork : stateFaces.idle;
}

const engineLabels: Readonly<Record<EngineName, string>> = { "claude-code": "Claude Code", pi: "pi" };

export function engineLabel(engine: EngineName): string {
  return engineLabels[engine];
}

/** The model chip. A tier runs a newer model over time, so the chip also names the one that answered. */
export function modelLabel(model: ModelAlias, answered: string | null = null): string {
  return answered === null ? modelTierName(model) : `${modelTierName(model)} · ${modelName(answered)}`;
}

/** "claude-opus-5-5" reads "Opus 5.5". Another engine's id, such as a pi model, stays as it is. */
function modelName(id: string): string {
  // A date, such as the one in "claude-opus-4-20250514", has more digits than a minor version.
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?=-|\[|$)/.exec(id);
  if (match === null) return id;
  const [, family = "", major = "", minor] = match;
  return `${capitalized(family)} ${major}${minor === undefined ? "" : `.${minor}`}`;
}

function capitalized(word: string): string {
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
}

const effortNames: Readonly<Record<EffortLevel, string>> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

export function effortName(effort: EffortLevel): string {
  return effortNames[effort];
}

export function effortLabel(effort: EffortLevel): string {
  return `${effortName(effort)} effort`;
}

/**
 * The model that answered the newest turn that names one, or null before the first answer. After a
 * change of model, the old answer names the wrong model, so it is null until the new model answers.
 */
export function answeredModel(
  turns: readonly { readonly model: string | null; readonly modelAlias?: ModelAlias | undefined }[],
  model: ModelAlias,
): string | null {
  const newest = turns.findLast((turn) => turn.model !== null);
  // A turn from before the stored choice has none: the chat could not change its model then.
  if (newest === undefined || (newest.modelAlias !== undefined && newest.modelAlias !== model)) return null;
  return newest.model;
}

/** Why the chip cannot change the engine, or null when it can. A fork continues its chat's engine session. */
export function engineLock(
  session: { readonly parentId: string | null; readonly turns: readonly unknown[] },
  busy: boolean,
): string | null {
  if (session.parentId !== null) return "A fork keeps the engine of its chat.";
  if (session.turns.length > 0 || busy)
    return "The engine is fixed after the first message. Start a new chat to change it.";
  return null;
}

/**
 * The note under the model choices, or null. A running turn keeps its model. A chat with a history
 * loses the cache when its model changes (lesson 41), so the person learns the cost before the change.
 */
export function modelNote(
  session: { readonly parentId: string | null; readonly turns: readonly unknown[] },
  busy: boolean,
): string | null {
  if (busy) return "Change the model when this answer ends.";
  if (session.turns.length > 0 || session.parentId !== null)
    return "A new model reads the whole chat again, so the next answer is slower and costs more.";
  return null;
}

/** A sent message whose stored turn has not come yet. It shows while the stored turns are at most `turnCount`. */
export interface PendingMessage {
  readonly text: string;
  readonly turnCount: number;
  /** The id that the page sent with the message, so the running turn's message can stand for it (#804). */
  readonly id?: string;
  /** Where the message is on its way to Eva (#945). None: Eva has it. */
  readonly state?: OutboxState;
  /** Why Eva refused the message, or null. */
  readonly reason?: string | null;
  /** True once a try failed. */
  readonly retried?: boolean;
}

/**
 * The outbox messages of a chat, as sent messages to show (#945). A message that Eva does not have
 * yet is the next message of the chat, so a stored turn never hides it. `nextTurnCount` is the
 * `sentTurnCount` of the chat now. A turn runs one event before it names its messages. So a message on its
 * first way stays where the send put it. Otherwise, it would show below its own answer for a frame (#1585).
 */
export function shownOutbox(
  entries: readonly OutboxEntry[],
  storedTurnCount: number,
  nextTurnCount: number,
): readonly PendingMessage[] {
  return entries.map(({ text, id, turnCount, state, reason, retried }) => ({
    text,
    id,
    turnCount:
      state === "sent"
        ? turnCount
        : Math.max(turnCount, state === "sending" && !retried ? storedTurnCount : nextTurnCount),
    state,
    reason,
    retried,
  }));
}

/**
 * The stored turn count that a new message waits beyond. Eva gathers the messages sent before a
 * turn starts into that turn. A message sent while a turn runs goes into the turn after it.
 */
export function sentTurnCount(turnCount: number, turnRunning: boolean): number {
  return turnRunning ? turnCount + 1 : turnCount;
}

/**
 * The stored turn count at which every started turn is stored, or null when no turn runs. The live
 * steps end a moment before the list brings the stored turn, so a turn runs until its stored turn
 * arrives. Each start of the live steps is one more turn. The list can also bring a turn before its
 * live steps end, and then nothing runs after them.
 */
export function runningUntil(until: number | null, wasLive: boolean, live: boolean, turnCount: number): number | null {
  const next = live && !wasLive ? Math.max(until ?? 0, turnCount) + 1 : until;
  return next !== null && turnCount >= next ? null : next;
}

/**
 * The words that a screen reader says once when a turn ends, after a change of the running state.
 * A new turn clears them, so the same words at the next end are a change that the reader says again.
 */
export function turnEndNotice(wasRunning: boolean, running: boolean, current: string): string {
  if (wasRunning === running) return current;
  return running ? "" : "The turn ended.";
}

/**
 * True when the chat shows the working card and Stop. A sent message waits for the next turn, so it
 * shows the card once no turn runs: at once after an idle send, and for a queued message once the
 * turn before it is stored, while Eva still saves the vault. In the moment before that stored turn
 * arrives the card is off, so the next turn starts its own clock.
 */
export function isWorking(chat: {
  readonly live: boolean;
  readonly turnRuns: boolean;
  readonly pending: readonly PendingMessage[];
  readonly turnCount: number;
}): boolean {
  if (chat.live) return true;
  // A message that waits for the network, or that failed, starts no turn yet.
  const onItsWay = (message: PendingMessage): boolean => message.state !== "waiting" && message.state !== "failed";
  return !chat.turnRuns && chat.pending.some((message) => message.turnCount === chat.turnCount && onItsWay(message));
}

/**
 * The steps of the running answer to show, or null. The live steps end a moment before the list
 * brings the stored turn. So the steps of the ended turn stay until it comes: otherwise the answer
 * disappears for that moment, and then comes back as the stored turn.
 */
export function heldSteps(
  ended: readonly TurnStep[] | null,
  live: readonly TurnStep[] | undefined,
  turnRuns: boolean,
): readonly TurnStep[] | null {
  if (live !== undefined) return live;
  return turnRuns ? ended : null;
}

/**
 * The sent messages whose stored turn has not come yet, so the view shows them. The stored turn
 * arrives one render before an effect can clear its message, so the turn count hides it in that render.
 */
export function keptPending(pending: readonly PendingMessage[], turnCount: number): readonly PendingMessage[] {
  return pending.filter((message) => message.turnCount >= turnCount);
}

/** Closer to the bottom than this counts as "at the bottom", so a new message scrolls into view. */
const stickToBottomPx = 80;

/** Where the chat view is scrolled: the scroll top, the whole height and the visible height. */
export interface ScrollPlace {
  readonly top: number;
  readonly height: number;
  readonly visible: number;
}

/**
 * True when the view must follow the newest message after a scroll. A move up of the person stops
 * the follow, so they can read while an answer streams. A move up no larger than the change of the
 * content height is the browser's, such as at a switch of chat, so it keeps the follow. A morphing
 * bubble changes the height in each frame by a few pixels, so a larger move up is the person's (#1331).
 * Shorter content can pull the view up to the very bottom, and that keeps the follow too.
 */
export function followsBottom(
  following: boolean,
  previous: { readonly top: number; readonly height: number },
  place: ScrollPlace,
): boolean {
  const distance = place.height - place.top - place.visible;
  if (distance <= 1) return true;
  if (previous.top - place.top > Math.abs(place.height - previous.height)) return false;
  return following || distance < stickToBottomPx;
}

/**
 * True when a render scrolls the view to the newest message. A render can come between a drag and
 * its scroll event, so a finger on the chat pauses the snap. The scroll itself then decides the follow.
 */
export function snapsToBottom(following: boolean, fingerDown: boolean): boolean {
  return following && !fingerDown;
}

/** The parts of a key press in the message box that decide a send. */
export interface ComposerKey {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly isComposing: boolean;
  readonly keyCode: number;
}

/** The code that a browser gives a key press that an input method handles. */
const inputMethodKeyCode = 229;

/**
 * True when a key press sends the message with one of the keys that the person chose. Each key is one exact press:
 * Ctrl+Enter (or Cmd+Enter), a plain Enter, or Shift+Enter. The other Enter keys start a new line. An Enter that
 * picks the word of an input method, such as for Japanese, must not send.
 */
export function sendsOnEnter(press: ComposerKey, sendKeys: readonly SendKey[]): boolean {
  if (press.key !== "Enter" || press.isComposing || press.keyCode === inputMethodKeyCode) return false;
  const command = press.ctrlKey || press.metaKey;
  const pressed: SendKey = command ? "ctrl-enter" : press.shiftKey ? "shift-enter" : "enter";
  return sendKeys.includes(pressed);
}

/**
 * The text of the message box after a failed send. The person gets the message back, and keeps
 * what they typed during the send after it.
 */
export function restoredText(failed: string, typedSince: string): string {
  return typedSince.trim() === "" ? failed : `${failed}\n\n${typedSince}`;
}

/** The empty message box names who answers: Eva in an Assistant chat, the project's harness in a project chat. */
export function composerPlaceholder(projectTitle: string | null): string {
  return `Message ${projectTitle ?? "Eva"}`;
}

/**
 * The title of the question before a retry, or null to retry at once. Eva asks only when a file
 * can go back: with none, Undo and Keep would do the same.
 */
export function undoQuestion(preview: UndoPreview): string | null {
  if (preview.restore.length === 0) return null;
  return preview.answers > 1
    ? "Undo the changes of this answer and the later ones?"
    : "Undo the changes of this answer?";
}

/** Who sent the message of a turn. Eva sends a project work result to the chat that asked for it. */
export function senderName(fromEva: boolean): string {
  return fromEva ? "Sent by Eva" : "You";
}

/** A new id for a message of this page. It needs no strength, and a page on plain http has no `crypto.randomUUID`. */
export function newMessageId(): string {
  return `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * The messages of the turns that are not stored yet, oldest first (#804). They show while the live
 * steps run and while the chat waits for the stored turn after them. Not while the chat is free:
 * an old message must never stand beside a new send.
 */
export function runningMessages(
  messages: readonly TurnMessage[] | undefined,
  turnCount: number,
  chat: { readonly live: boolean; readonly turnRuns: boolean },
): readonly TurnMessage[] {
  if (!(chat.live || chat.turnRuns) || messages === undefined) return [];
  return messages.filter((message) => message.turnIndex >= turnCount);
}

/** The sent messages that no running turn's message holds, so each message shows once. */
export function notInTurn(
  pending: readonly PendingMessage[],
  messages: readonly TurnMessage[],
): readonly PendingMessage[] {
  const shown = new Set(messages.flatMap((message) => message.clientIds));
  if (shown.size === 0) return pending;
  return pending.filter((entry) => entry.id === undefined || !shown.has(entry.id));
}

/**
 * Where a sent message is: on its way to Eva (#945), or with Eva but behind her running turn, so
 * the person can still take it back (#1341).
 */
export type DeliveryState = Exclude<OutboxState, "sent"> | "queued";

/** The state line of a sent message, or null when it needs none. `queued`: it waits behind a running turn. */
export function deliveryState(state: OutboxState | undefined, queued: boolean): DeliveryState | null {
  if (state === undefined) return null;
  if (state !== "sent") return state;
  return queued ? "queued" : null;
}

/** The words of the state line under a message that Eva has not started on yet. */
export function deliveryWords(state: DeliveryState, reason: string | null): string {
  if (state === "queued") return "Waiting for Eva to finish";
  if (state === "sending") return "Sending…";
  if (state === "waiting") return "Not sent, trying again";
  return reason === null ? "Not sent. Check the connection." : `Not sent: ${reason}`;
}

/** The body of an explain request, or null when the step has nothing to explain (#963). */
export function explainBody(
  step: TurnStep,
  input: string | undefined,
  output: string | undefined,
): { kind: "command" | "tool"; input: string; output?: string } | null {
  if ((step.kind !== "command" && step.kind !== "tool") || input === undefined || input.trim() === "") return null;
  return { kind: step.kind, input, ...(output === undefined ? {} : { output }) };
}

/** The lines of the placeholder: about as tall as the input, so the dialog does not jump when the text comes (#963). */
export function explanationRows(input: string | undefined): number {
  const lines = (input ?? "").split("\n").length;
  return Math.min(10, Math.max(4, lines));
}

/** "3 commands": a count with its noun. */
export function counted(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}
