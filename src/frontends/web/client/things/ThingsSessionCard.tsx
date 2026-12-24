/**
 * The Things session on the home page (#1413): the active Thing and the time left, and little more. A tap opens the
 * session, where the person completes or rejects the Thing, asks for another one, opens its file, changes the session
 * or ends it. With no session, a button starts one with no chat, as the original app does. The session is a file of
 * the vault, so a chat that runs `eva things` changes the same session: the card reads it again while the page shows.
 */
import { useCallback, useEffect, useRef, useState, type ReactElement, type SyntheticEvent } from "react";
import type { SessionCard, SessionChange, SessionSettingsForm } from "../../../../core/things/session-requests.ts";
import type { ThingDetails } from "../../../../core/things/thing-requests.ts";
import { api, ApiError } from "../api/api.ts";
import { goTo } from "../ui/back-layers.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { useShowError } from "../ui/show-error.ts";
import { fileAddressOf } from "../text/file-paths.ts";
import { Icon } from "../ui/icons.tsx";
import { thingsAddressOf } from "../app/navigation.ts";
import { ButtonSpinner, ProgressBar } from "../ui/Loading.tsx";
import { Segmented } from "../ui/Segmented.tsx";
import { ChoiceChips } from "../settings/SettingsParts.tsx";
import { blockText, minutesWords } from "./thing-form.ts";
import {
  activeWords,
  clockOf,
  folderName,
  heldBackWords,
  importanceOfChoice,
  metOf,
  minimumChoiceOf,
  minimumChoices,
  minutesLeft,
  noActiveWords,
  sessionRefreshMs,
  thingFacts,
  unmetOf,
  type MinimumChoice,
} from "./thing-session.ts";
import { ActionButton } from "./ActionButton.tsx";
import { RejectDialog } from "./RejectDialog.tsx";
import type { Problem, ThingChangeBody } from "./thing-change.ts";
import { onThingsChanged } from "./things-changes.ts";

type Run = (name: string, change: SessionChange) => Promise<boolean>;

/** The session that the card shows: the last card that Eva gave, when she gave it, and the clock of the countdown. */
export interface ThingsSession {
  readonly card: SessionCard | "failed" | null;
  readonly readAt: number;
  readonly now: number;
  /** Reads the session again. */
  readonly load: () => Promise<void>;
  /** Shows the card that a change answered: it is newer than any read that is still on its way. */
  readonly shown: (card: SessionCard) => void;
}

/** How often the countdown of the time left moves between two reads. */
const tickMs = 15_000;

/**
 * Reads the session for the card, and again while the page shows. The home page owns it: the card moves between the
 * plain greeting and the day panel when the widgets arrive, and a move must not read the session again.
 */
export function useThingsSession(): ThingsSession {
  const [card, setCard] = useState<SessionCard | "failed" | null>(null);
  const [readAt, setReadAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  // A slow answer must not replace a newer one, such as the answer of a tap.
  const asked = useRef(0);
  const shown = useCallback((next: SessionCard) => {
    asked.current++;
    setCard(next);
    setReadAt(Date.now());
    setNow(Date.now());
  }, []);
  const load = useCallback((): Promise<void> => {
    const ask = ++asked.current;
    return api.thingSession().then(
      (next) => {
        if (ask === asked.current) shown(next);
      },
      () => {
        // A failed read keeps the last card: the next read tries again.
        if (ask === asked.current)
          setCard((current) => (current === null || current === "failed" ? "failed" : current));
      },
    );
  }, [shown]);
  useEffect(() => {
    void load();
    const onVisible = (): void => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = setInterval(onVisible, sessionRefreshMs);
    const tick = setInterval(() => setNow(Date.now()), tickMs);
    document.addEventListener("visibilitychange", onVisible);
    // A reconnect tells it too: the page missed the events while the socket was down.
    const stopReconnect = onThingsChanged(() => void load());
    return () => {
      clearInterval(timer);
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
      stopReconnect();
    };
  }, [load]);
  return { card, readAt, now, load, shown };
}

type Opened = "session" | "start" | "change" | "end" | null;

export function ThingsSessionCard({ session }: { readonly session: ThingsSession }): ReactElement {
  const { card, readAt, now, load, shown } = session;
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<Opened>(null);
  // The dialog to go back to when a dialog that the session sheet opened closes.
  const [back, setBack] = useState<Opened>(null);
  const [rejecting, setRejecting] = useState<ThingDetails | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const [retrying, setRetrying] = useState(false);
  const showError = useShowError();

  /** Runs [change], and gives the error when it fails, so a caller can branch on its code. */
  const attempt = async (name: string, change: SessionChange): Promise<unknown> => {
    setBusy(name);
    try {
      shown(await api.changeThingSession(change));
      return null;
    } catch (caught) {
      showError(caught);
      return caught ?? new Error("The change failed.");
    } finally {
      setBusy(null);
    }
  };
  const run: Run = async (name, change) => (await attempt(name, change)) === null;

  if (card === null || card === "failed")
    return (
      <section className="card session-card" aria-label="Things session">
        <div className="session-head">
          <h3>Things</h3>
        </div>
        {card === "failed" && !retrying ? (
          <div className="callout danger" role="alert">
            Eva could not read your Things session.{" "}
            <button
              onClick={() => {
                setRetrying(true);
                // A second failure shows the error again, so the person sees that the try ended.
                void load().finally(() => setRetrying(false));
              }}
            >
              Try again
            </button>
          </div>
        ) : (
          <ProgressBar label="Eva reads the session." />
        )}
      </section>
    );

  const left = minutesLeft(card, readAt, now);
  const running = card.running && left > 0;
  const { active } = card;
  const openFromSheet = (dialog: Opened): void => {
    setBack("session");
    setOpen(dialog);
  };
  const close = (): void => {
    setOpen(back);
    setBack(null);
  };
  const openReject = async (): Promise<boolean> => {
    if (active === null) return false;
    setBusy("reject-open");
    try {
      setProblem(null);
      setRejecting(await api.thing(active.path));
      return true;
    } catch (caught) {
      showError(caught);
      return false;
    } finally {
      setBusy(null);
    }
  };
  // The reasons of the reject dialog change the Thing, and the session picks the next one.
  const runThing = async (name: string, change: ThingChangeBody): Promise<boolean> => {
    if (rejecting === null) return false;
    const target = { reference: rejecting.thing.path, version: rejecting.version };
    if (change.action !== "reject" && change.action !== "complete" && change.action !== "delete") return false;
    const failed = await attempt(name, {
      action: "thing",
      change:
        change.action === "reject"
          ? { action: "reject", form: change.form, ...target }
          : { action: change.action, ...target },
    });
    if (failed === null) {
      setRejecting(null);
      setOpen(null);
      setBack(null);
      return true;
    }
    // A chat can change the Thing while the dialog is open: the dialog takes the new version, so a retry can work.
    if (failed instanceof ApiError && failed.code === "file_changed") {
      try {
        setRejecting(await api.thing(target.reference));
        setProblem({ text: "Eva read the Thing again. Check it, then choose again.", changed: true });
      } catch {
        setProblem({ text: "Eva could not read the Thing again. Close this, then try again.", changed: false });
      }
    }
    return false;
  };
  const complete = (): Promise<boolean> =>
    active === null
      ? Promise.resolve(false)
      : run("complete", { action: "thing", change: { action: "complete", reference: active.path } });

  return (
    <section className="card session-card" aria-label="Things session">
      <div className="session-head">
        <h3>Things</h3>
        <span className={`pill dot ${running ? "ok" : "idle"}`}>
          {running ? `${minutesWords(left)} left` : "No session"}
        </span>
        {/* The page of every Thing, with the search and the filters of the original (#1440). */}
        <a className="button-link plain" href={thingsAddressOf(null)}>
          <Icon name="search" /> All Things
        </a>
      </div>
      {active !== null ? (
        <button type="button" className="session-thing" onClick={() => setOpen("session")}>
          <span className="session-label">{activeWords(card.activeSince, now)}</span>
          <strong className="session-name">{active.name ?? folderName(active.path)}</strong>
          <span className="session-facts">{thingFacts(active).join(" · ")}</span>
        </button>
      ) : (
        running && <p className="session-why">{noActiveWords({ ...card, running })}</p>
      )}
      <div className="button-row session-actions">
        {active !== null && (
          <ActionButton name="complete" busy={busy} icon="check" className="primary" onClick={complete}>
            Done
          </ActionButton>
        )}
        {running && active === null && card.next.reason === "picked" && (
          <ActionButton
            name="next"
            busy={busy}
            icon="play"
            className="primary"
            onClick={() => run("next", { action: "next" })}
          >
            What is next?
          </ActionButton>
        )}
        {!running && (
          <button type="button" className={active === null ? "primary" : "ghost"} onClick={() => setOpen("start")}>
            <Icon name="play" /> Start doing Things
          </button>
        )}
        {(running || active !== null) && (
          <button type="button" className="ghost" onClick={() => setOpen("session")}>
            <Icon name="tiles" /> Session
          </button>
        )}
      </div>
      {busy !== null && <ProgressBar label={busyWords(busy)} />}

      {open === "session" && (
        <SessionDialog
          card={card}
          running={running}
          left={left}
          busy={busy}
          onClose={() => setOpen(null)}
          onComplete={complete}
          onReject={openReject}
          onNext={() => run("next", { action: "next" })}
          onChange={() => openFromSheet("change")}
          onStart={() => openFromSheet("start")}
          onEnd={() => openFromSheet("end")}
        />
      )}
      {(open === "start" || open === "change") && (
        <StartDialog
          card={card}
          mode={open}
          busy={busy}
          onClose={close}
          run={async (change) => {
            const ok = await run(open, change);
            if (ok) {
              setOpen(null);
              setBack(null);
            }
          }}
        />
      )}
      {open === "end" && (
        <EndDialog
          card={card}
          busy={busy}
          onClose={close}
          onEnd={async (clearActive) => {
            const ok = await run(clearActive ? "end-clear" : "end", { action: "end", clearActive });
            if (ok) {
              setOpen(null);
              setBack(null);
            }
            return ok;
          }}
        />
      )}
      {rejecting !== null && (
        <RejectDialog
          // A new version is a new form: the draft of the old Thing would undo what a chat changed.
          key={rejecting.version}
          details={rejecting}
          busy={busy}
          problem={problem}
          onClose={() => setRejecting(null)}
          run={runThing}
        />
      )}
    </section>
  );
}

/** The words of the bar under a wait: a read of the Thing for the reject dialog changes nothing. */
const busyWords = (busy: string): string =>
  busy === "reject-open" ? "Eva reads the Thing." : "Eva changes the session.";

/** The session: the active Thing and its actions, the time left, the next Thing and the ready ones. */
function SessionDialog({
  card,
  running,
  left,
  busy,
  onClose,
  onComplete,
  onReject,
  onNext,
  onChange,
  onStart,
  onEnd,
}: {
  readonly card: SessionCard;
  readonly running: boolean;
  readonly left: number;
  readonly busy: string | null;
  readonly onClose: () => void;
  readonly onComplete: () => Promise<boolean>;
  readonly onReject: () => Promise<boolean>;
  readonly onNext: () => Promise<boolean>;
  readonly onChange: () => void;
  readonly onStart: () => void;
  readonly onEnd: () => void;
}): ReactElement {
  const { active, next } = card;
  const why = active === null ? null : blockText(active);
  return (
    <Dialog label="Things session" onClose={onClose}>
      <h2>{active === null ? "No active Thing" : (active.name ?? folderName(active.path))}</h2>
      {active !== null && (
        <>
          <p className="session-facts">{thingFacts(active).join(" · ")}</p>
          {why !== null && (
            <p className="callout warning" role="status">
              {why}
            </p>
          )}
          <div className="button-row">
            <ActionButton name="complete" busy={busy} icon="check" className="primary" onClick={onComplete}>
              Done
            </ActionButton>
            <ActionButton name="reject-open" busy={busy} icon="x" className="ghost" onClick={onReject}>
              Reject
            </ActionButton>
            {running && (
              <ActionButton name="next" busy={busy} icon="sync" className="ghost" onClick={onNext}>
                Another one
              </ActionButton>
            )}
            <button type="button" className="ghost" onClick={() => goTo(fileAddressOf(active.path))}>
              <Icon name="file" /> Open
            </button>
          </div>
        </>
      )}
      {active === null && <p>{noActiveWords({ ...card, running })}</p>}
      {active === null && running && next.reason === "picked" && (
        <div className="button-row">
          <ActionButton name="next" busy={busy} icon="play" className="primary" onClick={onNext}>
            What is next?
          </ActionButton>
        </div>
      )}

      <h3>Session</h3>
      <p>
        {running && card.endsAt !== null
          ? `It ends at ${clockOf(card.endsAt)}: ${minutesWords(left)} left.`
          : "No session runs now."}
      </p>
      <div className="button-row">
        {running ? (
          <>
            <button type="button" className="ghost" onClick={onChange}>
              <Icon name="pen" /> Change the session
            </button>
            <button type="button" className="ghost" onClick={onEnd}>
              <Icon name="stop" /> End the session
            </button>
          </>
        ) : (
          <button type="button" className="primary" onClick={onStart}>
            <Icon name="play" /> Start doing Things
          </button>
        )}
      </div>

      {active !== null && next.thing !== null && (
        <>
          <h3>Next</h3>
          <ThingLink thing={next.thing} />
        </>
      )}
      {active !== null && next.thing === null && next.heldBack.length > 0 && <p>{heldBackWords(card)}</p>}
      {card.ready.length > 0 && (
        <>
          <h3>
            Also ready <span className="pill">{card.readyTotal}</span>
          </h3>
          <ul className="session-ready">
            {card.ready.map((thing) => (
              <li key={thing.path}>
                <ThingLink thing={thing} />
              </li>
            ))}
          </ul>
          {card.readyTotal > card.ready.length && (
            <p className="field-hint">and {card.readyTotal - card.ready.length} more</p>
          )}
        </>
      )}
      {busy !== null && <ProgressBar label="Eva changes the session." />}
    </Dialog>
  );
}

function ThingLink({ thing }: { readonly thing: SessionCard["ready"][number] }): ReactElement {
  return (
    <a className="session-link" href={fileAddressOf(thing.path)}>
      <span className="session-name">{thing.name ?? folderName(thing.path)}</span>
      <span className="session-facts">{thingFacts(thing).join(" · ")}</span>
    </a>
  );
}

/**
 * The start of a session, as the original app asks for it: the end of the session and the Needs that are met, with
 * the last answers as the defaults. The other settings of the session are one tap away.
 */
function StartDialog({
  card,
  mode,
  busy,
  onClose,
  run,
}: {
  readonly card: SessionCard;
  readonly mode: "start" | "change";
  readonly busy: string | null;
  readonly onClose: () => void;
  readonly run: (change: SessionChange) => Promise<void>;
}): ReactElement {
  const [firstUntil] = useState(() =>
    mode === "change" && card.endsAt !== null ? clockOf(card.endsAt) : card.suggestedUntil,
  );
  const [until, setUntil] = useState(firstUntil);
  const [met, setMet] = useState<readonly string[]>(() => metOf(card));
  const [more, setMore] = useState(false);
  const [avoided, setAvoided] = useState<readonly string[]>(card.settings.avoidedFolders);
  const [avoidance, setAvoidance] = useState(card.settings.avoidance);
  const [minimum, setMinimum] = useState<MinimumChoice>(minimumChoiceOf(card.settings.minimumImportance));
  const [shortFirst, setShortFirst] = useState(card.settings.shortFirst);
  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (busy !== null || until === "") return;
    const settings: SessionSettingsForm | undefined = more
      ? {
          avoidedFolders: avoided,
          avoidance,
          // A minimum that a chat set between two levels stays when the person keeps its level.
          minimumImportance:
            minimum === minimumChoiceOf(card.settings.minimumImportance)
              ? card.settings.minimumImportance
              : importanceOfChoice(minimum),
          shortFirst,
        }
      : undefined;
    const unmetNeeds = unmetOf(card, met);
    void run(
      mode === "start"
        ? { action: "start", until, unmetNeeds, ...(settings === undefined ? {} : { settings }) }
        : {
            action: "change",
            // An end that the person did not touch stays: its minute in the field drops the seconds of the end.
            ...(until === firstUntil ? {} : { until }),
            unmetNeeds,
            ...(settings === undefined ? {} : { settings }),
          },
    );
  };
  return (
    <Dialog
      label={mode === "start" ? "Start doing Things" : "Change the session"}
      onClose={onClose}
      closeLabel="Cancel"
      closeDisabled={busy !== null}
    >
      <h2>{mode === "start" ? "Start doing Things" : "Change the session"}</h2>
      <form className="session-form" onSubmit={submit} aria-label="Session">
        <label className="field">
          <span className="field-label">Until when are you free?</span>
          <input type="time" required value={until} onChange={(event) => setUntil(event.target.value)} />
          <span className="field-hint">A time that has passed today means tomorrow.</span>
        </label>
        {card.needs.length > 0 ? (
          <ChoiceChips
            label="Which Needs are met now?"
            hint="Eva picks no Thing that needs a Need that is not met."
            multiple
            choices={card.needs.map((need) => ({ value: need.name, label: need.name }))}
            value={met}
            onChange={setMet}
          />
        ) : (
          <p className="field-hint">You have no Needs yet. A rejection adds one, such as “No rain”.</p>
        )}
        <button type="button" className="ghost" aria-expanded={more} onClick={() => setMore((value) => !value)}>
          <Icon name={more ? "up" : "down"} /> More settings
        </button>
        {more && (
          <div className="session-more">
            {card.folders.length > 0 && (
              <ChoiceChips
                label="Folders to avoid"
                multiple
                choices={card.folders.map((folder) => ({ value: folder, label: folderName(folder) }))}
                value={avoided}
                onChange={setAvoided}
              />
            )}
            {avoided.length > 0 && (
              <ChoiceChips
                label="How to avoid them"
                value={avoidance}
                onChange={setAvoidance}
                choices={[
                  { value: "deprioritize", label: "Less often" },
                  { value: "avoid", label: "Only when nothing else" },
                  { value: "completelyAvoid", label: "Never" },
                ]}
              />
            )}
            <div className="field">
              <span className="field-label">Minimum importance</span>
              <Segmented
                label="Minimum importance"
                value={minimum}
                onChange={setMinimum}
                choices={minimumChoices.map((choice) => ({ value: choice.value, label: choice.label }))}
              />
            </div>
            <label className="check-row">
              <input type="checkbox" checked={shortFirst} onChange={(event) => setShortFirst(event.target.checked)} />
              <span>Start the session with a short Thing</span>
            </label>
          </div>
        )}
        <div className="button-row">
          <button
            type="submit"
            className="primary"
            aria-disabled={busy !== null || until === ""}
            aria-busy={busy !== null}
          >
            {busy !== null ? <ButtonSpinner /> : <Icon name={mode === "start" ? "play" : "check"} />}{" "}
            {mode === "start" ? "Start" : "Save"}
          </button>
        </div>
        {busy !== null && <ProgressBar label="Eva changes the session." />}
      </form>
    </Dialog>
  );
}

/** The end of a session. As in the app, it asks whether to keep the active Thing for the next session. */
function EndDialog({
  card,
  busy,
  onClose,
  onEnd,
}: {
  readonly card: SessionCard;
  readonly busy: string | null;
  readonly onClose: () => void;
  readonly onEnd: (clearActive: boolean) => Promise<boolean>;
}): ReactElement {
  const { active } = card;
  return (
    <Dialog label="End the session" onClose={onClose} closeLabel="Cancel" closeDisabled={busy !== null}>
      <h2>End the session?</h2>
      {active !== null && (
        <p>
          “{active.name ?? folderName(active.path)}” is the active Thing. Keep it for the next session, or clear it when
          you did not finish it.
        </p>
      )}
      <div className="button-row">
        <ActionButton name="end" busy={busy} icon="stop" className="primary" onClick={() => onEnd(false)}>
          {active === null ? "End" : "End, and keep it"}
        </ActionButton>
        {active !== null && (
          <ActionButton name="end-clear" busy={busy} icon="x" className="ghost" onClick={() => onEnd(true)}>
            End, and clear it
          </ActionButton>
        )}
      </div>
      {busy !== null && <ProgressBar label="Eva ends the session." />}
    </Dialog>
  );
}
