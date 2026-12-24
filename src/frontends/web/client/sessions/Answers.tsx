/** The answers of Eva: a stored one with its actions, and the one of a running turn. */
import { useEffect, useMemo, useState, type ReactElement } from "react";
import type { SessionRecord } from "../api/api.ts";
import { answerActions } from "./answer-actions.ts";
import { tasksOfTurn, tasksStillRun } from "./chat-details.ts";
import { answerKey, noteShown, openListKey, takeShown } from "./shown-messages.ts";
import type { MorphHandoff } from "./bubble-morph-player.ts";
import { answerFiles, counted, wholeMessages, elapsedText, foldSteps, liveFace } from "./conversation-parts.ts";
import { CopyButton } from "../ui/CopyButton.tsx";
import { FileChips } from "../composer/FileChips.tsx";
import { PageFrame } from "../pages/PageFrame.tsx";
import { answerPages } from "../pages/page-frames.ts";
import { Icon } from "../ui/icons.tsx";
import { MarkdownBody } from "../text/MarkdownBody.tsx";
import { RawText } from "../text/RawText.tsx";
import { ReadAloudBar, ReadAloudButton } from "../voice/ReadAloud.tsx";
import { StepFold } from "./TurnSteps.tsx";
import { stateFaces } from "../visor/visor-faces.ts";
import { toWebHtml } from "../text/web-format.ts";
import { shownAnswerText } from "../../../../shared/file-markers.ts";
import { storedSteps, type TurnStep } from "../../../../shared/turn-steps.ts";
import { RawToggle } from "./RawToggle.tsx";
import { EvaMessage } from "./EvaMessage.tsx";

/** A stored answer of Eva, with its actions under it. */
export function StoredAnswer({
  readId,
  owner,
  turn,
  endedWork,
  onShowTasks,
  onRetry,
  onFork,
}: {
  /** The key of the turn, so the read aloud player knows the answer that it reads. */
  readonly readId: string;
  readonly owner: SessionRecord;
  readonly turn: SessionRecord["turns"][number];
  readonly endedWork: ReadonlyMap<string, boolean>;
  readonly onShowTasks: () => void;
  readonly onRetry: () => void;
  readonly onFork: () => void;
}): ReactElement {
  const shown = useShownAnswer(turn.steps, turn.answerText, false);
  // The answer that ran in this page takes this place at the turn end. It does not fade in again (#1053).
  const [settled] = useState(() => takeShown(answerKey(owner.id)));
  // It also grows from the last size of that answer, so its actions come in smoothly (#1331).
  const [morph] = useState<MorphHandoff>(() => (settled ? { takeFrom: answerKey(owner.id) } : {}));
  // A list that the person opened while the turn ran stays open, so the bubble does not shrink (#1535).
  const [listOpen] = useState(() => takeShown(openListKey(owner.id, owner.turns.indexOf(turn))));
  // The answer shows its Markdown source in place of its formatted text (#1393).
  const [raw, setRaw] = useState(false);
  // A closed chat takes no new turn, so it offers no way to start one.
  const { retry: canRetry, fork: canFork } = answerActions(owner, turn);
  // The step list folds the earlier messages of the turn. Read aloud reads them first when the scope is the whole turn.
  const earlier = useMemo(
    () => shown.listed.filter((step) => step.kind === "message" && step !== shown.lastMessage).map((step) => step.text),
    [shown.listed, shown.lastMessage],
  );
  return (
    <EvaMessage face={stateFaces.idle} mode={owner.mode} settled={settled} morph={morph}>
      <AnswerBody
        shown={shown}
        sessionId={owner.id}
        omitted={turn.omittedSteps}
        wholeAnswer={turn.answerText}
        summary={activityOf(turn)}
        listOpen={listOpen}
        endedWork={endedWork}
        vaultLinks={owner.mode === "assistant"}
        raw={raw}
        actions={
          <>
            <div className="answer-actions">
              {canRetry && (
                <button className="ghost" onClick={onRetry} data-tooltip={retryHint}>
                  <Icon name="restart" />
                  Retry
                </button>
              )}
              {canFork && (
                <button className="ghost" onClick={onFork} data-tooltip={forkHint}>
                  <Icon name="fork" />
                  Fork
                </button>
              )}
              {shown.body !== "" && <CopyButton text={shown.body} />}
              {shown.body !== "" && (
                <ReadAloudButton
                  readId={readId}
                  earlier={earlier}
                  // The answer key belongs to the chat: an older turn can take it when the chat opens again.
                  isNew={settled && owner.turns.at(-1) === turn}
                  chatId={owner.id}
                  firstTurn={owner.turns[0] === turn}
                />
              )}
              {shown.body !== "" && <RawToggle raw={raw} onToggle={() => setRaw((on) => !on)} />}
              {/* Information, not an action on the message, so it stands apart at the right (#864). */}
              {turn.taskCount > 0 && (
                <button className="ghost answer-tasks" onClick={onShowTasks}>
                  <Icon name={tasksStillRun(tasksOfTurn(turn.steps, owner.id, endedWork)) ? "sync" : "check"} />
                  {String(turn.taskCount)}
                  {/* A phone shows only the number, so the actions keep one row. A screen reader hears the words. */}
                  <span className="answer-tasks-words">
                    {turn.taskCount === 1 ? " background task" : " background tasks"}
                  </span>
                </button>
              )}
            </div>
            {/* At the bottom of the bubble, while the player reads this answer. */}
            <ReadAloudBar readId={readId} />
          </>
        }
        failure={turn.failure}
      />
    </EvaMessage>
  );
}

// The first line of a tooltip shows in bold (see `Tooltip.tsx`).
const retryHint =
  "Retry\nAsk again for a different answer to the message above. The new answer goes in a new branch, and this answer stays.";
const forkHint =
  "Fork\nStart a new branch from this answer. Write a different message there. The messages above stay as they are.";

/** What an answer card shows: its folded steps, and the last message or, on request, the whole answer. */
interface ShownAnswer {
  readonly listed: readonly TurnStep[];
  readonly lastMessage: TurnStep | undefined;
  /** The text of the card, which Copy copies. */
  readonly body: string;
}

/** The card's owner keeps this, so its context menu copies the same text as its Copy button (#863). */
function useShownAnswer(steps: readonly TurnStep[], wholeAnswer: string, live: boolean): ShownAnswer {
  // The step list shows each earlier message whole, so it is the way to read one. The last message
  // marks where the one before it ends, so the steps keep it until the fold.
  const whole = useMemo(() => wholeMessages(steps, wholeAnswer), [steps, wholeAnswer]);
  const { listed, lastMessage } = foldSteps(whole);
  const fullBody = lastMessage === undefined ? wholeAnswer : lastMessage.text;
  // Each streamed token and each clock tick render every answer, so parse only a changed text.
  const body = useMemo(() => shownAnswerText(fullBody, live), [fullBody, live]);
  return { listed, lastMessage, body };
}

/**
 * The folded steps, the last message in full, and the actions. A new message in a running turn
 * replaces the shown one, and the older one becomes a line of the steps. A turn stored before
 * steps existed has none, so it shows its whole answer text.
 */
function AnswerBody({
  shown,
  sessionId,
  omitted,
  wholeAnswer,
  summary,
  live = false,
  listOpen = false,
  listKey,
  actions,
  failure = null,
  endedWork,
  vaultLinks = false,
  raw = false,
}: {
  readonly shown: ShownAnswer;
  readonly omitted: number;
  /** The chat of a stored answer, so a step's dialog can fetch its details. */
  readonly sessionId?: string;
  /** Every message in full. A step keeps only 200 characters, so the step list takes each earlier message from here. */
  readonly wholeAnswer: string;
  readonly summary?: string;
  readonly live?: boolean;
  /** True when the step list starts open. */
  readonly listOpen?: boolean;
  /** The key of the step list of a running turn. A new key starts a new list, folded. */
  readonly listKey?: string;
  /** The buttons under the answer. */
  readonly actions?: ReactElement;
  /** Why the turn failed, or null. */
  readonly failure?: string | null;
  /** Each Project chat whose result came back, and whether its work failed, for the step dialog. */
  readonly endedWork?: ReadonlyMap<string, boolean>;
  /** True in an Assistant chat: its agent works in the vault root, so a path in a code span opens the Files page. */
  readonly vaultLinks?: boolean;
  /** True while the answer shows its Markdown source in colour (#1393). Copy and read aloud keep the same text. */
  readonly raw?: boolean;
}): ReactElement {
  const { listed, lastMessage, body } = shown;
  const html = useMemo(() => toWebHtml(body, { vaultLinks }), [body, vaultLinks]);
  // A running turn can still change its files, so the buttons come with the stored turn, as in Telegram.
  const files = useMemo(() => (live ? [] : answerFiles(wholeAnswer)), [live, wholeAnswer]);
  // A page comes with the stored turn too: a running turn may still write its file (#1129).
  const pages = useMemo(() => (live ? [] : answerPages(wholeAnswer)), [live, wholeAnswer]);
  return (
    <>
      <StepFold
        key={listKey}
        steps={listed}
        omitted={omitted}
        live={live}
        startsOpen={listOpen}
        {...(listKey === undefined ? {} : { noteOpenAs: listKey })}
        {...(summary === undefined ? {} : { summary })}
        {...(sessionId === undefined ? {} : { sessionId })}
        {...(endedWork === undefined ? {} : { endedWork })}
        vaultLinks={vaultLinks}
        {...(lastMessage === undefined ? {} : { bubble: lastMessage })}
        raw={raw}
      />
      {body !== "" && <MarkdownBody html={html} className="answer-body" copy={!live} live={live} hidden={raw} />}
      {body !== "" && raw && <RawText path="message.md" text={body} wrap className="message-raw" />}
      {pages.map((path) => (
        <PageFrame key={path} path={path} />
      ))}
      <FileChips files={files} download />
      {failure !== null && <div className="turn-failure">The turn failed: {failure}</div>}
      {actions}
    </>
  );
}

/** A running turn keeps the same window of steps as a stored one, so both show the same lines. */
export function LiveAnswer({
  sessionId,
  turnCount,
  steps,
  mode,
  startedAt,
}: {
  readonly sessionId: string;
  /** The stored turns. A queued message starts the next turn in the same element, so each turn notes its answer. */
  readonly turnCount: number;
  /** The steps so far, with the block that the engine writes now as the last message. */
  readonly steps: readonly TurnStep[];
  readonly mode: SessionRecord["mode"];
  /** When the turn started, or null after its end, while the stored turn has not come yet. */
  readonly startedAt: number | null;
}): ReactElement {
  // A tick of the clock renders the branch again, so compute this only when a step arrives.
  const shown = useMemo(() => storedSteps(steps), [steps]);
  const wholeAnswer = useMemo(
    () =>
      steps
        .filter((step) => step.kind === "message")
        .map((step) => step.text)
        .join("\n\n"),
    [steps],
  );
  const hasText = steps.some((step) => step.kind === "message");
  const answer = useShownAnswer(shown.steps, wholeAnswer, true);
  // The stored answer grows from the last size of this one.
  const morph = useMemo<MorphHandoff>(() => ({ noteAs: answerKey(sessionId) }), [sessionId]);
  // The stored answer takes its place at the turn end.
  useEffect(() => {
    noteShown(answerKey(sessionId));
  }, [sessionId, turnCount]);
  return (
    <EvaMessage face={liveFace(hasText, mode)} mode={mode} live morph={morph}>
      <AnswerBody
        shown={answer}
        omitted={shown.omittedSteps}
        wholeAnswer={wholeAnswer}
        live
        listKey={openListKey(sessionId, turnCount)}
        vaultLinks={mode === "assistant"}
      />
      {startedAt !== null && (
        <div className="working">
          <span className="dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          Working · {elapsedText(Date.now() - startedAt)}
        </div>
      )}
    </EvaMessage>
  );
}

/** "3 commands, 1 tool": what a turn did, with each zero part left out. */
function activityOf(turn: SessionRecord["turns"][number]): string {
  const tools = turn.toolCount - turn.commandCount;
  return [
    ...(turn.commandCount > 0 ? [counted(turn.commandCount, "command")] : []),
    ...(tools > 0 ? [counted(tools, "tool")] : []),
  ].join(", ");
}
