/**
 * A permission request in the chat that asks: an amber card with Eva's firm face beside it.
 * A request with the model's questions shows them as a form in the same card (issue #544).
 * A request that runs a step has a Command tab and an Explanation tab. Eva asks the fast model for
 * the explanation as soon as the card shows, so it is ready when the person opens the tab (#1324).
 * On a phone, the cards form a bottom sheet at the end of the chat, above the composer, with full-width buttons.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import type { ApprovalQuestion, QuestionAnswers } from "../../../../shared/events.ts";
import { approvalExplains, toolCategory, type OutwardActionCategory } from "../../../../shared/outward-actions.ts";
import { api, type PendingApproval } from "../api/api.ts";
import { goTo } from "../ui/back-layers.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { settingsHash } from "../settings/settings-routes.ts";
import { pickOption } from "../../../../shared/questions.ts";
import { alwaysAllowWords, approvalTitle, questionAnswers, type QuestionDraft } from "./approvals.ts";
import { explanationRows } from "./conversation-parts.ts";
import { Icon } from "../ui/icons.tsx";
import { ButtonSpinner, ProgressBar } from "../ui/Loading.tsx";
import { errorText } from "../settings/SettingsParts.tsx";
import { ExplanationPanel, type Explanation } from "./StepExplanation.tsx";
import { Tabs } from "../ui/Tabs.tsx";
import { Visor } from "../visor/Visor.tsx";
import { stateFaces } from "../visor/visor-faces.ts";

/** "always" allows the request and sets each of its categories to Allow in Settings. */
export type ApprovalAnswer = "allow" | "deny" | "always";

/** The pending approvals, and what the views do with them. */
export interface ChatApprovals {
  readonly pending: readonly PendingApproval[];
  /** The answers go with "allow" for a request with questions. */
  readonly onAnswer: (requestId: string, answer: ApprovalAnswer, answers?: QuestionAnswers) => Promise<void>;
  /** A view names the sessions it shows, so the page gives the other approvals a notice. */
  readonly onShowChat: (sessionIds: readonly string[]) => void;
}

/** Tells the page which sessions are on screen, and that none are once the view goes. */
export function useShownChat(onShowChat: ChatApprovals["onShowChat"], sessionIds: readonly string[]): void {
  // A string key: the array is new at each render, and its content is what counts.
  // A layout effect, so the first frame of a chat never shows its request as a card and as a notice.
  const key = sessionIds.join("\n");
  useLayoutEffect(() => {
    onShowChat(key === "" ? [] : key.split("\n"));
    return () => onShowChat([]);
  }, [key, onShowChat]);
}

/** Every request of one branch, oldest first. */
export function ApprovalRequests({
  approvals,
  place,
  onAnswer,
}: {
  readonly approvals: readonly PendingApproval[];
  /** The clone or the chat that asks. */
  readonly place: string;
  readonly onAnswer: ChatApprovals["onAnswer"];
}): ReactElement {
  return (
    <div className="approval-requests">
      {approvals.map((approval) => (
        <ApprovalCard key={approval.requestId} approval={approval} place={place} onAnswer={onAnswer} />
      ))}
    </div>
  );
}

function ApprovalCard({
  approval,
  place,
  onAnswer,
}: {
  readonly approval: PendingApproval;
  readonly place: string;
  readonly onAnswer: ChatApprovals["onAnswer"];
}): ReactElement {
  // A second tap while the answer travels must not send it again.
  const [answering, setAnswering] = useState(false);
  const answer = (choice: ApprovalAnswer, answers?: QuestionAnswers): void => {
    setAnswering(true);
    void onAnswer(approval.requestId, choice, answers).finally(() => setAnswering(false));
  };
  const questions = approval.questions;
  return (
    <div className="msg">
      <Visor size={28} face={stateFaces.asksPermission} />
      <section
        className="approval-card"
        aria-label={questions === undefined ? "Eva asks for permission" : "Eva asks you a question"}
      >
        <div className="approval-head">
          <span className="status-pill needs-you">Needs you</span>
          <span className="approval-place">{place}</span>
        </div>
        <h2>{approvalTitle(approval.toolName, questions)}</h2>
        {questions === undefined ? (
          <PermissionBody
            requestId={approval.requestId}
            toolName={approval.toolName}
            summary={approval.summary}
            categories={approval.categories ?? []}
            answering={answering}
            onAnswer={answer}
          />
        ) : (
          <QuestionForm requestId={approval.requestId} questions={questions} answering={answering} onAnswer={answer} />
        )}
      </section>
    </div>
  );
}

function PermissionBody({
  requestId,
  toolName,
  summary,
  categories,
  answering,
  onAnswer: answer,
}: {
  readonly requestId: string;
  readonly toolName: string;
  readonly summary: string;
  /** The action categories of the request. Only a request with some can be allowed for good. */
  readonly categories: readonly OutwardActionCategory[];
  readonly answering: boolean;
  readonly onAnswer: (choice: ApprovalAnswer) => void;
}): ReactElement {
  const [confirming, setConfirming] = useState(false);
  const [tab, setTab] = useState("input");
  const explains = approvalExplains(toolName, summary);
  const explanation = useApprovalExplanation(requestId, explains);
  const input = (
    <pre className="approval-input">
      <code>{summary}</code>
    </pre>
  );
  return (
    <>
      {explains ? (
        <Tabs
          label="The request"
          // The explanation comes with no tap. Only the shown panel takes room, so Allow once and Deny stay put.
          fit
          selected={tab}
          onSelect={setTab}
          tabs={[
            { id: "input", label: toolCategory(toolName) === "command" ? "Command" : "Details", content: input },
            {
              id: "explanation",
              label: "Explanation",
              content: (
                <ExplanationPanel
                  state={explanation.state}
                  rows={explanationRows(summary)}
                  onRetry={explanation.retry}
                />
              ),
            },
          ]}
        />
      ) : (
        input
      )}
      <div className="approval-actions">
        <button className="primary" disabled={answering} onClick={() => answer("allow")}>
          <Icon name="check" /> Allow once
        </button>
        {categories.length > 0 && (
          <button className="ghost" disabled={answering} onClick={() => setConfirming(true)}>
            Do not ask again
          </button>
        )}
        <button className="danger" disabled={answering} onClick={() => answer("deny")}>
          Deny
        </button>
      </div>
      {confirming && (
        <AlwaysDialog
          categories={categories}
          answering={answering}
          onClose={() => setConfirming(false)}
          // The dialog stays while the answer travels. It goes with the card when the answer
          // succeeds, and stays for a new press or Cancel when it fails.
          onConfirm={() => answer("always")}
        />
      )}
    </>
  );
}

/** The explanation of a request, asked once when the card shows. The core keeps one answer for each request. */
function useApprovalExplanation(
  requestId: string,
  explains: boolean,
): { readonly state: Explanation; readonly retry: () => void } {
  const [state, setState] = useState<Explanation>("idle");
  const shown = useRef(true);
  const ask = useCallback((): void => {
    setState("loading");
    api.explainApproval(requestId).then(
      ({ text }) => {
        if (shown.current) setState({ text });
      },
      (error: unknown) => {
        if (shown.current) setState({ failed: errorText(error) });
      },
    );
  }, [requestId]);
  useEffect(() => {
    shown.current = true;
    if (explains) ask();
    return () => {
      shown.current = false;
    };
  }, [ask, explains]);
  return { state, retry: ask };
}

/** The question before "Do not ask again": it names each action and links to the levels in Settings. */
function AlwaysDialog({
  categories,
  answering,
  onClose,
  onConfirm,
}: {
  readonly categories: readonly OutwardActionCategory[];
  readonly answering: boolean;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}): ReactElement {
  const words = alwaysAllowWords(categories);
  const settingsAddress = settingsHash({ section: "engines", item: "outward-actions" });
  return (
    <Dialog label="Do not ask again" closeLabel="Cancel" onClose={onClose} closeDisabled={answering}>
      <h2>Do not ask again?</h2>
      <p>
        {words.lead} {words.tail}{" "}
        <a
          href={settingsAddress}
          onClick={(event) => {
            // The dialog owns a history layer, and closing it steps the history back. The move
            // goes through the app's own routing, which waits for that step.
            event.preventDefault();
            onClose();
            goTo(settingsAddress);
          }}
        >
          Settings
        </a>
        .
      </p>
      <div className="button-row">
        <button className="primary" disabled={answering} aria-busy={answering} onClick={onConfirm}>
          {answering && <ButtonSpinner />} Do not ask again
        </button>
      </div>
      {answering && <ProgressBar label="Eva saves the level." />}
    </Dialog>
  );
}

/** Each question with its options, and a field for the person's own answer. Send waits for every answer. */
function QuestionForm({
  requestId,
  questions,
  answering,
  onAnswer: answer,
}: {
  readonly requestId: string;
  readonly questions: readonly ApprovalQuestion[];
  readonly answering: boolean;
  readonly onAnswer: (choice: ApprovalAnswer, answers?: QuestionAnswers) => void;
}): ReactElement {
  const [drafts, setDrafts] = useState<QuestionDraft[]>(() => questions.map(() => ({ selected: [], other: "" })));
  const change = (index: number, next: Partial<QuestionDraft>): void => {
    setDrafts((current) => current.map((draft, at) => (at === index ? { ...draft, ...next } : draft)));
  };
  const answers = questionAnswers(questions, drafts);
  // A form, so Enter in an own-answer field sends the answers.
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (answers !== null && !answering) answer("allow", answers);
      }}
    >
      {questions.map((question, index) => {
        const draft = drafts[index] ?? { selected: [], other: "" };
        // The request id keeps two cards of one page from sharing a radio group.
        const group = `question-${requestId}-${String(index)}`;
        return (
          <fieldset key={group} className="question">
            <legend>
              {question.header !== "" && <span className="pill">{question.header}</span>}
              <span className="question-text">{question.question}</span>
            </legend>
            {question.options.map((option, optionIndex) => (
              <label key={optionIndex} className="question-option">
                <input
                  type={question.multiSelect ? "checkbox" : "radio"}
                  name={group}
                  checked={draft.selected.includes(optionIndex)}
                  disabled={answering}
                  // A choice and own text never both show: only one of them would reach the model.
                  onChange={() =>
                    change(index, {
                      selected: pickOption(draft.selected, optionIndex, question.multiSelect),
                      other: "",
                    })
                  }
                />
                <span className="question-option-text">
                  <span>{option.label}</span>
                  {option.description !== "" && <span className="field-hint">{option.description}</span>}
                </span>
              </label>
            ))}
            <label className="field">
              <span className="field-hint">Or write your own answer in place of a choice.</span>
              <input
                type="text"
                value={draft.other}
                disabled={answering}
                onChange={(event) => {
                  const other = event.target.value;
                  change(index, other.trim() === "" ? { other } : { other, selected: [] });
                }}
              />
            </label>
          </fieldset>
        );
      })}
      <div className="approval-actions">
        <button type="submit" className="primary" disabled={answering || answers === null} aria-busy={answering}>
          {answering ? <ButtonSpinner /> : <Icon name="check" />} Send answers
        </button>
        <button type="button" className="ghost" disabled={answering} onClick={() => answer("deny")}>
          Skip
        </button>
      </div>
      {answering && <ProgressBar label="Eva sends your answers." />}
    </form>
  );
}

/** One line for each request of a chat that is not on screen. It names the chat and opens it. */
export function ApprovalNotice({
  entries,
}: {
  readonly entries: readonly {
    readonly requestId: string;
    /** The words before the place, such as "Eva has a question in". */
    readonly words: string;
    readonly place: string;
    readonly open: () => void;
  }[];
}): ReactElement | null {
  if (entries.length === 0) return null;
  return (
    <section className="approval-notice" aria-label="Chats that wait for you" aria-live="polite">
      {entries.map((entry) => (
        <div key={entry.requestId} className="approval-notice-item">
          <span className="status-pill needs-you">Needs you</span>
          <span className="approval-notice-text">
            {entry.words} <strong>{entry.place}</strong>
          </span>
          <button className="ghost" aria-label={`Open ${entry.place}`} onClick={entry.open}>
            Open
          </button>
        </div>
      ))}
    </section>
  );
}
