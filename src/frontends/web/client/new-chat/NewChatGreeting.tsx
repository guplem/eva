/**
 * The empty state of a new chat: EVE with happy eyes, a greeting for the time of day, and the
 * message suggestions. A tap on a suggestion puts it in the message box, and sends nothing (#1231).
 * A chat that cannot answer yet shows the missing setup step instead. With a widget on, the page is
 * the day panel (#972): the greeting in one row, then the widgets, and no suggestions.
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { api, type ChatBlocker } from "../api/api.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/icons.tsx";
import {
  factQuestion,
  greetingView,
  setupBlock,
  suggestions,
  type FactQuestion,
  type GreetingView,
} from "./new-chat.ts";
import { fillSuggestion } from "./new-chat-text.ts";
import type { NavVisorState } from "../visor/nav-visor.ts";
import { usePersonalFacts, useSpecialDay } from "../visor/FestiveDay.tsx";
import { Visor } from "../visor/Visor.tsx";
import { WidgetGrid, type WidgetFrames } from "../widgets/WidgetGrid.tsx";
import { stateFaces, type Face } from "../visor/visor-faces.ts";
import { useLeaveGuard } from "../ui/UnsavedChangesDialog.tsx";
import { goTo } from "../ui/back-layers.ts";
import { settingsHash } from "../settings/settings-routes.ts";
import type { SpecialDayId } from "../visor/special-days.ts";
import { keepFocus } from "../ui/touch-focus.ts";

export function NewChatGreeting({
  onPick,
  draftKey,
  summary = null,
  widgets,
  status,
  session = null,
}: {
  /** Sends a message, such as the answer to a fact question. */
  readonly onPick: (text: string) => void;
  /** The key of the unsent text of the message box, which a suggestion fills. */
  readonly draftKey: string;
  /** The summary that the message box of a chat starts with (issue 522), which a fill keeps. */
  readonly summary?: string | null;
  /** The home page's widgets. An empty chat that is not the home page shows none. */
  readonly widgets?: WidgetFrames;
  /** The state of the nav visor. Only the home page gives it, so its big face matches the visor (#1178). */
  readonly status?: NavVisorState;
  /** The Things session of the home page (#1413), under the greeting. */
  readonly session?: ReactNode;
}): ReactElement {
  // On a special day, EVE shows that day's eyes and greeting instead.
  const day = useSpecialDay();
  // A fact that Eva still needs, such as the birthday, shows as one special suggestion. With no
  // vault, the facts never load: Eva has nowhere to save a fact, so she asks for none.
  const facts = usePersonalFacts();
  const question = facts === null ? null : factQuestion(facts.missing);

  const view = greetingView(new Date().getHours(), day, status);
  if (widgets !== undefined && widgets.frames.length > 0)
    return (
      <DayPanel
        face={view.face}
        festive={view.festive}
        title={view.title}
        line={<GreetingLine line={view.line} link={view.link} />}
        session={session}
        widgets={widgets}
      />
    );
  return (
    <div className="new-chat">
      <Visor size={128} face={view.face} festive={view.festive} followPointer={view.face === stateFaces.greeting} />
      <div>
        {/* The chat's title is the page's h1. */}
        <h2>{view.title}</h2>
        <GreetingLine line={view.line} link={view.link} />
      </div>
      {session}
      {question !== null && <FactQuestionCard question={question} onPick={onPick} />}
      <ChatSuggestions draftKey={draftKey} summary={summary} />
    </div>
  );
}

/**
 * The message suggestions (#1231), and a button to the card in Settings that edits them. A tap
 * puts the text in the message box, so a typical message takes two taps: this one and Send.
 */
export function ChatSuggestions({
  draftKey,
  summary = null,
}: {
  readonly draftKey: string;
  readonly summary?: string | null;
}): ReactElement | null {
  // Null until the settings answer, so the cards do not jump from the defaults to the saved list.
  const [items, setItems] = useState<readonly string[] | null>(null);
  useEffect(() => {
    let current = true;
    void api
      .settings()
      .then((settings) => settings.config.chatSuggestions)
      // Without the settings, the defaults still help.
      .catch(() => null)
      .then((saved) => {
        if (current) setItems(suggestions(saved));
      });
    return () => {
      current = false;
    };
  }, []);
  if (items === null) return null;
  return (
    <div className="chat-suggestions">
      {items.length > 0 && (
        <div className="suggestions" role="group" aria-label="Suggestions">
          {items.map((text, index) => (
            // Two suggestions may hold the same text, so the place is part of the key.
            <button
              key={`${String(index)}-${text}`}
              className="card suggestion"
              onPointerDown={keepFocus}
              onClick={(event) => fillSuggestion(draftKey, text, summary, event.currentTarget)}
            >
              <Icon name="chat" />
              <span className="suggestion-text">{text}</span>
            </button>
          ))}
        </div>
      )}
      <button
        className="ghost suggestions-edit"
        onClick={() => goTo(settingsHash({ section: "personalize", item: "chat-suggestions" }))}
      >
        <Icon name={items.length > 0 ? "pen" : "plus"} />
        {items.length > 0 ? "Edit the suggestions" : "Add suggestions"}
      </button>
    </div>
  );
}

/** An empty chat that cannot answer yet: EVE asleep, what is missing, and a button to that step. */
export function NewChatSetup({
  blocker,
  widgets,
  session = null,
}: {
  readonly blocker: ChatBlocker;
  /** The home page's widgets. An empty chat that is not the home page shows none. */
  readonly widgets?: WidgetFrames;
  /** The Things session of the home page (#1413). It needs no engine, so it shows below the missing step. */
  readonly session?: ReactNode;
}): ReactElement {
  const block = setupBlock(blocker);
  const button = (
    <button
      className="primary large"
      onClick={() => {
        goTo(block.address);
      }}
    >
      {block.action}
    </button>
  );
  // The widgets need no engine, so the day panel keeps them below the missing step.
  if (widgets !== undefined && widgets.frames.length > 0)
    return (
      <DayPanel
        face={stateFaces.notSetUp}
        festive={null}
        title="Not ready yet"
        line={block.sentence}
        widgets={widgets}
        session={session}
      >
        {button}
      </DayPanel>
    );
  return (
    <div className="new-chat">
      <Visor size={128} face={stateFaces.notSetUp} />
      <div>
        <h2>Not ready yet</h2>
        <p>{block.sentence}</p>
      </div>
      {button}
      {session}
    </div>
  );
}

/**
 * The home page with widgets (#972): EVE, the greeting and its line in one row, with the header
 * slot at its right on a computer (#1007), then the grid at
 * the full width. On a computer the grid fills the height above the message box.
 */
function DayPanel({
  face,
  festive,
  title,
  line,
  widgets,
  session = null,
  children,
}: {
  readonly face: Face;
  readonly festive: SpecialDayId | null;
  readonly title: string;
  /** A plain line, or a `GreetingLine` with its link. */
  readonly line: ReactNode;
  readonly widgets: WidgetFrames;
  /** The Things session (#1413), in its own row under the greeting: the header slot keeps its place beside it. */
  readonly session?: ReactNode;
  /** An action of the row, such as the button to a missing setup step. */
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <div className="new-chat day-panel">
      <WidgetGrid
        widgets={widgets}
        afterGreeting={session}
        greeting={
          <>
            <Visor size={56} face={face} festive={festive} followPointer={face === stateFaces.greeting} />
            <div className="day-greeting-text">
              {/* The chat's title is the page's h1. */}
              <h2>{title}</h2>
              {typeof line === "string" ? <p>{line}</p> : line}
            </div>
            {children}
          </>
        }
      />
    </div>
  );
}

/**
 * The special suggestion: a fact that Eva still needs. A tap opens a small form, and the answer
 * goes to Eva as the first message, so she saves it in the vault with her skill.
 */
function FactQuestionCard({
  question,
  onPick,
}: {
  readonly question: FactQuestion;
  readonly onPick: (text: string) => void;
}): ReactElement {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState("");
  const field = useRef<HTMLInputElement>(null);
  // A stable function: the dialog focuses its Cancel button each time its onClose changes.
  const close = useCallback(() => setOpen(false), []);
  // Cancel keeps the answer for the next open, so only a page move asks. A save would send it to Eva.
  useLeaveGuard(answer.trim() !== "", null);
  // The dialog focuses Cancel when it opens. This effect runs after it, so the field gets the focus.
  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (answer.trim() === "") return;
    setOpen(false);
    setAnswer("");
    onPick(question.message(answer.trim()));
  };
  return (
    <>
      <button
        className="card suggestion fact-question"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-detail`}
        onClick={() => setOpen(true)}
      >
        <Icon name="user" />
        <span className="suggestion-text">
          <span id={`${id}-title`}>{question.title}</span>
          <small id={`${id}-detail`}>{question.detail}</small>
        </span>
      </button>
      {open && (
        <Dialog label={question.detail} closeLabel="Cancel" onClose={close}>
          <form className="inline-form" onSubmit={submit}>
            <label className="field grow">
              <span className="field-label">{question.label}</span>
              <input
                ref={field}
                type={question.answer}
                value={answer}
                autoComplete="off"
                onChange={(event) => setAnswer(event.target.value)}
              />
            </label>
            <button className="primary" type="submit" disabled={answer.trim() === ""}>
              Tell Eva
            </button>
          </form>
        </Dialog>
      )}
    </>
  );
}

/**
 * The line under the greeting. A line about a problem, or about Eva offline, opens the notification
 * center, so the person sees what it means and what to do (#1315).
 */
function GreetingLine({ line, link }: { readonly line: string; readonly link: GreetingView["link"] }): ReactElement {
  if (link === null) return <p>{line}</p>;
  return (
    <p>
      <button className="greeting-link" onClick={() => goTo(`#/${link}`)}>
        {line}
        <Icon name="back" className="flip" />
      </button>
    </p>
  );
}
