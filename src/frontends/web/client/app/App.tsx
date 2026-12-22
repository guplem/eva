/**
 * The web UI: the main navigation, the destinations and approvals. The address names the
 * destination, so the back button and a reload work.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from "react";
import {
  api,
  ApiError,
  subscribeToEvents,
  type ChatBlocker,
  type DeviceLoginEvent,
  type DeviceLoginRequest,
  type EvaStatus,
  type EventSubscription,
  type PendingApproval,
  type QuestionAnswers,
  type SessionEvent,
  type VaultSyncState,
  type ListedSession,
  type SessionRecord,
  type ProgressStep,
} from "../api/api.ts";
import type { HistoryEntry } from "../../../../core/alerts/notification-history.ts";
import type { UnsentTextEvent } from "../../../../core/sessions/unsent-texts.ts";
import type { ThingsChangedEvent } from "../../../../core/things/things-changed.ts";
import { ApprovalNotice } from "../sessions/ApprovalCard.tsx";
import { cueOfEvent, playCue } from "../ui/cues.ts";
import { approvalNoticeWords, approvalPlace, approvalsOutside, pendingOf } from "../sessions/approvals.ts";
import { AssistantView } from "../sessions/AssistantView.tsx";
import { unsentTexts } from "../composer/page-unsent-texts.ts";
import { outbox } from "../composer/page-outbox.ts";
import { ErrorToastProvider } from "../alerts/error-toast.tsx";
import { useShowError } from "../ui/show-error.ts";
import { FilesView } from "../files/FilesView.tsx";
import { LifeView } from "../life/LifeView.tsx";
import { lifeRouteOf } from "../text/life-routes.ts";
import {
  applyEvent,
  emptyLiveState,
  forgetTaskEvents,
  startRecovery,
  afterFailedTurnsRead,
  withRunningTurns,
  withTasks,
  type LiveState,
} from "../api/live-state.ts";
import { AccountRefusedView, LoginView } from "../devices/LoginView.tsx";
import { HomeButtons, MainNav } from "./MainNav.tsx";
import { hiddenUnreadChats, navVisorState, visorSignal } from "../visor/nav-visor.ts";
import { navChoice, onNavChoiceChange, shownDestinations } from "./nav-choice.ts";
import {
  addressOf,
  chatsTapAgain,
  destinationOf,
  homeAddress,
  homePage,
  linkedChatIdOf,
  notificationCenter,
  projectRouteOf,
  type Destination,
} from "./navigation.ts";
import { NotificationCenter } from "../alerts/NotificationCenter.tsx";
import { HomePage } from "./HomePage.tsx";
import { snoozeEnd, updateEntries, withPendingReads } from "../alerts/notification-center.ts";
import { useIsPhone } from "../sessions/ChatHeader.tsx";
import { NewDeviceDialog } from "../devices/NewDeviceDialog.tsx";
import { NoteConflicts } from "../files/NoteConflicts.tsx";
import { browserPage, reloadIfStale } from "./page-freshness.ts";
import { noticeReconnect } from "../widgets/widget-frames.ts";
import { noticeThingsChanged } from "../things/things-changes.ts";
import { isLongHide } from "../api/event-stream.ts";
import {
  calendarAnswerOf,
  evaWorkAddressOfProblem,
  problemSettingsRoute,
  shownProblems,
  thingCalendarPrefix,
  withPendingMarks,
  type PendingMark,
  type ProblemAction,
} from "../alerts/problem-actions.ts";
import { describeVaultPlaces } from "../../../../shared/vault-places.ts";
import { ProjectView } from "../projects/ProjectView.tsx";
import { EvaWorkView } from "../things/EvaWorkView.tsx";
import { ThingsPage } from "../things/ThingsPage.tsx";
import { SettingsView } from "../settings/SettingsView.tsx";
import { TooltipLayer } from "../ui/Tooltip.tsx";
import { UnsavedChangesDialog } from "../ui/UnsavedChangesDialog.tsx";
import { ImageViewer } from "../composer/FileChips.tsx";
import { AppSkeleton } from "./AppSkeleton.tsx";
import { chatPanelKeptShown } from "../sessions/ChatPanel.tsx";
import { SpecialDayProvider } from "../visor/FestiveDay.tsx";
import { useLocationSharing } from "../location/LocationCard.tsx";
import { goTo, layersOfEntry, replaceAddress } from "../ui/back-layers.ts";
import { useBackLayer } from "../ui/back-layer-hook.ts";
import { closeSeenNotifications } from "../alerts/seen-notifications.ts";
import { settingsHash } from "../settings/settings-routes.ts";
import { startPushPresence } from "../alerts/push-presence.ts";
import { unreadChats } from "../sessions/chat-list.ts";
import { announceShownChats, browserNotificationShelf, browserPresencePage } from "../alerts/PushCard.tsx";
import { dialogBackdropClass } from "../ui/Dialog.tsx";
import { exitFade } from "../ui/exit-fade.ts";
import { onDisplayFormatChange, setDisplayFormat } from "../ui/display-format.ts";
import { applyLifePlaces, onLifePlacesChange } from "../life/life-places-state.ts";
import { lastAddressOf, rememberPage } from "./last-pages.ts";

/** Problems come with the status, not over the socket, so the page asks for them, and for the cards, again this often. */
const problemPollMs = 60_000;
/** While a setup step stops every chat, read the status this often, so a login done elsewhere unlocks the chat. */
const blockedPollMs = 5_000;
/** How long the notice of an allowed device shows the delighted face. */
const allowedFaceMs = 1_500;

/** `loginNotice`: why the login link of `eva open` did not work, or null. */
export function App({ loginNotice }: { readonly loginNotice: string | null }): ReactElement {
  return (
    <ErrorToastProvider>
      <SpecialDayProvider>
        <EvaApp loginNotice={loginNotice} />
      </SpecialDayProvider>
      <TooltipLayer />
    </ErrorToastProvider>
  );
}

function EvaApp({ loginNotice }: { readonly loginNotice: string | null }): ReactElement {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  // A device that chose to share its location sends it while the person is logged in.
  useLocationSharing(authenticated === true);
  /** Why this Tailscale account cannot open this Eva, or null (#322). */
  const [refusal, setRefusal] = useState<string | null>(null);
  /** The server sends "settled" before its answer, so the notice keeps this request until the answer comes. */
  const [answeringDevice, setAnsweringDevice] = useState<DeviceLoginRequest | null>(null);
  const answering = useRef(false);
  const [screen, setScreen] = useState<Destination>(() => destinationOf(window.location.hash) ?? "chats");
  const [sessions, setSessions] = useState<ListedSession[]>([]);
  const [live, setLive] = useState<LiveState>(emptyLiveState);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  /** The sessions of the chat on screen. Their requests show as cards, so they need no notice. */
  const [shownSessionIds, setShownSessionIds] = useState<readonly string[]>([]);
  const [deviceRequests, setDeviceRequests] = useState<DeviceLoginRequest[]>([]);
  /** The request that the person just allowed. Its notice stays a moment, with the delighted face. */
  const [allowedDevice, setAllowedDevice] = useState<DeviceLoginRequest | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  /** Counts the taps on Chats while Chats is open. Each one opens a new chat on a computer. */
  const [newChatRequest, setNewChatRequest] = useState(0);
  const isPhone = useIsPhone();
  const shownEntries = shownDestinations(useSyncExternalStore(onNavChoiceChange, navChoice), isPhone).map(
    (destination) => destination.id,
  );
  const [isConnected, setIsConnected] = useState(true);
  const [problems, setProblems] = useState<EvaStatus["problemDetails"]>([]);
  /** The dismisses, snoozes and bring backs that this page sent and Eva has not answered yet (#1315). */
  const pendingMarks = useRef<ReadonlyMap<string, PendingMark>>(new Map());
  /** The count of marks and reads that Eva answered: a read that started before an answer is older than it. */
  const hideAnswers = useRef(0);
  /** The history reads that this page sent and Eva has not answered yet. */
  const pendingReads = useRef<ReadonlySet<number>>(new Set());
  const pendingAll = useRef(false);
  const showProblems = useCallback((list: EvaStatus["problemDetails"]): void => {
    setProblems(withPendingMarks(list, pendingMarks.current));
  }, []);
  const [syncState, setSyncState] = useState<VaultSyncState | null>(null);
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const events = useRef<EventSubscription | null>(null);
  const [setupMissing, setSetupMissing] = useState(0);
  // The notification center (#566): the history, and the setup steps that are left.
  const [notifications, setNotifications] = useState<readonly HistoryEntry[]>([]);
  /** A dismiss or a snooze reads the problem's entries, as Eva does. */
  const pendingReadState = useCallback(
    () => ({
      seqs: pendingReads.current,
      keys: new Set([...pendingMarks.current].filter(([, mark]) => mark.hidden).map(([key]) => key)),
      all: pendingAll.current,
    }),
    [],
  );
  // The page keeps each read that Eva has not answered, so an older poll answer does not undo it.
  const showEntries = useCallback(
    (entries: readonly HistoryEntry[]): void => {
      setNotifications(withPendingReads(entries, pendingReadState()));
    },
    [pendingReadState],
  );
  /** Applies the reads that wait to the newest list, not to the one of the last render. */
  const showPendingReads = (): void => {
    setNotifications((current) => withPendingReads(current, pendingReadState()));
  };
  const [steps, setSteps] = useState<readonly ProgressStep[]>([]);
  const [chatBlocker, setChatBlocker] = useState<ChatBlocker | null>(null);
  const [voiceNotes, setVoiceNotes] = useState(false);
  /** Changes when the clock or the week start changes, so every time on the page renders again (#770). */
  const [, setFormatChanges] = useState(0);
  useEffect(() => onDisplayFormatChange(() => setFormatChanges((count) => count + 1)), []);
  useEffect(() => onLifePlacesChange(() => setFormatChanges((count) => count + 1)), []);
  const [linkedChatId, setLinkedChatId] = useState(() => linkedChatIdOf(window.location.hash));
  const [lifeRoute, setLifeRoute] = useState(() => lifeRouteOf(window.location.hash));
  const showError = useShowError();
  // The problem whose button works now, such as Create them of the missing vault places.
  const [busyProblem, setBusyProblem] = useState<string | null>(null);
  const linkedChat = sessions.find((session) => session.id === linkedChatId) ?? null;

  // The back button and a typed address both come here.
  useEffect(() => {
    const onHashChange = (event: HashChangeEvent): void => {
      // The page that the person leaves, with each change that the view made in place, so its entry opens it again.
      // An event that a script made can have no old address.
      if (typeof event.oldURL === "string" && URL.canParse(event.oldURL)) rememberPage(new URL(event.oldURL).hash);
      const destination = destinationOf(window.location.hash);
      if (destination !== null) setScreen(destination);
      setLinkedChatId(linkedChatIdOf(window.location.hash));
      setLifeRoute(lifeRouteOf(window.location.hash));
      // Back to an entry of the chat list opened the list again: it stays open.
      if (!layersOfEntry().includes("list")) setSidebarOpen(false);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // The linked chat's destination opens when the chat is first in the list. A project chat stays under Projects.
  const linkedMode = linkedChat?.mode ?? null;
  useEffect(() => {
    if (linkedMode !== null) setScreen(linkedMode === "assistant" ? "chats" : "projects");
  }, [linkedChatId, linkedMode]);

  // The callback below reads the screen without a new identity at each change: the views run it from an effect.
  const screenRef = useRef(screen);
  screenRef.current = screen;

  /**
   * A view opened the linked chat: the link is used up. A view mounts again at each screen
   * change, so a kept link would undo the person's own choice. The address becomes that of the
   * destination in place, or that of the chat's own page, so the back button skips the used link,
   * and the same link can open again.
   */
  const onLinkedChatOpened = useCallback((address?: string): void => {
    setLinkedChatId(null);
    replaceAddress(address ?? addressOf(screenRef.current));
  }, []);

  /**
   * A new address adds a history entry, so the back button goes to the previous destination. A page
   * entry, such as a tab, opens another destination at the page that the person last saw in it (#1206).
   * A button for a task, such as the setup badge, and a tap on the open destination open its top.
   */
  const openDestination = (destination: Destination, at: "top" | "last" = "top"): void => {
    setSidebarOpen(false);
    const address = at === "last" && destination !== screen ? lastAddressOf(destination) : addressOf(destination);
    goTo(address, () => setScreen(destination));
  };

  // On a phone the list covers the page, so Back closes it first. Back from a chat that the list
  // opened shows the list again.
  useBackLayer(
    sidebarOpen && isPhone,
    () => setSidebarOpen(false),
    "list",
    isPhone ? () => setSidebarOpen(true) : undefined,
  );
  useBackLayer(conflictsOpen, () => setConflictsOpen(false));

  /** A tap in the main navigation. A tap on Chats while Chats is open gives the person a next step. */
  const openFromNav = (destination: Destination): void => {
    if (destination !== "chats" || screen !== "chats") {
      openDestination(destination, "last");
      return;
    }
    if (chatsTapAgain(isPhone) === "show-list") setSidebarOpen(true);
    else setNewChatRequest((count) => count + 1);
  };

  /** A tap on the visor opens the home page from any page. A chat in progress stays in the list (#761). */
  const openHome = (): void => {
    setSidebarOpen(false);
    goTo(homeAddress, () => setScreen(homePage));
  };

  const refreshProblems = useCallback(async (): Promise<void> => {
    try {
      const answersAtStart = hideAnswers.current;
      const status = await api.status();
      // An older Eva sends only the texts: show nothing rather than break the page.
      // A read that started before a hide answered would bring its notice back.
      if (hideAnswers.current === answersAtStart) showProblems((status as Partial<EvaStatus>).problemDetails ?? []);
      setSyncState(status.vaultSync);
      setSetupMissing(status.setupMissing);
      // An older Eva sends no blocker: the chats work as before.
      setChatBlocker((status as Partial<EvaStatus>).chatBlocker ?? null);
      // An older Eva does not say: the microphone stays hidden.
      setVoiceNotes((status as Partial<EvaStatus>).voiceNotes ?? false);
      // An older Eva does not say: the page keeps the old forms.
      setDisplayFormat((status as Partial<EvaStatus>).format);
      // An older Eva does not say: the page keeps the default places.
      applyLifePlaces((status as Partial<EvaStatus>).lifePlaces);
    } catch {
      // The next poll or the next reconnect tries again.
    }
    try {
      const answersAtStart = hideAnswers.current;
      const view = await api.notifications();
      // A read that Eva answered meanwhile is newer than this answer.
      if (hideAnswers.current === answersAtStart) showEntries(view.entries);
    } catch (caught) {
      // An older Eva has no history: the center shows only the open problems.
      if (caught instanceof ApiError && caught.status === 404) setNotifications([]);
    }
  }, [showProblems, showEntries]);

  // Reads overlap: one starts at a turn start and one at its end. Only the newest read may set the list,
  // or an older answer brings back a running state that already ended.
  const latestRead = useRef(0);
  // A read that a newer one replaced waits for the newer one. A caller, such as the first message of a new chat,
  // then finds its chat in the list, and the page never shows another chat for a moment (#1053).
  const newestRead = useRef<Promise<void>>(Promise.resolve());
  const refreshSessions = useCallback((): Promise<void> => {
    latestRead.current += 1;
    const read = latestRead.current;
    const reading = (async (): Promise<void> => {
      try {
        const readAt = Date.now();
        const listed = await api.sessions();
        if (read !== latestRead.current) {
          await newestRead.current;
          return;
        }
        setSessions(listed);
        // The list is fresh here: a chat that the person saw on another device no longer needs its notification.
        void closeSeenNotifications(listed, browserNotificationShelf, readAt);
        setAuthenticated(true);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) setAuthenticated(false);
        if (error instanceof ApiError && error.code === "tailscale_account_refused") setRefusal(error.message);
      }
    })();
    newestRead.current = reading;
    return reading;
  }, []);

  useEffect(() => {
    void refreshSessions();
  }, [refreshSessions]);

  /**
   * A message from the home page made a chat: Chats opens it, as it opens a linked chat. The chat then takes the
   * place of the home page in the history, as it takes the place of the New chat page, so Back does not show the
   * sent text again.
   */
  const openStartedChat = async (chat: SessionRecord): Promise<void> => {
    await refreshSessions();
    // The person may have left the home page while Eva made the chat: the chat then waits in the list.
    if (screenRef.current === homePage) setLinkedChatId(chat.id);
  };

  // Telegram can link to a chat that is newer than this page's list: read the list once more.
  // A chat that is not in it either was deleted, and the link says so.
  const linkIsMissing = authenticated === true && linkedChatId !== null && linkedChat === null;
  useEffect(() => {
    if (!linkIsMissing) return;
    void (async (): Promise<void> => {
      try {
        latestRead.current += 1;
        const read = latestRead.current;
        const fresh = await api.sessions();
        // A newer read already set the list. This read still says whether the chat exists.
        if (read === latestRead.current) setSessions(fresh);
        if (fresh.some((session) => session.id === linkedChatId)) return;
        showError(new Error("That chat no longer exists."));
      } catch (caught) {
        showError(caught);
      }
      onLinkedChatOpened();
    })();
  }, [linkIsMissing, linkedChatId, showError, onLinkedChatOpened]);

  // The conflict can end elsewhere, such as with a pick from Telegram: the dialog then has nothing to show.
  const syncStatus = syncState?.status;
  useEffect(() => {
    // Not on "offline": a failed pull leaves the conflict open, and the picks still work.
    if (syncStatus === "ok") setConflictsOpen(false);
  }, [syncStatus]);

  const hasDialogOnTop = deviceRequests.length > 0;
  useEffect(() => {
    if (!conflictsOpen) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      // A device request shows on top, and Escape must not close the dialog under it.
      if (event.key === "Escape" && !hasDialogOnTop) setConflictsOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [conflictsOpen, hasDialogOnTop]);

  // Another page has its own content: the dialog must not stay over it.
  useEffect(() => {
    setConflictsOpen(false);
  }, [screen]);

  // Recoveries overlap, such as on a visibility change and a reconnect: only the newest one sets the steps.
  const lastRecovery = useRef(0);
  /**
   * A phone drops the socket when it sleeps, so events are lost: a turn ends, or an approval
   * waits, with no event here. Read the state again, with the steps and drafts of the running turns, so
   * the answer that the person already read stays (#118).
   * A note goes: a lost event can hide the turn start that clears it.
   * A reconnect also follows a restart, such as after an update: a page with old code reloads.
   */
  const recover = useCallback(async (): Promise<void> => {
    // Not awaited: a slow answer must not hold the recovery.
    void reloadIfStale(browserPage());
    lastRecovery.current += 1;
    const id = lastRecovery.current;
    setLive((state) => startRecovery({ ...forgetTaskEvents(state), notes: {} }, id));
    // The reads do not depend on each other. In parallel, one slow read does not hold the approvals.
    await Promise.all([
      (async (): Promise<void> => {
        try {
          const snapshot = await api.runningTurns();
          setLive((state) => withRunningTurns(state, id, snapshot));
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) {
            setLive((state) => afterFailedTurnsRead(state, id, { kind: "no_route" }));
            return;
          }
          // The chat list says which chats still run, so a turn whose end the page missed stops showing as working.
          let running: string[] | null = null;
          try {
            running = (await api.sessions()).filter((session) => session.running).map((session) => session.id);
          } catch {
            // The page keeps what it knows. The next recovery tries again.
          }
          setLive((state) => afterFailedTurnsRead(state, id, { kind: "failed", running }));
        }
      })(),
      refreshSessions(),
      refreshProblems(),
      // A newer recovery read later, so an older answer could bring back an approval that ended.
      (async (): Promise<void> => {
        try {
          const approvals = await api.pendingApprovals();
          if (id === lastRecovery.current) setApprovals(approvals);
        } catch {
          // The next reconnect or the next visit tries again.
        }
      })(),
      (async (): Promise<void> => {
        try {
          const requests = await api.deviceRequests();
          if (id === lastRecovery.current) setDeviceRequests(requests);
        } catch {
          // The next reconnect or the next visit tries again.
        }
      })(),
      (async (): Promise<void> => {
        try {
          const snapshot = await api.backgroundTasks();
          if (id === lastRecovery.current) setLive((state) => withTasks(state, snapshot));
        } catch {
          // The next reconnect or the next visit tries again.
        }
      })(),
    ]);
  }, [refreshSessions, refreshProblems]);

  const isBlocked = chatBlocker !== null;
  useEffect(() => {
    if (authenticated !== true) return undefined;
    void refreshProblems();
    const timer = setInterval(() => void refreshProblems(), isBlocked ? blockedPollMs : problemPollMs);
    return () => clearInterval(timer);
  }, [authenticated, refreshProblems, isBlocked]);

  // The setup steps are a slow read, so only the center reads them, each time it opens.
  useEffect(() => {
    if (authenticated !== true || screen !== notificationCenter) return;
    api.setupState().then(
      (state) => setSteps(state.progress.filter((step) => step.state === "missing")),
      () => undefined,
    );
  }, [authenticated, screen, setupMissing]);

  // A step done in Settings unlocks the chats as soon as the person goes back to them.
  useEffect(() => {
    if (authenticated === true && isBlocked) void refreshProblems();
  }, [authenticated, isBlocked, refreshProblems, screen]);

  useEffect(() => {
    if (authenticated !== true) return undefined;
    let hiddenAt: number | null = document.visibilityState === "visible" ? null : Date.now();
    const onVisible = (): void => {
      if (document.visibilityState !== "visible") {
        hiddenAt = Date.now();
        // A hidden page can stop before the pause ends, and the person may go on typing on the phone.
        unsentTexts.flushAll();
        return;
      }
      unsentTexts.sync().catch(() => undefined);
      void recover();
      // A phone that slept held the waits of the outbox, so a waiting message goes now (#945).
      outbox.retryNow();
      // After a long hide the socket can read open but be dead. A quick tab switch keeps a good socket.
      if (isLongHide(hiddenAt, Date.now())) events.current?.reconnect();
      else events.current?.retryNow();
      hiddenAt = null;
    };
    // The network changed, such as after flight mode or from Wi-Fi to mobile data: the old socket is dead.
    const onOnline = (): void => {
      events.current?.reconnect();
      outbox.retryNow();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [authenticated, recover]);

  // On a phone, the open list covers the chat: the person reads no answer, as useMarkSeen knows.
  const readChats = useMemo(() => (sidebarOpen ? [] : shownSessionIds), [sidebarOpen, shownSessionIds]);
  // The claims read the chat on screen at each send, so they start once and hear each change.
  const shownChats = useRef(readChats);
  useEffect(() => {
    shownChats.current = readChats;
    announceShownChats();
  }, [readChats]);
  useEffect(
    () => (authenticated === true ? startPushPresence(browserPresencePage(() => shownChats.current)) : undefined),
    [authenticated],
  );

  useEffect(() => {
    if (authenticated !== true) return undefined;
    const onConnectionChange = (connected: boolean): void => {
      setIsConnected(connected);
      // A device that slept missed the changes of the unsent texts. A failed read keeps the copies of the tab.
      if (connected) unsentTexts.sync().catch(() => undefined);
      // Eva answers again, so a message that waits for the network goes now (#945).
      if (connected) outbox.retryNow();
      if (connected) void recover();
      // An Eva restart ends the widget tokens: each grid asks for new ones (#691).
      if (connected) noticeReconnect();
      // The Things may have changed while the socket was down (#1426).
      if (connected) noticeThingsChanged();
      // The server closes the socket of a removed device. A WebSocket never sees the 401 that follows,
      // so ask over HTTP: a 401 there shows the login page and ends the retries.
      else void refreshSessions();
    };
    const subscription = subscribeToEvents(
      (event: SessionEvent | DeviceLoginEvent | UnsentTextEvent | ThingsChangedEvent) => {
        if (event.kind === "things_changed") {
          noticeThingsChanged();
          return;
        }
        if (event.kind === "unsent_text") {
          unsentTexts.receive(event);
          return;
        }
        if (event.kind === "device_login_request") {
          setDeviceRequests((current) => [...current.filter((entry) => entry.id !== event.request.id), event.request]);
          return;
        }
        if (event.kind === "device_login_settled") {
          setDeviceRequests((current) => current.filter((entry) => entry.id !== event.id));
          return;
        }
        setLive((state) => applyEvent(state, event));
        const cue = cueOfEvent(event);
        if (cue !== null) playCue(cue);
        if (event.kind === "approval_resolved") {
          setApprovals((current) => current.filter((approval) => approval.requestId !== event.requestId));
        } else if (event.kind === "approval_needed") {
          setApprovals((current) => [
            ...current.filter((approval) => approval.requestId !== event.requestId),
            pendingOf(event),
          ]);
        } else if (event.kind === "session_deleted") {
          // Another front end deleted a chat: the list drops it. A deleted branch moves its turns to its
          // heir, before a turn that may run there: read that turn's new place too (issue 1312).
          void (event.heirId === undefined ? refreshSessions() : recover());
        } else if (event.kind === "session_renamed" || event.kind === "fork_named") {
          // A rename can come from Telegram, the terminal or another device.
          void refreshSessions();
        } else if (event.kind === "page_pinned") {
          // A pin on another device, or a removed page that left each pin (#1130): the column follows the list.
          void refreshSessions();
        } else if (event.kind === "session_seen") {
          // The person read the chat here or on another device: the list drops its unread mark.
          void refreshSessions();
        } else if (event.kind === "session_archived") {
          // An archive on another device, or a new message that brought the chat back.
          void refreshSessions();
        } else if (event.kind === "session_model_changed") {
          // A scheduled run that ended, or a choice on another device: the header names the next model (#1260).
          void refreshSessions();
        } else if (event.kind === "session_closed") {
          // Eva reused the chat's clone: its page swaps the message box for a note.
          void refreshSessions();
        } else if (event.kind === "turn_finished" || event.kind === "turn_failed") {
          void refreshSessions();
        } else if (event.kind === "message_received") {
          // A turn starts. Its first step can come much later, and the list already says that the chat works.
          void refreshSessions();
        }
      },
      onConnectionChange,
    );
    events.current = subscription;
    return () => {
      subscription.close();
      events.current = null;
    };
  }, [authenticated, refreshSessions, recover]);

  useEffect(() => {
    if (allowedDevice === null) return undefined;
    const timer = setTimeout(() => setAllowedDevice(null), allowedFaceMs);
    return () => clearTimeout(timer);
  }, [allowedDevice]);

  if (refusal !== null) return <AccountRefusedView reason={refusal} />;
  if (authenticated === null) {
    const projectPage = projectRouteOf(window.location.hash).kind;
    return (
      <AppSkeleton
        page={screen}
        chatPanel={chatPanelKeptShown()}
        project={projectPage === "list" ? "list" : projectPage === "chat" ? "chat" : "page"}
        isPhone={isPhone}
        lifeEntity={lifeRoute !== null && lifeRoute.entityId !== null}
      />
    );
  }
  if (!authenticated) return <LoginView notice={loginNotice} onLoggedIn={() => void refreshSessions()} />;

  const answerApproval = async (
    requestId: string,
    answer: "allow" | "deny" | "always",
    answers?: QuestionAnswers,
  ): Promise<void> => {
    try {
      await api.answerApproval(requestId, answer, answers);
      setApprovals((current) => current.filter((approval) => approval.requestId !== requestId));
    } catch (caught) {
      showError(caught);
    }
  };
  const chatApprovals = { pending: approvals, onAnswer: answerApproval, onShowChat: setShownSessionIds };
  // The open chat shows its own requests as cards. A request of any other chat gets a line that opens it.
  const elsewhere = approvalsOutside(approvals, shownSessionIds).map((approval) => ({
    requestId: approval.requestId,
    words: approvalNoticeWords(approval.questions),
    place: approvalPlace(sessions.find((session) => session.id === approval.sessionId)),
    open: () => {
      // The link names the session itself, so the chat opens on the branch that asks.
      goTo(`#/chat/${encodeURIComponent(approval.sessionId)}`);
    },
  }));

  /** A failed answer drops the request too: it expired, or another approver answered it. */
  const answerDevice = async (request: DeviceLoginRequest, answer: "allow" | "deny"): Promise<void> => {
    // The disabled buttons show only after a render, so two quick taps could send two answers.
    if (answering.current) return;
    answering.current = true;
    setAnsweringDevice(request);
    try {
      await api.answerDeviceRequest(request.id, answer);
      // Only a confirmed answer shows "Allowed": a slow phone link can still fail.
      if (answer === "allow") setAllowedDevice(request);
    } catch (caught) {
      showError(caught);
    } finally {
      setDeviceRequests((current) => current.filter((entry) => entry.id !== request.id));
      answering.current = false;
      setAnsweringDevice(null);
    }
  };
  const deviceRequest = allowedDevice ?? answeringDevice ?? deviceRequests[0];

  // A key of `live.steps` means that a turn runs. A session that the list does not know yet counts as Assistant mode.
  const runningTurns = { assistant: 0, project: 0 };
  for (const sessionId of Object.keys(live.steps)) {
    const mode = sessions.find((session) => session.id === sessionId)?.mode;
    runningTurns[mode === "project" ? "project" : "assistant"] += 1;
  }

  const runProblemAction = (action: ProblemAction, key: string): void => {
    const calendarAnswer = calendarAnswerOf[action];
    if (action === "pick_version") setConflictsOpen(true);
    else if (action === "open_eva_work") goTo(evaWorkAddressOfProblem(key), () => setScreen("eva-work"));
    else if (action === "create_vault_places") {
      // The pull, the write and the save take seconds: one create at a time, and the button shows it.
      if (busyProblem !== null) return;
      setBusyProblem(key);
      // A full success closes the problem, and the history says so. Anything less says what is left.
      api
        .createVaultPlaces()
        .then((result) => {
          if (result.failed.length > 0 || result.missing.length > 0) showError(new Error(describeVaultPlaces(result)));
          return refreshProblems();
        }, showError)
        .finally(() => setBusyProblem(null));
    } else if (calendarAnswer !== undefined) {
      // Each answer reads the event from Google and writes the Thing: one answer at a time.
      if (busyProblem !== null) return;
      setBusyProblem(key);
      api
        .answerThingCalendar(key.slice(thingCalendarPrefix.length), calendarAnswer)
        .then(() => refreshProblems(), showError)
        .finally(() => setBusyProblem(null));
    }
    // Settings opens on the card that fixes the problem, as a search result does (#799).
    else goTo(settingsHash(problemSettingsRoute(key)));
  };
  /**
   * Sends a dismiss, a snooze or a bring back (#1315). The problem moves at once; the answer brings
   * the true list.
   */
  const markProblem = (key: string, mark: PendingMark, send: () => Promise<EvaStatus>): void => {
    pendingMarks.current = new Map([...pendingMarks.current, [key, mark]]);
    setProblems((current) => withPendingMarks(current, pendingMarks.current));
    const settle = (): void => {
      const left = new Map(pendingMarks.current);
      // A later tap on the same problem, such as Bring back right after a snooze, keeps its own mark.
      if (left.get(key) === mark) left.delete(key);
      pendingMarks.current = left;
      hideAnswers.current += 1;
    };
    // Eva marks the problem's history entries as read too.
    showPendingReads();
    send().then(
      (status) => {
        settle();
        showProblems(status.problemDetails);
      },
      (caught: unknown) => {
        settle();
        // A 404 means that the problem cleared meanwhile: the fresh list says so.
        if (!(caught instanceof ApiError && caught.status === 404)) showError(caught);
        void refreshProblems();
      },
    );
  };
  const dismissProblem = (key: string): void => {
    markProblem(key, { hidden: true }, () => api.hideProblem(key));
  };
  const snoozeProblem = (key: string): void => {
    const until = snoozeEnd(new Date());
    markProblem(key, { hidden: true, snoozedUntil: until }, () => api.snoozeProblem(key, until));
  };
  const bringBackProblem = (key: string): void => {
    markProblem(key, { hidden: false }, () => api.showProblem(key));
  };
  const readEntries = (seqs: readonly number[]): void => {
    pendingReads.current = new Set([...pendingReads.current, ...seqs]);
    showPendingReads();
    const settle = (): void => {
      pendingReads.current = new Set([...pendingReads.current].filter((seq) => !seqs.includes(seq)));
      hideAnswers.current += 1;
    };
    api.markNotificationsRead({ seqs }).then(
      (view) => {
        settle();
        showEntries(view.entries);
      },
      (caught: unknown) => {
        settle();
        showError(caught);
        void refreshProblems();
      },
    );
  };
  const readAll = (): void => {
    // A read is no fix, so the open problems stay as they are (#1315).
    pendingAll.current = true;
    showPendingReads();
    const settle = (): void => {
      pendingAll.current = false;
      hideAnswers.current += 1;
    };
    api.markNotificationsRead({ all: true }).then(
      (view) => {
        settle();
        showEntries(view.entries);
      },
      (caught: unknown) => {
        settle();
        showError(caught);
        void refreshProblems();
      },
    );
  };
  const unreadProblems = shownProblems(problems);
  const unreadUpdates = updateEntries(notifications, new Set(problems.map((problem) => problem.key))).filter(
    (entry) => !entry.read,
  ).length;
  const unread = unreadChats(sessions, readChats);
  const unreadError = unreadProblems.some((problem) => problem.level === "error");
  const unreadAssistantChats = unread.filter((chat) => chat.mode === "assistant").length;
  const unreadProjectChats = unread.filter((chat) => chat.mode === "project").length;
  // One signal for the visor and the bell of the home page, so both show the same (#761). Only the visor
  // also shows an unread chat whose entry is hidden: the bell opens the notification center, which has no chats (#911).
  const signalInput = {
    unreadProblems: unreadProblems.length,
    unreadError,
    // An open problem has its own count, so only an unread update makes the dot (#1315).
    news: setupMissing > 0 || unreadUpdates > 0,
    offline: !isConnected,
    centerOpen: screen === notificationCenter,
  };
  const bellSignal = visorSignal({ ...signalInput, hiddenUnread: 0 });
  const hiddenUnread = hiddenUnreadChats({
    unreadChats: unreadAssistantChats,
    unreadProjectChats,
    shown: shownEntries,
  });
  const signal = visorSignal({ ...signalInput, hiddenUnread });
  // The nav visor and the greeting of the home page show the same state (#1178).
  const visorInput = {
    isConnected,
    approvals: approvals.length,
    unreadProblems: unreadProblems.length,
    assistantTurns: runningTurns.assistant,
    projectTurns: runningTurns.project,
    chatBlocked: chatBlocker !== null,
  };
  /** A pick changes the sync state, and the problem list follows. The dialog closes with the conflict. */
  const onConflictState = (state: VaultSyncState): void => {
    setSyncState(state);
    void refreshProblems();
  };

  return (
    <div className="app">
      {/* A badge, not a banner, says what is left to set up: a short phone screen keeps its room for the chats. */}
      <MainNav
        current={screen}
        isPhone={isPhone}
        onOpen={openFromNav}
        onHome={openHome}
        {...visorInput}
        setupMissing={setupMissing}
        unreadError={unreadError}
        signal={signal}
        unreadChats={unreadAssistantChats}
        unreadProjectChats={unreadProjectChats}
        hiddenUnread={hiddenUnread}
      />
      <div className="app-body">
        <ApprovalNotice entries={elsewhere} />
        {screen === "chats" && (
          <AssistantView
            sessions={sessions}
            live={live}
            sidebarOpen={sidebarOpen}
            onShowList={() => setSidebarOpen(true)}
            onChanged={refreshSessions}
            onNavigate={() => setSidebarOpen(false)}
            newChatRequest={newChatRequest}
            linkedChat={linkedChat}
            onLinkedChatOpened={onLinkedChatOpened}
            approvals={chatApprovals}
            blocker={chatBlocker}
            voiceNotes={voiceNotes}
          />
        )}
        {screen === homePage && (
          <HomePage
            blocker={chatBlocker}
            voiceNotes={voiceNotes}
            isPhone={isPhone}
            status={navVisorState(visorInput)}
            buttons={
              <HomeButtons
                signal={bellSignal}
                setupMissing={setupMissing}
                unreadError={unreadError}
                isPhone={isPhone}
                onNotifications={() => openDestination(notificationCenter)}
                onSettings={() => openDestination("settings")}
              />
            }
            onOpen={(destination) => openDestination(destination, "last")}
            onStarted={openStartedChat}
          />
        )}
        {screen === "projects" && (
          <ProjectView
            sessions={sessions}
            live={live}
            sidebarOpen={sidebarOpen}
            linkedChat={linkedChat}
            onLinkedChatOpened={onLinkedChatOpened}
            onChanged={refreshSessions}
            onNavigate={() => setSidebarOpen(false)}
            approvals={chatApprovals}
            blocker={chatBlocker}
            voiceNotes={voiceNotes}
          />
        )}
        {screen === "settings" && (
          <SettingsView onLoggedOut={() => setAuthenticated(false)} onSetupChanged={() => void refreshProblems()} />
        )}
        {screen === notificationCenter && (
          <NotificationCenter
            isConnected={isConnected}
            busyProblem={busyProblem}
            onRetryNow={() => events.current?.retryNow()}
            problems={problems}
            entries={notifications}
            steps={steps}
            syncStatus={syncState?.status ?? "ok"}
            onAction={runProblemAction}
            onDismissProblem={dismissProblem}
            onSnoozeProblem={snoozeProblem}
            onBringBackProblem={bringBackProblem}
            onReadEntries={readEntries}
            onReadAll={readAll}
            onOpenStep={(step) => (window.location.hash = settingsHash({ section: "setup", item: step.key }))}
            onOpenSettings={() => openDestination("settings")}
          />
        )}
        {screen === "eva-work" && <EvaWorkView />}
        {screen === "things" && <ThingsPage />}
        {screen === "files" && <FilesView />}
        {/* The key resets the search and the filter when the person opens another kind. */}
        {lifeRoute !== null && screen === lifeRoute.kind && (
          <LifeView key={lifeRoute.kind} kind={lifeRoute.kind} entityId={lifeRoute.entityId} />
        )}
      </div>
      {/* Before the other dialogs: a device request that comes meanwhile shows on top. */}
      {conflictsOpen && syncState !== null && (
        <div ref={exitFade} className={dialogBackdropClass()}>
          <div className="dialog wide" role="dialog" aria-modal="true" aria-label="Note conflicts">
            <NoteConflicts state={syncState} onState={onConflictState} />
            <div className="message-actions">
              <button onClick={() => setConflictsOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
      <UnsavedChangesDialog />
      <ImageViewer />
      {deviceRequest !== undefined && (
        <NewDeviceDialog
          request={deviceRequest}
          allowed={deviceRequest === allowedDevice}
          busy={answeringDevice !== null}
          onAnswer={(answer) => void answerDevice(deviceRequest, answer)}
        />
      )}
    </div>
  );
}
