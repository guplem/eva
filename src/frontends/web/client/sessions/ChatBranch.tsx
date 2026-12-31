import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { api, type ChatBlocker, type SessionRecord } from "../api/api.ts";
import type { AnswerActions } from "./AnswerActions.tsx";
import { ApprovalRequests, type ChatApprovals } from "./ApprovalCard.tsx";
import { approvalPlace } from "./approvals.ts";
import {
  branchesAfter,
  branchesAtStart,
  switcherNames,
  pathOf,
  stepKey,
  type BranchState,
  type PathStep,
} from "./branch-path.ts";
import { historyNotice } from "./branch-choices.ts";
import { BranchSwitcher, type ShownBranch } from "./Branches.tsx";
import { endedProjectWork, tasksOfTurn } from "./chat-details.ts";
import { Composer } from "../composer/Composer.tsx";
import { storedChoices } from "../composer/chat-choices.ts";
import { unsentTexts } from "../composer/page-unsent-texts.ts";
import { FullChatNotice } from "./FullChatNotice.tsx";
import {
  composerPlaceholder,
  counted,
  keptPending,
  newMessageId,
  notInTurn,
  runningMessages,
  turnStartTime,
  isWorking,
  heldSteps,
  sentTurnCount,
  shownOutbox,
} from "./conversation-parts.ts";
import { outbox, useOutbox } from "../composer/page-outbox.ts";
import { editableMessage } from "../composer/attachments.ts";
import { pendingFiles } from "../composer/pending-files.ts";
import { useShowError } from "../ui/show-error.ts";
import { Icon } from "../ui/icons.tsx";
import { stepsWithDraft, type LiveState } from "../api/live-state.ts";
import { runningCount, TasksDialog, tasksOf } from "./ChatPanel.tsx";
import { NewChatGreeting, NewChatSetup } from "../new-chat/NewChatGreeting.tsx";
import { chatReplies } from "../composer/suggested-replies.ts";
import { chatKind } from "../../../../shared/chat-kind.ts";
import { fromSchedule, personWords, type TurnWords } from "../../../../shared/project-report.ts";
import { describeUsageLimit, hasReset } from "../../../../shared/usage-limit.ts";
import { displayFormat } from "../ui/display-format.ts";
import { ScheduledPrompt } from "./ScheduledPrompt.tsx";
import { type DeliveryActions, deliveryOf, UserMessage } from "./UserMessage.tsx";
import { ProjectReportCard } from "./ProjectReportCard.tsx";
import { TurnNotes } from "./TurnNotes.tsx";
import { StoredAnswer, LiveAnswer } from "./Answers.tsx";
import { noteSend } from "./send-room.ts";
import { useTurnEndNotice, useTurnRuns, useStartTime } from "./turn-hooks.ts";

export function ChatBranch({
  session,
  tree,
  states,
  onShow,
  live,
  onChanged,
  approvals,
  blocker,
  voiceNotes,
  projectTitle,
  forkedFrom,
  answers,
  aboveComposer,
}: {
  session: SessionRecord;
  /** The chat and its forks, the chat first. */
  tree: readonly SessionRecord[];
  states: ReadonlyMap<string, BranchState>;
  onShow: ShownBranch["show"];
  live: LiveState;
  onChanged: () => Promise<void>;
  approvals: Pick<ChatApprovals, "pending" | "onAnswer">;
  blocker: ChatBlocker | null;
  voiceNotes: boolean;
  projectTitle: string | null;
  /** The note of a chat that came from another clone, with the chat to link, or null. */
  forkedFrom: { readonly text: string; readonly chatId: string | null } | null;
  /** Retry and Fork of an answer. The branch map shares them, so the view draws their questions. */
  answers: AnswerActions;
  aboveComposer: ReactNode;
}): ReactElement {
  const waiting = approvals.pending.filter((approval) => approval.sessionId === session.id);
  const turnCount = session.turns.length;
  // A task of project work ends when its result comes back to this chat or a fork of it.
  const endedWork = useMemo(() => endedProjectWork(tree.flatMap((chat) => chat.turns)), [tree]);
  // The page's outbox keeps each sent message, also the first one of the New chat page (#945).
  const sent = useOutbox(session.id);
  // The ids whose take-back request runs now (#1341).
  const takingBack = useRef(new Set<string>());
  /** The answer whose tasks the dialog shows, or "running" for the tasks of the running turn. */
  const [shownTasks, setShownTasks] = useState<PathStep<SessionRecord> | "running" | null>(null);
  const path = pathOf(session, tree);
  const names = switcherNames(tree);
  const start = branchesAtStart(session, tree);
  const closeTasks = useCallback(() => setShownTasks(null), []);
  const historyNote = historyNotice(session);
  const tasks = tasksOf(live.tasks, [session.id]);
  // The side panel hides on a phone, so a running task also shows here.
  const running = runningCount(tasks);
  const showError = useShowError();
  const liveSteps = live.steps[session.id];
  const turnRuns = useTurnRuns(liveSteps !== undefined, turnCount);
  const nextTurnCount = sentTurnCount(turnCount, turnRuns);
  const pending = keptPending(shownOutbox(sent, turnCount, nextTurnCount), turnCount);
  const working = isWorking({ live: liveSteps !== undefined, turnRuns, pending, turnCount });
  const draft = live.drafts[session.id];
  const ended = live.endedSteps[session.id] ?? null;
  // Each tick of the clock renders the branch again, so join the draft only when a step or a piece arrives.
  const answerSteps = useMemo(
    () => heldSteps(ended, liveSteps === undefined ? undefined : stepsWithDraft(liveSteps, draft), turnRuns),
    [ended, liveSteps, draft, turnRuns],
  );
  // The core says what the running turn shows, so a message that another sender sent shows too (#804).
  const turnMessages = runningMessages(live.messages[session.id], turnCount, {
    live: liveSteps !== undefined,
    turnRuns,
  });
  const ownPending = notInTurn(pending, turnMessages);
  const seenAt = useStartTime(working);
  // The core sends the start, so the time does not start again at 0 when the person opens the chat again
  // (#1226). Only while the core runs the turn: after its end, the newest message is of the ended turn.
  const startedAt = turnStartTime(liveSteps === undefined ? [] : turnMessages, seenAt, Date.now());

  // Only the stored turn of a message clears it. A message sent during a turn outlives that turn.
  useEffect(() => {
    outbox.forget(session.id, turnCount);
  }, [session.id, turnCount]);
  // A message that Eva took when the network came back waits beyond the turns that ended meanwhile.
  useEffect(() => {
    outbox.noteTurnCount(session.id, nextTurnCount);
  }, [session.id, nextTurnCount]);
  // A turn that holds a message's id confirms it, even when the answer of its send got lost.
  const startedTurns = live.messages[session.id];
  useEffect(() => {
    if (startedTurns !== undefined) outbox.confirm(session.id, startedTurns);
  }, [session.id, startedTurns]);
  // The stored turn shows the answer, or why the turn failed, so the notice waits for it.
  const turnEnd = useTurnEndNotice(turnRuns);
  const usageLimit = live.usageLimits[session.id];
  const notes = live.notes[session.id] ?? [];
  // Only the newest answer offers its replies, and only while the chat waits for the person (#1127).
  const replies = chatReplies({
    kind: chatKind(session),
    closed: session.closed,
    busy: working || turnRuns || liveSteps !== undefined || pending.length > 0 || waiting.length > 0,
    newest: path.at(-1)?.turn,
  });

  // The outbox sends the message, and tries again on a bad connection. So the box clears at once.
  const send = (message: string): Promise<boolean> => {
    noteSend(session.id);
    outbox.add({ sessionId: session.id, text: message, id: newMessageId(), turnCount: nextTurnCount });
    return Promise.resolve(true);
  };

  /**
   * Takes back a message that Eva has not started on, and gives its text. A message that she has
   * waits behind her turn, so she lets it go first. Once she started on it, it stays (#1341).
   */
  const takeBack = async (id: string): Promise<string | null> => {
    const entry = sent.find((candidate) => candidate.id === id);
    // A second tap while the first one waits would only hear that the message is gone.
    if (entry === undefined || takingBack.current.has(id)) return null;
    takingBack.current.add(id);
    try {
      // A "Not sent" message can have reached Eva when only its answer got lost, so she lets it go too. With no
      // network, the edit still goes on, as it did before (#945).
      const ask = api.withdrawMessage(session.id, id);
      const withdrawn =
        entry.state === "sent"
          ? (await ask).withdrawn
          : await ask.then(
              (answer) => answer.withdrawn,
              () => true,
            );
      if (!withdrawn) throw new Error("Eva already started on this message, so it stays.");
    } finally {
      takingBack.current.delete(id);
    }
    outbox.remove(id);
    return entry.text;
  };
  const deliveryActions: DeliveryActions = {
    // The box gets the text and the files again, so the person changes the message and sends it again.
    edit: (id) => {
      takeBack(id)
        .then((text) => {
          if (text === null) return;
          const { text: words, files } = editableMessage(text);
          // A message of files only has no words, and an empty restore would put a blank paragraph in the box.
          if (words.trim() !== "") unsentTexts.restore(session.id, words);
          pendingFiles.offer(session.id, files);
        })
        .catch(showError);
    },
    cancel: (id) => {
      takeBack(id).catch(showError);
    },
  };

  /** Runs an action on the branch, and shows its failure. */
  const runAction = (action: () => Promise<unknown>): void => {
    action()
      .then(onChanged)
      .catch((caught: unknown) => {
        showError(caught);
      });
  };

  return (
    <section className="branch" aria-label={`Branch ${session.title}`}>
      {forkedFrom !== null && (
        // A chat from another clone shows none of its parent's turns, so the note says where they are.
        <p className="field-hint forked-from">
          {forkedFrom.chatId === null ? (
            forkedFrom.text
          ) : (
            <a href={`#/chat/${encodeURIComponent(forkedFrom.chatId)}`}>{forkedFrom.text}</a>
          )}
        </p>
      )}
      {historyNote !== null && (
        <div className="callout" role="status">
          {historyNote}
        </div>
      )}
      {start !== null && (
        <BranchSwitcher point={start} names={names} states={states} label="Branches from the start" onShow={onShow} />
      )}
      {path.map((step, position) => {
        const { turn, index } = step;
        const owner = step.session;
        const point = branchesAfter(path, position, session, tree);
        return (
          <div key={stepKey(owner.id, index)} style={{ display: "contents" }}>
            <TurnWordsView turn={turn} turnKey={stepKey(owner.id, index)} />
            <StoredAnswer
              readId={stepKey(owner.id, index)}
              owner={owner}
              turn={turn}
              endedWork={endedWork}
              onShowTasks={() => setShownTasks(step)}
              onRetry={() => answers.retry(owner, index)}
              onFork={() => answers.fork(owner, index)}
            />
            <TurnNotes notes={turn.notes} />
            {point !== null && (
              <BranchSwitcher
                point={point}
                names={names}
                states={states}
                label={`Branches after answer ${String(position + 1)}`}
                // The page keeps the fork point in view, so the person sees what changed below it.
                onShow={(id) => onShow(id, stepKey(owner.id, index))}
              />
            )}
          </div>
        );
      })}
      {ownPending
        .filter((message) => message.turnCount === turnCount)
        .map((message, index) => (
          <UserMessage
            key={message.id ?? `sent-${String(index)}`}
            text={message.text}
            delivery={deliveryOf(message, false, deliveryActions)}
          />
        ))}
      {/* As its stored turn will show it, so nothing changes at the turn end. */}
      {turnMessages.map((message) => (
        <TurnWordsView key={`running-${String(message.turnIndex)}`} turn={message} turnKey={undefined} />
      ))}
      {/* A live region on the streaming text would read the whole answer again at each token. */}
      <span className="visually-hidden" role="status">
        {turnEnd}
      </span>
      {/* After the turn ends, its answer stays without the clock until the stored turn takes its place. */}
      {(working || answerSteps !== null) && (
        <LiveAnswer
          sessionId={session.id}
          turnCount={turnCount}
          steps={answerSteps ?? []}
          mode={session.mode}
          startedAt={working ? startedAt : null}
        />
      )}
      {/* A message sent during a turn waits for that turn to end, so it shows below the running answer. */}
      {ownPending
        .filter((message) => message.turnCount > turnCount)
        .map((message, index) => (
          <UserMessage
            key={message.id ?? `queued-${String(index)}`}
            text={message.text}
            delivery={deliveryOf(message, true, deliveryActions)}
          />
        ))}
      {waiting.length > 0 && (
        <ApprovalRequests approvals={waiting} place={approvalPlace(session)} onAnswer={approvals.onAnswer} />
      )}
      {running > 0 && (
        <button className="running-tasks ghost" onClick={() => setShownTasks("running")}>
          <Icon name="sync" />
          {counted(running, "background task")} running
        </button>
      )}
      {shownTasks === "running" && <TasksDialog tasks={tasks} empty="No task runs now." onClose={closeTasks} />}
      {shownTasks !== null && shownTasks !== "running" && (
        <TasksDialog
          tasks={tasksOfTurn(shownTasks.turn.steps, shownTasks.session.id, endedWork)}
          total={shownTasks.turn.taskCount}
          // The chat details show only the tasks that run now, so this list says why its tasks ended.
          note="This answer started these tasks, such as a subagent, a long command or a Project chat. Only a Project chat keeps running after the answer."
          // An older answer comes with no steps, to keep the session list small.
          empty="Eva no longer keeps the details of these tasks."
          onClose={closeTasks}
        />
      )}
      <TurnNotes notes={notes} live />
      {usageLimit !== undefined && !hasReset(usageLimit, new Date()) && (
        <div className={`usage-limit ${usageLimit.status}`} role="status">
          {describeUsageLimit(usageLimit, new Date(), undefined, displayFormat().clock)}
        </div>
      )}
      {session.parentId === null &&
        turnCount === 0 &&
        pending.length === 0 &&
        !working &&
        (blocker !== null ? (
          // A project chat needs the engine and the vault too.
          <NewChatSetup blocker={blocker} />
        ) : (
          // The suggestions are Assistant work; a project chat stays a plain harness (AGENTS.md).
          session.mode === "assistant" && (
            <NewChatGreeting
              onPick={(text) => void send(text)}
              draftKey={session.id}
              summary={session.firstMessageDraft ?? null}
            />
          )
        ))}
      {/* A closed chat takes no message, and its own callout already says what to do. */}
      {!session.closed && (
        <FullChatNotice sessionId={session.id} turns={path.map((step) => step.turn)} onChanged={onChanged} />
      )}
      {session.closed ? (
        // Eva reused the clone of this chat for a new chat (issue 521), so a message here would run on other work.
        <div className="callout" role="status">
          Eva closed this chat to reuse its clone. You can read it, but it takes no new message. Start a new chat in the
          project to go on.
        </div>
      ) : (
        <Composer
          session={session}
          draftKey={session.id}
          filesKey={session.id}
          choices={storedChoices(session.id)}
          running={working}
          onSend={send}
          onStop={() => runAction(() => api.stop(session.id))}
          onChanged={onChanged}
          blocker={blocker}
          voiceNotes={voiceNotes}
          placeholder={composerPlaceholder(projectTitle)}
          suggestions={replies}
          above={aboveComposer}
        />
      )}
    </section>
  );
}

/**
 * Who wrote the message of a turn, and what: a card for each project work result, and the person's
 * words. A running turn shows its message with it too. Without `turnKey`, the branch map cannot scroll to it.
 */
function TurnWordsView({
  turn,
  turnKey,
}: {
  readonly turn: TurnWords;
  readonly turnKey: string | undefined;
}): ReactElement {
  const words = personWords(turn);
  return (
    <>
      {/* A project work result shows as a card of the Project side, not as a message of the person. */}
      {turn.projectReports?.map((report) => (
        <ProjectReportCard
          key={report.projectSessionId}
          report={report}
          turnKey={words === null ? turnKey : undefined}
        />
      ))}
      {words !== null &&
        (fromSchedule(turn) ? (
          <ScheduledPrompt prompt={words} turnKey={turnKey} />
        ) : (
          <UserMessage text={words} fromEva={turn.fromEva === true} turnKey={turnKey} />
        ))}
    </>
  );
}
