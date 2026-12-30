/** Assistant mode: chats in the sidebar, the conversation, background tasks. */
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { api, type ChatBlocker, type ChatFacts, type ListedSession, type SessionRecord } from "../api/api.ts";
import { ChatPages, useChatPageState } from "../pages/page-context.ts";
import { PinnedBar, PinnedColumn, turnsKey, usePinnedLayout } from "../pages/PinnedPage.tsx";
import { useShownChat, type ChatApprovals } from "./ApprovalCard.tsx";
import {
  chatForks,
  chatPreview,
  chatState,
  chatActivity,
  chatTime,
  chatTree,
  groupChats,
  isUnread,
  matchesSearch,
  openChatState,
  rootChats,
  rootIdOf,
  shownChat,
  workingSessions,
  type ChatState,
} from "./chat-list.ts";
import { useMarkSeen } from "./seen-chats.ts";
import { useOpenedTree } from "./opened-chats.ts";
import { ChatPanelLoading, ChatSkeleton } from "./ChatSkeleton.tsx";
import { latestId, type LiveState } from "../api/live-state.ts";
import { chatSubtitle } from "./chat-details.ts";
import { seenPart, showsLastTurn } from "./branch-path.ts";
import { BranchesButton, useBranchStates, useForkMenu, useShownBranch } from "./Branches.tsx";
import { Conversation } from "./Conversation.tsx";
import { Icon } from "../ui/icons.tsx";
import {
  ChatHeader,
  ChatStatePill,
  chatListItems,
  useArchiveItem,
  useChatActionRequest,
  useIsPhone,
  type ChatAction,
} from "./ChatHeader.tsx";
import { BackButton } from "../app/MainNav.tsx";
import { useContextMenu, type MenuItem } from "../ui/Menu.tsx";
import { ChatPanel, tasksOf, useChatPanelShown } from "./ChatPanel.tsx";
import { NewChatDraft } from "../new-chat/NewChatDraft.tsx";
import { ChatItemText, ChatSearchField } from "./ChatListParts.tsx";
import { BusyProjects } from "../composer/MentionPicker.tsx";
import { busyProjects } from "../composer/mentions.ts";
import { assistantChatAddressOf, assistantChatIdOf, linkedChatIdOf, newChatPageId } from "../app/navigation.ts";
import { setReloadAddress } from "../app/page-freshness.ts";
import { tabLinkProps } from "../ui/new-tab.ts";
import { goTo, replaceAddress } from "../ui/back-layers.ts";
import { useRemindItem } from "./ChatReminder.tsx";
import { waitingChats } from "./chat-reminders.ts";
import { snoozeLabel } from "../alerts/notification-center.ts";
import { LeaveMarkedChat, useMarkUnreadItem } from "./mark-unread.ts";
import { useBackLayer } from "../ui/back-layer-hook.ts";

interface AssistantViewProps {
  readonly sessions: readonly ListedSession[];
  readonly live: LiveState;
  readonly sidebarOpen: boolean;
  readonly onShowList: () => void;
  readonly onChanged: () => Promise<void>;
  readonly onNavigate: () => void;
  /** Grows at each tap on Chats while Chats is open on a computer. Each change opens a new chat. */
  readonly newChatRequest: number;
  /** The chat that the address names; it opens once it is in the list. */
  readonly linkedChat: ListedSession | null;
  /** `address` names the page of the opened chat, so the used link leaves the history. */
  readonly onLinkedChatOpened: (address?: string) => void;
  readonly approvals: ChatApprovals;
  /** The missing setup step that stops every chat, or null. */
  readonly blocker: ChatBlocker | null;
  /** True when Eva's machine can turn a voice note into text. */
  readonly voiceNotes: boolean;
}

export function AssistantView({
  sessions,
  live,
  sidebarOpen,
  onShowList,
  onChanged,
  onNavigate,
  newChatRequest,
  linkedChat,
  onLinkedChatOpened,
  approvals,
  blocker,
  voiceNotes,
}: AssistantViewProps): ReactElement {
  const approvalSessionIds = approvals.pending.map((approval) => approval.sessionId);
  const roots = rootChats(sessions.filter((session) => session.mode === "assistant"));
  const active = roots.filter((chat) => !chat.archived);
  const archivedCount = roots.length - active.length;
  const [showArchived, setShowArchived] = useState(false);
  const chats = showArchived ? roots.filter((chat) => chat.archived) : active;
  // The address names the open chat, so Back goes to the chat or the list before.
  const [selectedId, setSelectedId] = useState(() => assistantChatIdOf(window.location.hash));
  useEffect(() => {
    // A Telegram link names no chat of Chats: the link effect opens its chat, with no flash of another.
    const onHashChange = (): void => {
      if (linkedChatIdOf(window.location.hash) === null) setSelectedId(assistantChatIdOf(window.location.hash));
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  const [query, setQuery] = useState("");
  const isPhone = useIsPhone();
  /** An archived chat leaves the page, so the list opens another one. */
  const afterArchive = async (chat: ChatFacts): Promise<void> => {
    // The address, not this render: the person may have opened another chat while the request ran.
    if (chat.archived && assistantChatIdOf(window.location.hash) === chat.id) {
      setSelectedId(null);
      replaceAddress(assistantChatAddressOf(null));
      // A phone shows one chat at a time, so another chat in its place looks like no archive (#1237).
      // The list opens before the refresh, so the chat behind it is never marked as seen.
      if (isPhone) onShowList();
    }
    await onChanged();
  };
  const archiveItem = useArchiveItem(afterArchive);
  const reminder = useRemindItem(afterArchive, (chat) =>
    listRef.current?.querySelector<HTMLElement>(`[data-chat-id="${CSS.escape(chat.id)}"]`)?.focus(),
  );
  /** Switches the sidebar between the chats and the archived chats. The open chat stays open. */
  const showList = (archived: boolean): void => {
    setShowArchived(archived);
    setQuery("");
  };
  // Back from the archived chats shows the chats again, and Back from an archived chat shows the archived chats.
  useBackLayer(
    showArchived,
    () => showList(false),
    "archived",
    () => setShowArchived(true),
  );
  // The turn start lists the new chat, and the chat then opens before its turn is stored.
  const shown = chats.filter((chat) => matchesSearch(chat.title, query));
  const now = new Date();
  // The list knows the turns that ran before this page loaded. The events know the newer ones.
  const isRunning = (sessionId: string): boolean =>
    sessionId in live.steps || sessions.some((session) => session.id === sessionId && session.running);
  const workingIds = workingSessions(sessions, isRunning);
  const isWorking = (sessionId: string): boolean => workingIds.has(sessionId);
  // The @ search shows first the projects with a Project chat that runs now (issue 657).
  const busy = busyProjects(sessions, (sessionId) => sessionId in live.steps);
  // Any root chat, and the chats list first, so a switch between the lists keeps the open chat.
  // True while the page shows a new chat before its first message. The chat exists only once it is sent.
  const drafting = selectedId === newChatPageId;
  // A deleted first branch gives its place to a fork (issue 647). Until the list knows it, the old record answers.
  const selectedNow = selectedId === null ? null : latestId(selectedId, live.heirs);
  const idsNow = (id: string | null): string[] => (id === null ? [] : [latestId(id, live.heirs), id]);
  const namedIds = idsNow(selectedId);
  // The page that shows while the address names no chat that exists. It stays when another chat comes first in the
  // list, such as one that gets a message (#1536) or comes back with a reminder (#1521).
  // It belongs to its address: another address picks the newest chat again.
  const [kept, setKept] = useState<{ readonly under: string | null; readonly id: string } | null>(null);
  const keptId = kept !== null && kept.under === selectedId ? kept.id : null;
  const hasNamed = roots.some((chat) => namedIds.includes(chat.id));
  const selected =
    drafting || (keptId === newChatPageId && !hasNamed)
      ? undefined
      : // An archived chat must leave the page, so the archived list gives a chat only when there is no other.
        shownChat({ roots, listed: active.length > 0 ? active : chats, namedIds, keptIds: idsNow(keptId) });
  const nextKeptId = drafting || hasNamed ? null : (selected?.id ?? newChatPageId);
  if (nextKeptId !== (kept?.id ?? null) || (kept !== null && kept.under !== selectedId))
    setKept(nextKeptId === null ? null : { under: selectedId, id: nextKeptId });
  // An address with a chat stays: the list can be older than that chat.
  const reloadId = selectedId === null ? nextKeptId : null;
  useEffect(() => {
    // An update reloads the page on its own, and the address alone would then open the newest chat.
    setReloadAddress(reloadId === null ? null : assistantChatAddressOf(reloadId));
    return () => setReloadAddress(null);
  }, [reloadId]);
  // The chat that the first message on the New chat page made. That page has no panel, so this chat's panel slides
  // in. A panel that appears in one frame pushes the chat aside with a jump (#1053). Once the person leaves the chat,
  // its panel shows at once again.
  const [madeChatId, setMadeChatId] = useState<string | null>(null);
  if (madeChatId !== null && !drafting && selected !== undefined && selected.id !== madeChatId) setMadeChatId(null);
  const panelEnters = madeChatId !== null && madeChatId === selected?.id;
  const listedTree = selected === undefined ? [] : chatTree(selected, sessions);
  const openedTree = useOpenedTree(listedTree);
  // Until the turns arrive, the facts of the list stand in with no turns, and the chat shows its skeleton.
  const tree = openedTree ?? listedTree.map((session) => ({ ...session, turns: [] }));
  // A fork that the person picks in the list opens like a link to it.
  const [pickedBranchId, setPickedBranchId] = useState<string | null>(null);
  const branch = useShownBranch(tree, linkedChat?.id ?? pickedBranchId, live.heirs);
  useEffect(() => {
    // The address names the fork that took the place of the deleted first branch, so a reload opens it.
    if (selectedNow === null || selectedNow === selectedId || selected?.id !== selectedNow) return;
    if (assistantChatIdOf(window.location.hash) === selectedId) replaceAddress(assistantChatAddressOf(selectedNow));
    setSelectedId(selectedNow);
  }, [selectedNow, selectedId, selected?.id]);
  useEffect(() => {
    // Cleared once shown, so the same fork can be picked again later.
    if (pickedBranchId !== null && branch.id === pickedBranchId) setPickedBranchId(null);
  }, [branch.id, pickedBranchId]);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  const toggleForks = (chatId: string): void =>
    setExpandedIds((current) => {
      const next = new Set(current);
      if (!next.delete(chatId)) next.add(chatId);
      return next;
    });
  const states = useBranchStates(tree, branch.id, approvals.pending, live);
  const [panelShown, togglePanel] = useChatPanelShown();
  // The page that the shown branch pins (#1130): a column at the right of the chat, or a bar above the message box.
  const layoutRef = useRef<HTMLDivElement>(null);
  const pinnedLayout = usePinnedLayout(layoutRef);
  const pinnedPath = sessions.find((session) => session.id === branch.id)?.pinnedPage ?? null;
  const shownBranchId = branch.id;
  const onPin = useCallback(
    async (path: string | null): Promise<void> => {
      if (shownBranchId === null) return;
      await api.pinPage(shownBranchId, path);
      await onChanged();
    },
    [shownBranchId, onChanged],
  );
  const pages = useChatPageState(turnsKey(tree), pinnedPath, onPin, shownBranchId);
  const pinnedColumn = selected !== undefined && pinnedPath !== null && pinnedLayout.place === "column";
  // Where the chat and both columns do not fit, the details cover the column, and only while the person asks.
  const detailsOverPin = pinnedColumn && pinnedLayout.inspector === "over";
  const [detailsAsked, setDetailsAsked] = useState(false);
  const detailsShown = detailsOverPin ? detailsAsked : panelShown;
  const toggleDetails = detailsOverPin ? () => setDetailsAsked((shown) => !shown) : togglePanel;
  const chat = {
    tree,
    shownId: branch.id,
    sessions,
    onChanged,
    tasks: tasksOf(
      live.tasks,
      tree.map((session) => session.id),
    ),
  };
  const listRef = useRef<HTMLDivElement>(null);
  // Only the shown branch shows its requests as cards, so a hidden branch gets the notice.
  useShownChat(approvals.onShowChat, branch.id === null ? [] : [branch.id]);
  // On a phone, the open list covers the chat.
  useMarkSeen(branch.id === null ? [] : seenPart(tree, branch.id), !sidebarOpen);
  const stateOf = (candidate: ListedSession): ChatState => {
    const state = chatState(chatTree(candidate, sessions), isWorking, approvalSessionIds);
    return candidate.id === selected?.id && !sidebarOpen ? openChatState(state) : state;
  };
  // A fork opens as a branch of its first chat, which holds the archive flag.
  const linkedId = linkedChat?.mode === "assistant" ? rootIdOf(linkedChat, sessions) : null;
  // A link can come before the list, so the linked record itself answers until then.
  const linkedArchived = (sessions.find((chat) => chat.id === linkedId) ?? linkedChat)?.archived === true;
  const listHasUnread = active.some((candidate) => isUnread(stateOf(candidate)));
  const actionRequest = useChatActionRequest();
  const clearAction = actionRequest.clear;

  /** Opens a chat, and starts a header action when the chat's context menu asks for one. */
  const select = (chatId: string, action?: ChatAction): void => {
    goTo(assistantChatAddressOf(chatId), () => setSelectedId(chatId));
    if (action === undefined) clearAction();
    else actionRequest.ask(chatId, action);
    onNavigate();
  };

  /** Opens one branch of a chat from the list. */
  const selectBranch = (chatId: string, branchId: string): void => {
    if (chatId === selected?.id) branch.show(branchId);
    else setPickedBranchId(branchId);
    select(chatId);
  };

  useEffect(() => {
    if (linkedId === null) return;
    setSelectedId(linkedId);
    // The list shows where the linked chat lives.
    setShowArchived(linkedArchived);
    setQuery("");
    clearAction();
    onLinkedChatOpened(assistantChatAddressOf(linkedId));
  }, [linkedId, linkedArchived, onLinkedChatOpened, clearAction]);

  // The view mounts again at each screen change, so only a request made while it shows opens a new chat.
  const handledRequest = useRef(newChatRequest);
  useEffect(() => {
    if (newChatRequest === handledRequest.current) return;
    handledRequest.current = newChatRequest;
    goTo(assistantChatAddressOf(newChatPageId), () => setSelectedId(newChatPageId));
    clearAction();
  }, [newChatRequest, clearAction]);

  /** Opens the chat that the first message on the New chat page made. */
  const openNewChat = async (chat: SessionRecord, isOpen: () => boolean): Promise<void> => {
    await onChanged();
    // The person may have left the page while Eva made the chat: the chat then waits in the list (#1536).
    if (!isOpen()) return;
    // The chat takes the place of the New chat page, so Back does not open the page again.
    setSelectedId(chat.id);
    setMadeChatId(chat.id);
    replaceAddress(assistantChatAddressOf(chat.id));
    clearAction();
    // A new chat goes first in the list. Show it, because the list can be scrolled down.
    listRef.current?.scrollTo({ top: 0 });
    onNavigate();
  };

  /**
   * Opens the branch of a chat that got a share (#1391). The chat takes the place of the New chat page that the share
   * opened, so Back does not open that empty page again.
   */
  const openSharedChat = (chatId: string, branchId: string): void => {
    setPickedBranchId(branchId);
    setSelectedId(chatId);
    replaceAddress(assistantChatAddressOf(chatId));
    clearAction();
    onNavigate();
  };

  /** Shows the New chat page. Its first message makes the chat, so a tap leaves no empty chat behind. */
  const newChat = (): void => {
    goTo(assistantChatAddressOf(newChatPageId), () => setSelectedId(newChatPageId));
    clearAction();
    // The new chat goes first in the list. A phone hides the list now, and a hidden list does not scroll.
    listRef.current?.scrollTo({ top: 0 });
    onNavigate();
  };

  /**
   * Leaves a chat that the person marks as unread for the New chat page (#1101). The page marks what it shows as
   * seen, so it must not show the marked answer. A new entry, as New chat makes, also takes the place of each open
   * layer, such as the list on a phone. Back to the chat then reads it again.
   */
  const leaveMarked = (sessionId: string): void => {
    if (selected === undefined) return;
    if (sessionId !== selected.id && (branch.id === null || !showsLastTurn(tree, branch.id, sessionId))) return;
    newChat();
  };

  // The archived chats that come back at a time go first (#1521).
  const { waiting, others } = showArchived ? waitingChats(shown) : { waiting: [], others: shown };
  const chatItem = (chat: ListedSession): ReactElement => (
    <ChatItem
      key={chat.id}
      chat={chat}
      time={chatTime(chatActivity(chat), now)}
      returns={chat.archived && chat.remindAt !== null ? snoozeLabel(chat.remindAt, now) : null}
      state={stateOf(chat)}
      isSelected={chat.id === selected?.id}
      onSelect={() => select(chat.id)}
      onAction={(action) => select(chat.id, action)}
      archiveItems={[reminder.item(chat), archiveItem(chat)]}
      forks={chatForks(chatTree(chat, sessions)).map(({ session, name }) => {
        const isShown = chat.id === selected?.id && session.id === branch.id;
        const forkState = chatState([session], isWorking, approvalSessionIds);
        const state = isShown && !sidebarOpen ? openChatState(forkState) : forkState;
        return {
          session,
          name,
          preview: chatPreview(session, state),
          state,
          isShown,
        };
      })}
      forksOpen={expandedIds.has(chat.id)}
      onToggleForks={() => toggleForks(chat.id)}
      onSelectFork={(branchId) => selectBranch(chat.id, branchId)}
    />
  );

  return (
    <LeaveMarkedChat.Provider value={leaveMarked}>
      <ChatPages.Provider value={pages}>
        <div
          ref={layoutRef}
          className={`layout${pinnedColumn ? " has-pinned" : ""}${detailsOverPin ? " details-over-pin" : ""}`}
        >
          <nav className={`sidebar has-list${sidebarOpen ? " open" : ""}`} aria-label="Chats">
            <div className="sidebar-list" ref={listRef}>
              <div className="chat-list-header">
                {showArchived ? (
                  <>
                    <BackButton label="Back to the chats" onClick={() => showList(false)} />
                    <h2>
                      <Icon name="archive" /> Archived
                    </h2>
                  </>
                ) : (
                  <>
                    <h2>Chats</h2>
                    {/* "New" is short for the header; the name says what it makes. */}
                    <button className="primary wide-only" aria-label="New chat" onClick={newChat}>
                      <Icon name="plus" /> New
                    </button>
                  </>
                )}
              </div>
              <ChatSearchField query={query} onChange={setQuery} />
              {chats.length > 0 && shown.length === 0 && <span className="chip">No chat matches.</span>}
              {showArchived && chats.length === 0 && <span className="chip">No archived chat.</span>}
              {waiting.length > 0 && (
                <section className="chat-group" aria-label="Coming back">
                  <h3>Coming back</h3>
                  {waiting.map(chatItem)}
                </section>
              )}
              {groupChats(others, chatActivity, now).map(({ group, chats: inGroup }) => (
                <section key={group} className="chat-group" aria-label={group}>
                  <h3>{group}</h3>
                  {inGroup.map(chatItem)}
                </section>
              ))}
              {!showArchived && archivedCount > 0 && (
                <button className="ghost archived-link" onClick={() => showList(true)}>
                  {/* "Archived", not "Archived chats": the Chats button of the main menu keeps a name of its own. */}
                  <Icon name="archive" /> Archived ({archivedCount})
                </button>
              )}
            </div>
            {/* A phone keeps the button at the foot of the list, in reach of the thumb. */}
            {!showArchived && (
              <div className="chat-list-footer phone-only">
                <button className="primary large" onClick={newChat}>
                  <Icon name="plus" /> New chat
                </button>
              </div>
            )}
          </nav>
          {sidebarOpen && <button className="sidebar-backdrop" aria-label="Close the list" onClick={onNavigate} />}
          <main className="main">
            <BusyProjects.Provider value={busy}>
              {selected === undefined ? (
                <NewChatDraft
                  page={{ kind: "new-chat", onShowList, listHasUnread, sessions, onShared: openSharedChat }}
                  blocker={blocker}
                  voiceNotes={voiceNotes}
                  onStarted={openNewChat}
                />
              ) : (
                <>
                  <ChatHeader
                    key={actionRequest.headerProps(selected.id).key}
                    startWith={actionRequest.headerProps(selected.id).startWith}
                    chat={selected}
                    details={chat}
                    subtitle={chatSubtitle(
                      selected,
                      tree.some((session) => isRunning(session.id)),
                    )}
                    onShowList={onShowList}
                    listHasUnread={listHasUnread}
                    onArchived={afterArchive}
                    panelShown={detailsShown}
                    extra={<BranchesButton tree={tree} shown={branch} states={states} />}
                    onTogglePanel={toggleDetails}
                    onChanged={onChanged}
                  />
                  {openedTree === null ? (
                    <ChatSkeleton />
                  ) : (
                    <Conversation
                      root={tree[0] ?? { ...selected, turns: [] }}
                      tree={tree}
                      shown={branch}
                      sessions={sessions}
                      live={live}
                      onChanged={onChanged}
                      approvals={approvals}
                      blocker={blocker}
                      voiceNotes={voiceNotes}
                      aboveComposer={
                        pinnedPath !== null && pinnedLayout.place === "bar" ? (
                          <PinnedBar path={pinnedPath} />
                        ) : undefined
                      }
                    />
                  )}
                </>
              )}
            </BusyProjects.Provider>
          </main>
          {pinnedColumn && (
            <PinnedColumn
              path={pinnedPath}
              width={pinnedLayout.width}
              maxWidth={() => pinnedLayout.maxWidth}
              onWidth={pinnedLayout.onWidth}
            />
          )}
          {/* The inspector is about one chat, so a new chat draft has none. */}
          {selected !== undefined &&
            (openedTree === null ? (
              // A panel that slides in skips its skeleton, so it slides only once.
              detailsShown && !panelEnters && <ChatPanelLoading />
            ) : (
              <ChatPanel shown={detailsShown} enters={panelEnters} {...chat} />
            ))}
          {reminder.dialog}
        </div>
      </ChatPages.Provider>
    </LeaveMarkedChat.Provider>
  );
}

/** One branch of a chat in the list. */
interface ForkItem {
  readonly session: ListedSession;
  readonly name: string;
  readonly preview: string;
  readonly state: ChatState;
  readonly isShown: boolean;
}

/** One chat in the list: the title, the time, one line of the last message, and its state. */
function ChatItem({
  chat,
  time,
  returns,
  state,
  isSelected,
  onSelect,
  onAction,
  archiveItems,
  forks,
  forksOpen,
  onToggleForks,
  onSelectFork,
}: {
  readonly chat: ListedSession;
  readonly time: string;
  /** When an archived chat comes back, in words, or null. */
  readonly returns: string | null;
  readonly state: ChatState;
  readonly isSelected: boolean;
  readonly onSelect: () => void;
  readonly onAction: (action: ChatAction) => void;
  /** Remind me later, and Archive or Unarchive. */
  readonly archiveItems: readonly MenuItem[];
  /** Each branch of a chat that has forks, the main line first. Empty for a chat with no fork. */
  readonly forks: readonly ForkItem[];
  readonly forksOpen: boolean;
  readonly onToggleForks: () => void;
  readonly onSelectFork: (branchId: string) => void;
}): ReactElement {
  const markUnreadItem = useMarkUnreadItem();
  const { props, menu } = useContextMenu(
    chatListItems(onSelect, onAction, [...markUnreadItem(chat), ...archiveItems]),
    `Actions of “${chat.title}”`,
  );
  return (
    <>
      <button
        className={`list-item chat-item${isUnread(state) ? " unread" : ""}`}
        aria-current={isSelected}
        data-chat-id={chat.id}
        {...tabLinkProps(assistantChatAddressOf(chat.id), onSelect)}
        {...props}
      >
        <ChatItemText chat={chat} time={time} state={state} />
        {returns !== null && (
          <span className="chat-item-returns">
            <Icon name="clock" /> {returns}
          </span>
        )}
        <ChatStatePill state={state} />
      </button>
      {/* A sibling of the row, not a child: a button cannot hold a button. */}
      {forks.length > 0 && (
        <button className="ghost chat-forks-toggle" aria-expanded={forksOpen} onClick={onToggleForks}>
          <Icon name="branch" /> {forks.length} branches <Icon name="down" />
        </button>
      )}
      {forksOpen && forks.length > 0 && (
        <ul className="chat-forks" aria-label={`Branches of “${chat.title}”`}>
          {forks.map((fork) => (
            <ForkRow key={fork.session.id} fork={fork} onSelect={() => onSelectFork(fork.session.id)} />
          ))}
        </ul>
      )}
      {menu}
    </>
  );
}

/** One branch under a chat in the list, with the branch menu. The main line has it too (issue 647). */
function ForkRow({ fork, onSelect }: { readonly fork: ForkItem; readonly onSelect: () => void }): ReactElement {
  const { props, parts } = useForkMenu(fork.session, fork.name, onSelect);
  return (
    <li>
      <button
        className={`list-item chat-item chat-fork${isUnread(fork.state) ? " unread" : ""}`}
        aria-current={fork.isShown}
        onClick={onSelect}
        {...props}
      >
        <span className="chat-item-title">{fork.name}</span>
        <span className="chat-item-preview">{fork.preview}</span>
        <ChatStatePill state={fork.state} />
      </button>
      {parts}
    </li>
  );
}
