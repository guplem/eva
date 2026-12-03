/**
 * The steps of an answer, folded into one line: a count of the steps, the last step, a count of
 * the messages and an arrow. A tap opens the list. A message shows its whole text, under the face of Eva, and a
 * link can hide every other step. Each other step is one line, where a pill says what the step
 * did, and plain text says what it did it to, such as the file that it read. A tap on a step
 * opens a dialog with all of it: where the tool comes from, its description, and its whole input
 * and output, each in a fold. A second tab explains the step in plain words, asked from a model on its first tap.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from "react";
import { shownAnswerText } from "../../../shared/file-markers.ts";
import type { StepDetail, TurnStep } from "../../../shared/turn-steps.ts";
import { api } from "./api.ts";
import { Dialog } from "./Dialog.tsx";
import {
  commandFailure,
  explainBody,
  explanationRows,
  hasToolDetails,
  inputFields,
  missingDetail,
  stepHasPill,
  stepIcon,
  stepOrigin,
  stepParts,
  stepState,
} from "./conversation-parts.ts";
import { Icon } from "./icons.tsx";
import { ProgressBar } from "./Loading.tsx";
import { MarkdownBody } from "./MarkdownBody.tsx";
import { Tabs } from "./Tabs.tsx";
import { errorText } from "./SettingsParts.tsx";
import { toWebHtml } from "./web-format.ts";

function counted(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

/** The pill and the text of one step. The pill is a word, so a failed step shows by more than colour. */
function StepParts({ step }: { readonly step: TurnStep }): ReactElement {
  const { action, detail } = stepParts(step);
  if (!stepHasPill(step)) {
    return (
      <span className="step-text step-message">
        <span className="visually-hidden">{action}: </span>
        {detail}
      </span>
    );
  }
  return (
    <>
      <span className={`pill step-pill${step.isError ? " failed" : ""}`}>
        {action}
        {step.isError && <span className="visually-hidden"> (failed)</span>}
      </span>{" "}
      {detail !== "" && <span className="step-text">{detail}</span>}
    </>
  );
}

export function StepFold({
  steps,
  omitted = 0,
  live = false,
  summary,
  sessionId,
  endedWork,
  vaultLinks = false,
  bubble,
}: {
  /** Each message holds its whole text. */
  readonly steps: readonly TurnStep[];
  readonly omitted?: number;
  /** A running turn shows its list open, so the person sees each step arrive. */
  readonly live?: boolean;
  /** What the turn did, such as "1 command, 1 tool", as the line's hover text. */
  readonly summary?: string;
  /** The chat of a stored answer. Its steps carry no details, so the dialog fetches them. */
  readonly sessionId?: string;
  /** Each Project chat whose result came back, and whether its work failed. */
  readonly endedWork?: ReadonlyMap<string, boolean>;
  /** True in an Assistant chat, so a path in a message opens the Files page, as in the answer. */
  readonly vaultLinks?: boolean;
  /** The message that the answer shows below in full. A step after it keeps it in the list, as one line. */
  readonly bubble?: TurnStep;
}): ReactElement | null {
  const [open, setOpen] = useState(live);
  const [onlyMessages, setOnlyMessages] = useState(false);
  const [shown, setShown] = useState<TurnStep | null>(null);
  const listId = useId();
  const total = steps.length + omitted;
  if (total === 0) return null;
  const last = steps.at(-1);
  const failed = steps.some((step) => step.isError);
  const messages = steps.filter((step) => step.kind === "message" && step !== bubble).length;
  // With no other step, the link would hide nothing.
  const canFilter = messages > 0 && messages < total;
  const shownSteps = canFilter && onlyMessages ? steps.filter((step) => step.kind === "message") : steps;
  // A live step changes as its output arrives, so the dialog follows the newest copy of the shown step.
  const current = shown === null ? null : (steps.find((step) => step.id !== null && step.id === shown.id) ?? shown);
  return (
    <div className="step-fold">
      <button
        className="steps-line"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`${open ? "Hide" : "Show"} ${counted(total, "step")}${messages > 0 ? `, ${counted(messages, "message")}` : ""}`}
        data-tooltip={summary}
        onClick={() => setOpen((isOpen) => !isOpen)}
      >
        <span className={failed ? "failed" : undefined}>
          <Icon name={failed ? "alert" : live ? "sync" : "check"} />
        </span>
        {/* The line shows only the last step. This count says that it sums up more, and the list holds the rest. */}
        {total > 1 && <span className="pill step-pill steps-count">{counted(total, "step")}</span>}
        {last !== undefined && (
          <span className="steps-last">
            <StepParts step={last} />
          </span>
        )}
        {messages > 0 && <span className="pill step-pill steps-messages">{counted(messages, "message")}</span>}
        <span className={`steps-arrow${open ? " open" : ""}`}>
          <Icon name="down" />
        </span>
      </button>
      {open && (
        <ol className="step-list" id={listId} aria-label="Steps">
          {omitted > 0 && !(canFilter && onlyMessages) && (
            <li className="muted">{counted(omitted, "step")} not kept.</li>
          )}
          {shownSteps.map((step, index) =>
            step.kind === "message" && step !== bubble ? (
              <WholeMessage
                key={`${step.id ?? ""}-${String(index)}`}
                text={step.text}
                live={live}
                vaultLinks={vaultLinks}
              />
            ) : (
              <li key={`${step.id ?? ""}-${String(index)}`} className={step.isError ? "failed" : undefined}>
                <button className="step-row" aria-haspopup="dialog" onClick={() => setShown(step)}>
                  <Icon name={stepIcon(step)} />
                  <StepParts step={step} />
                </button>
              </li>
            ),
          )}
          {canFilter && (
            <li className="step-filter">
              <button className="link-button" onClick={() => setOnlyMessages((only) => !only)}>
                {onlyMessages ? "Show the commands too" : "Show only the messages"}
              </button>
            </li>
          )}
        </ol>
      )}
      {current !== null && (
        <StepDialog
          // The dialog reads its details once. A new step, or the end of the turn, starts a new read.
          key={`${current.id ?? ""}-${String(live)}`}
          step={current}
          live={live}
          {...(endedWork === undefined ? {} : { endedWork })}
          {...(sessionId === undefined ? {} : { sessionId })}
          onClose={() => setShown(null)}
        />
      )}
    </div>
  );
}

/** A message of the step list. It already shows all of its text, so it opens no dialog. */
function WholeMessage({
  text,
  live,
  vaultLinks,
}: {
  readonly text: string;
  readonly live: boolean;
  readonly vaultLinks: boolean;
}): ReactElement {
  // A text that stays cut can end inside a file marker, so the cut line is hidden as while it streams.
  const html = useMemo(
    () => toWebHtml(shownAnswerText(text, live || text.endsWith("…")), { vaultLinks }),
    [text, live, vaultLinks],
  );
  return (
    <li className="step-whole-message">
      <span className="step-message-head">
        <Icon name="eve" />
        Message
      </span>
      <MarkdownBody html={html} className="answer-body step-message-body" copy={!live} live={live} />
    </li>
  );
}

type Details = StepDetail | "loading" | { readonly failed: string };
type Explanation = "idle" | "loading" | { readonly text: string } | { readonly failed: string };

/**
 * Everything about one step. A live step carries its input and output. A stored one does not,
 * because the session list stays small, so the dialog fetches them.
 */
function StepDialog({
  step,
  live,
  sessionId,
  endedWork,
  onClose,
}: {
  readonly step: TurnStep;
  readonly live: boolean;
  readonly sessionId?: string;
  readonly endedWork?: ReadonlyMap<string, boolean>;
  readonly onClose: () => void;
}): ReactElement {
  const carried = step.input !== undefined || step.output !== undefined;
  const fetches = hasToolDetails(step) && !carried && !live && sessionId !== undefined && step.id !== null;
  const [fetched, setFetched] = useState<Details>(fetches ? "loading" : {});
  useEffect(() => {
    if (!fetches) return;
    let current = true;
    api.stepDetail(sessionId, step.id).then(
      ({ input, output }) => {
        if (current) setFetched({ ...(input === null ? {} : { input }), ...(output === null ? {} : { output }) });
      },
      (error: unknown) => {
        if (current) setFetched({ failed: errorText(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [fetches, sessionId, step.id]);

  const { action, detail } = stepParts(step);
  const state = stepState(step, live, endedWork);
  const details: Details = carried ? { input: step.input, output: step.output } : fetched;
  const read = details !== "loading" && !("failed" in details) ? details : null;
  const fields = inputFields(read?.input);
  const failure = commandFailure(step, read?.output);
  const origin = stepOrigin(step);
  const tool = origin?.tool ?? null;
  const description = fields?.description ?? null;

  // The explanation costs a model call, so it starts on the first tap of its tab. The dialog keeps the
  // answer while it stays open, so going back and forth sends one request. A new dialog asks again.
  const [tab, setTab] = useState("details");
  const [explanation, setExplanation] = useState<Explanation>("idle");
  const asked = useRef(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const body = explainBody(step, read?.input, read?.output);
  const explain = (again = false): void => {
    if (body === null || sessionId === undefined || (asked.current && !again)) return;
    asked.current = true;
    setExplanation("loading");
    api.explainStep(sessionId, body).then(
      ({ text }) => {
        if (open.current) setExplanation({ text });
      },
      (error: unknown) => {
        if (open.current) setExplanation({ failed: errorText(error) });
      },
    );
  };
  const chooseTab = (id: string): void => {
    setTab(id);
    if (id === "explanation") explain();
  };
  const raw = (
    <>
      {fields === null ? (
        <DetailFold title="Input" text={read?.input} missing={missingDetail("input", live)} />
      ) : (
        <details className="step-detail" open>
          <summary>Input</summary>
          {fields.fields.length === 0 ? (
            <p className="muted">Empty.</p>
          ) : (
            <dl className="step-fields">
              {fields.fields.map(({ key, value }) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>
                    <pre>{value}</pre>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </details>
      )}
      <DetailFold title="Output" text={read?.output} missing={missingDetail("output", live)} open />
    </>
  );
  return (
    <Dialog label={`Step: ${action}`} onClose={onClose} scrimCloses wide>
      <div className="step-dialog-title">
        <span className={`pill step-pill${step.isError ? " failed" : ""}`}>{action}</span>
        <span
          className={`status-pill ${state === "Failed" ? "bad" : state === "Running" ? "live" : state === "Started" ? "idle" : "ok"}`}
        >
          {state}
        </span>
      </div>
      {step.chatId !== undefined && <a href={`#/chat/${encodeURIComponent(step.chatId)}`}>Open chat</a>}
      {(origin !== null || description !== null) && (
        <dl className="facts">
          {tool !== null && (
            <>
              <dt>Tool</dt>
              <dd className="step-dialog-text">{tool}</dd>
            </>
          )}
          {origin !== null && (
            <>
              <dt>From</dt>
              <dd>{origin.from}</dd>
            </>
          )}
          {description !== null && (
            <>
              <dt>Description</dt>
              <dd>{description}</dd>
            </>
          )}
        </dl>
      )}
      {/* The text is a short copy of the input, so it shows only when the input cannot. */}
      {detail !== "" && fields === null && <p className="step-dialog-text">{detail}</p>}
      {hasToolDetails(step) &&
        (details === "loading" ? (
          <ProgressBar label="Eva reads the details of the step." />
        ) : "failed" in details ? (
          <div role="status" className="callout warning">
            Eva could not read the details: {details.failed}
          </div>
        ) : (
          <>
            {failure !== null && (
              <div role="status" className="callout danger">
                <p>
                  The command ended with exit code {failure.code}. A code other than 0 means that a program reported a
                  problem. The code comes from the last program that ran.
                </p>
                {failure.lastLine !== null && (
                  <p>
                    The output ends with: <code>{failure.lastLine}</code>
                  </p>
                )}
              </div>
            )}
            {body === null ? (
              raw
            ) : (
              <Tabs
                selected={tab}
                onSelect={chooseTab}
                tabs={[
                  { id: "details", label: "Details", content: raw },
                  {
                    id: "explanation",
                    label: "Explanation",
                    content: (
                      <ExplanationPanel
                        state={explanation}
                        rows={explanationRows(read?.input)}
                        onRetry={() => explain(true)}
                      />
                    ),
                  },
                ]}
              />
            )}
          </>
        ))}
    </Dialog>
  );
}

/** The explanation of a step: a placeholder while the model works, then the text, or the reason it failed. */
function ExplanationPanel({
  state,
  rows,
  onRetry,
}: {
  readonly state: Explanation;
  readonly rows: number;
  readonly onRetry: () => void;
}): ReactElement {
  const html = useMemo(() => (typeof state === "object" && "text" in state ? toWebHtml(state.text) : ""), [state]);
  if (typeof state === "object" && "text" in state) {
    return <MarkdownBody html={html} className="answer-body step-explanation" copy={false} />;
  }
  if (typeof state === "object") {
    return (
      <div role="status" className="callout warning">
        <p>Eva could not explain the step: {state.failed}</p>
        <button className="ghost" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }
  // As many lines as the input has, so the dialog keeps its size when the text comes.
  return (
    <div className="explanation-skeleton" role="status" aria-label="Eva explains the step.">
      {Array.from({ length: rows }, (_, index) => (
        <span key={index} className="skeleton-line" />
      ))}
    </div>
  );
}

function DetailFold({
  title,
  text,
  missing,
  open = false,
}: {
  readonly title: string;
  readonly text: string | undefined;
  /** Why the part has no text. */
  readonly missing: string;
  readonly open?: boolean;
}): ReactElement {
  return (
    <details className="step-detail" open={open}>
      <summary>{title}</summary>
      {text === undefined || text === "" ? (
        <p className="muted">{text === "" ? "Empty." : missing}</p>
      ) : (
        <pre>{text}</pre>
      )}
    </details>
  );
}
