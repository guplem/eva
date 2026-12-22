/**
 * The notification center (#566): the page behind the bell of the home page (#761). It has two
 * tabs (#1315). Problems lists what needs the person: each open problem with its fix, a snooze and
 * a dismiss, and each setup step that is left. Updates is what Eva told the person in the last 30
 * days, with a read mark. One page serves a computer and a phone.
 */
import { useEffect, useState, type ReactElement } from "react";
import { api, type EvaStatus, type ProgressStep } from "../api/api.ts";
import type { HistoryEntry } from "../../../../core/alerts/notification-history.ts";
import { Icon, type IconName } from "../ui/icons.tsx";
import {
  historyGroups,
  problemGroups,
  snoozeLabel,
  startTab,
  timeLabel,
  updateEntries,
  type CenterTab,
} from "./notification-center.ts";
import { entryState, notificationTopic, sameProblemEntries } from "./notification-details.ts";
import {
  closedEntryAction,
  problemAction,
  problemActionLabels,
  moreProblemActions,
  type ProblemAction,
} from "./problem-actions.ts";
import { Tabs } from "../ui/Tabs.tsx";
import { Visor } from "../visor/Visor.tsx";
import { stateFaces } from "../visor/visor-faces.ts";
import { ButtonSpinner } from "../ui/Loading.tsx";
import { HelpLink } from "../guide/HelpLink.tsx";
import { helpOfProblem } from "../guide/help-links.ts";

type Problem = EvaStatus["problemDetails"][number];

interface NotificationCenterProps {
  /** Eva answers. The center lives in the page, so it still shows why when she does not (#853). */
  readonly isConnected: boolean;
  /** Tries to reach Eva at once, before the next timed try. */
  readonly onRetryNow: () => void;
  readonly problems: EvaStatus["problemDetails"];
  readonly entries: readonly HistoryEntry[];
  /** The setup steps that are left. */
  readonly steps: readonly ProgressStep[];
  readonly syncStatus: EvaStatus["vaultSync"]["status"];
  readonly onAction: (action: ProblemAction, key: string) => void;
  /** The problem whose main button works now: the button waits, and shows it. */
  readonly busyProblem?: string | null;
  /** Hides an open problem until it becomes an error, or ends and starts again. */
  readonly onDismissProblem: (key: string) => void;
  /** Hides an open problem until tomorrow morning. */
  readonly onSnoozeProblem: (key: string) => void;
  /** Ends a snooze or a dismiss. */
  readonly onBringBackProblem: (key: string) => void;
  readonly onReadEntries: (seqs: readonly number[]) => void;
  readonly onReadAll: () => void;
  readonly onOpenStep: (step: ProgressStep) => void;
  readonly onOpenSettings: () => void;
}

const levelIcons: Record<HistoryEntry["level"], IconName> = {
  error: "alert",
  warn: "alert",
  resolved: "check",
  news: "info",
};

/** The level in words: for a screen reader, which cannot see the icon, and in the list of a problem's entries. */
const levelWords: Record<HistoryEntry["level"], string> = {
  error: "Error",
  warn: "Warning",
  resolved: "Solved",
  news: "News",
};

function count(label: string, amount: number): string {
  return amount > 0 ? `${label} (${String(amount)})` : label;
}

export function NotificationCenter(props: NotificationCenterProps): ReactElement {
  const { problems, entries, steps } = props;
  const now = new Date();
  const { needs, setAside } = problemGroups(problems);
  const openKeys = new Set(problems.map((problem) => problem.key));
  const updates = updateEntries(entries, openKeys);
  const unreadUpdates = updates.filter((entry) => !entry.read).length;
  // The problems and the steps load after the page opens, so the first tab follows them until
  // the Problems tab shows once or the person picks a tab. Then the tab stays, also after the last dismiss.
  const [chosen, setChosen] = useState<CenterTab | null>(null);
  const suggested = startTab({ needs: needs.length, steps: steps.length, offline: !props.isConnected });
  if (chosen === null && suggested === "problems") setChosen("problems");
  const tab = chosen ?? suggested;
  const needsCount = needs.length + steps.length + (props.isConnected ? 0 : 1);

  return (
    <div className="main">
      <div className="notification-center">
        <div className="center-column">
          <div className="center-header">
            <div className="center-title">
              {/* The "?" of a page sits by its title, as on a card, not among the buttons (#1327). */}
              <div className="title-row">
                <h1>Notifications</h1>
                <HelpLink topic="problems-and-alerts" />
              </div>
              <div className="center-subtitle">What Eva needs from you, and what she did by herself.</div>
            </div>
            {/* A phone has no Settings tab, so a link to the center still leads to Settings: keep the word (#566, #761). */}
            <button className="ghost center-settings" onClick={props.onOpenSettings}>
              <Icon name="gear" />
              Settings
            </button>
          </div>
          <Tabs
            fit
            label="Notifications"
            selected={tab}
            onSelect={(id) => setChosen(id as CenterTab)}
            tabs={[
              {
                id: "problems",
                label: count("Problems", needsCount),
                content: <ProblemsTab {...props} needs={needs} setAside={setAside} now={now} />,
              },
              {
                id: "updates",
                label: count("Updates", unreadUpdates),
                content: (
                  <UpdatesTab {...props} updates={updates} unread={unreadUpdates} openKeys={openKeys} now={now} />
                ),
              },
            ]}
          />
        </div>
      </div>
    </div>
  );
}

/** What needs the person, then the problems that they snoozed or dismissed, folded. */
function ProblemsTab(
  props: NotificationCenterProps & { readonly needs: Problem[]; readonly setAside: Problem[]; readonly now: Date },
): ReactElement {
  const { needs, setAside, steps, now } = props;
  const nothing = props.isConnected && needs.length === 0 && steps.length === 0;
  return (
    <div className="center-tab">
      {nothing ? (
        <div className="center-empty">
          <Visor size={76} face={stateFaces.resting} />
          <strong>Nothing needs you.</strong>
          <p>Eva tells you here when something goes wrong, with the way to fix it.</p>
        </div>
      ) : (
        <section className="center-section" aria-label="Needs you">
          <h2>Needs you</h2>
          {!props.isConnected && (
            // The page tries again every 2 seconds, so a countdown would only flicker.
            <div className="notice warn" role="status">
              <Icon name="wifi-off" />
              <span className="notice-text">
                <strong>Eva does not answer.</strong> The hub may be off, or this device left Tailscale.
              </span>
              <button className="primary" onClick={props.onRetryNow}>
                Try now
              </button>
            </div>
          )}
          {needs.map((problem) => (
            <ProblemBox key={problem.key} {...props} problem={problem} now={now} />
          ))}
          {steps.map((step) => (
            <div key={step.key} className="notice">
              <Icon name="gear" />
              <span className="notice-text">
                <strong>{step.title}</strong> {step.detail}
              </span>
              <button className="primary" onClick={() => props.onOpenStep(step)}>
                Set up
              </button>
            </div>
          ))}
        </section>
      )}
      {setAside.length > 0 && (
        // The person chose to wait, so these stay out of sight until they open the list.
        <details className="center-set-aside">
          <summary>
            <h2>Snoozed and dismissed ({setAside.length})</h2>
            <Icon name="down" className="fold-chevron" />
          </summary>
          <section className="center-section" aria-label="Snoozed and dismissed">
            <p className="center-note-left">
              A snoozed problem comes back at its time. A dismissed problem comes back when it becomes an error, or when
              it ends and starts again.
            </p>
            {setAside.map((problem) => (
              <ProblemBox key={problem.key} {...props} problem={problem} now={now} />
            ))}
          </section>
        </details>
      )}
    </div>
  );
}

/**
 * One problem with its buttons. A problem that needs the person offers its fix, a snooze and a
 * dismiss: a phone can always set aside a problem that only another computer fixes (#1315).
 */
function ProblemBox(props: NotificationCenterProps & { readonly problem: Problem; readonly now: Date }): ReactElement {
  const { problem, now } = props;
  const action = problemAction(problem.key, props.syncStatus);
  const more = problem.hidden ? [] : moreProblemActions(problem.key);
  const busy = props.busyProblem === problem.key;
  const help = helpOfProblem(problem.key);
  const setAside = problem.hidden;
  // An older Eva sends no start time.
  const since = (problem as Partial<Problem>).since;
  const snoozedUntil = (problem as Partial<Problem>).snoozedUntil;
  return (
    <div
      className={`notice center-problem ${problem.level === "error" ? "bad" : "warn"}${setAside ? " set-aside" : ""}`}
    >
      <Icon name="alert" />
      <div className="center-problem-body">
        <span className="notice-text">
          <span className="visually-hidden">{problem.level === "error" ? "Error: " : "Warning: "}</span>
          {problem.message}
          {help !== null && <HelpLink topic={help} place="this problem" />}
          {since !== undefined && <span className="center-time"> · since {timeLabel(since, now)}</span>}
          {setAside && (
            <span className="center-state">
              <span className="visually-hidden">. </span>
              {snoozedUntil === undefined ? "Dismissed" : `Snoozed · ${snoozeLabel(snoozedUntil, now)}`}
            </span>
          )}
        </span>
        <div className="button-row center-problem-buttons">
          {action !== null && (
            <button
              className={setAside ? "ghost" : "primary"}
              disabled={busy}
              aria-busy={busy}
              onClick={() => props.onAction(action, problem.key)}
            >
              {busy && <ButtonSpinner />}
              {problemActionLabels[action]}
            </button>
          )}
          {more.map((other) => (
            <button key={other} className="ghost" onClick={() => props.onAction(other, problem.key)}>
              {problemActionLabels[other]}
            </button>
          ))}
          {setAside ? (
            <button className="ghost" onClick={() => props.onBringBackProblem(problem.key)}>
              Bring back
            </button>
          ) : (
            <>
              <button className="ghost" onClick={() => props.onSnoozeProblem(problem.key)}>
                <Icon name="clock" />
                Remind me tomorrow
              </button>
              <button className="ghost" onClick={() => props.onDismissProblem(problem.key)}>
                Dismiss
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** What Eva told the person: news, solved problems and one-off warnings, by day, with a read mark. */
function UpdatesTab(
  props: NotificationCenterProps & {
    readonly updates: HistoryEntry[];
    readonly unread: number;
    readonly openKeys: ReadonlySet<string>;
    readonly now: Date;
  },
): ReactElement {
  const { updates, entries, openKeys, now, onAction } = props;
  /** The `seq` of the entry whose details show. One at a time keeps a phone screen short. */
  const [openSeq, setOpenSeq] = useState<number | null>(null);
  const groups = historyGroups(updates, now);
  const hasStructureNews = updates.some((entry) => entry.key === "vault_structure");
  /** A vault structure entry offers its button only while the upgrade is open to this computer. */
  const [canUpgradeVault, setCanUpgradeVault] = useState(false);
  useEffect(() => {
    if (!hasStructureNews) return;
    api
      .vaultStructure()
      .then((structure) => setCanUpgradeVault(structure.canUpgrade && structure.available > structure.current))
      .catch(() => setCanUpgradeVault(false));
  }, [hasStructureNews]);
  return (
    <div className="center-tab">
      {groups.length > 0 && (
        // In the tab, not in the row of tabs: a button that comes and goes there would move the tabs.
        <div className="center-toolbar">
          <button className="ghost" disabled={props.unread === 0} onClick={props.onReadAll}>
            <Icon name="check" />
            Mark all as read
          </button>
        </div>
      )}
      {groups.length === 0 ? (
        <div className="center-empty">
          <Visor size={76} face={stateFaces.resting} />
          <strong>Nothing here.</strong>
          <p>Eva tells you here what she did by herself, and when a problem ends.</p>
        </div>
      ) : (
        <section className="center-section" aria-label="Updates">
          <div className="center-history card">
            {groups.map((group) => (
              <div key={group.day} className="center-day">
                <div className="center-day-name">{group.day}</div>
                {group.entries.map((entry) => {
                  // A tap opens the details, which hold the fix: a jump to another page explained nothing (#599).
                  const expanded = entry.seq === openSeq;
                  const detailsId = `center-details-${String(entry.seq)}`;
                  return (
                    <div key={entry.seq}>
                      <button
                        className={`center-row ${entry.level}${entry.read ? "" : " unread"}`}
                        aria-expanded={expanded}
                        aria-controls={detailsId}
                        onClick={() => {
                          if (!entry.read) props.onReadEntries([entry.seq]);
                          setOpenSeq(expanded ? null : entry.seq);
                        }}
                      >
                        <span className="center-row-icon">
                          <Icon name={levelIcons[entry.level]} />
                        </span>
                        <span className="center-row-text">
                          <span className="visually-hidden">{levelWords[entry.level]}: </span>
                          {entry.message}
                        </span>
                        <span className="center-time">{timeLabel(entry.at, now)}</span>
                        {!entry.read && <UnreadMark />}
                        <span className="center-row-chevron">
                          <Icon name="down" />
                        </span>
                      </button>
                      {expanded && (
                        <EntryDetails
                          id={detailsId}
                          entry={entry}
                          entries={entries}
                          openKeys={openKeys}
                          canUpgradeVault={canUpgradeVault}
                          now={now}
                          onAction={onAction}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </section>
      )}
      <p className="center-note">Eva deletes an entry after 30 days.</p>
    </div>
  );
}

/** What a tapped update means, whether its problem is solved, and the button of a vault structure entry. */
function EntryDetails(props: {
  readonly id: string;
  readonly entry: HistoryEntry;
  readonly entries: readonly HistoryEntry[];
  readonly openKeys: ReadonlySet<string>;
  readonly canUpgradeVault: boolean;
  readonly now: Date;
  readonly onAction: (action: ProblemAction, key: string) => void;
}): ReactElement {
  const { entry, now } = props;
  const topic = notificationTopic(entry.key);
  const state = entryState(entry, props.openKeys);
  // The Updates tab holds no entry of an open problem, so only a closed entry can have a button (#1315).
  const action = closedEntryAction(entry.key, props.canUpgradeVault);
  const steps = sameProblemEntries(props.entries, entry.key);
  return (
    <div id={props.id} className="center-details">
      <strong>{topic.title}</strong>
      <p>{topic.meaning}</p>
      {state === "solved" && <p className="center-details-state">This problem is solved.</p>}
      {steps.length > 1 && (
        <ul
          className="center-details-steps"
          aria-label={state === null ? "Entries like this one" : "Entries of this problem"}
        >
          {steps.map((step) => (
            <li
              key={step.seq}
              className={step.seq === entry.seq ? "current" : undefined}
              aria-current={step.seq === entry.seq}
            >
              {levelWords[step.level]} · {timeLabel(step.at, now)}
              {step.seq === entry.seq && " (this one)"}
            </li>
          ))}
        </ul>
      )}
      {action !== null && (
        <div className="button-row">
          <button className="primary" onClick={() => props.onAction(action, entry.key)}>
            {problemActionLabels[action]}
          </button>
        </div>
      )}
    </div>
  );
}

/** A dot for an unread entry. The words are for a screen reader, which cannot see the dot. */
function UnreadMark(): ReactElement {
  return (
    <span className="unread-mark">
      <span className="visually-hidden">Unread. </span>
    </span>
  );
}
