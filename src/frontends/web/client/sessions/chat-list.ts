/** The parts of the chat list that need no page: groups, times, previews, states and the search. */
import { chatActivityTime, type ChatActivityFacts } from "../../../../shared/chat-activity.ts";
import { shownAnswerText } from "../../../../shared/file-markers.ts";
import type { ListedSession, SessionRecord } from "../api/api.ts";
import {
  branchesInList,
  branchNames,
  firstShownBranch,
  hasUnseenTurns,
  type BranchSession,
  type UnseenFacts,
} from "./branch-path.ts";
import { plainLine } from "../../../../shared/plain-line.ts";
import { turnLine } from "../../../../shared/project-report.ts";
import { clockTime, type Clock } from "../../../../shared/time-format.ts";
import { displayFormat } from "../ui/display-format.ts";

export type ChatGroup = "Today" | "This week" | "Older";

/**
 * "Needs you" wins over "Working": the turn waits for the approval. "Working" covers foreground and background
 * work (`workingSessions`). It keeps an unread answer of an earlier turn or a fork (#1583).
 */
export type ChatState = "needs-you" | "working" | "working-unread" | "unread" | null;

const dayMs = 24 * 60 * 60 * 1000;
// Fixed English names: the rest of the page is in English, whatever the browser's language.
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const previewLength = 140;

/** Whole local days from `at` to `now`. A clock change makes one day 23 or 25 hours, so the count rounds. */
export function daysBefore(at: Date, now: Date): number {
  const start = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return Math.round((start(now) - start(at)) / dayMs);
}

/** A time a little in the future, from another machine's clock, counts as today. */
export function chatGroup(at: Date, now: Date): ChatGroup {
  const days = daysBefore(at, now);
  // A bad stored time gives NaN, and NaN fails every comparison.
  if (Number.isNaN(days)) return "Older";
  if (days <= 0) return "Today";
  return days < 7 ? "This week" : "Older";
}

/** "09:14" (or "9:14 AM") today, "Mon" this week, "12 Oct" before, and "12 Oct 2025" in another year. */
export function chatTime(at: Date, now: Date, clock: Clock | null = displayFormat().clock): string {
  if (Number.isNaN(at.getTime())) return "";
  const group = chatGroup(at, now);
  if (group === "Today") {
    return clockTime(at.getHours(), at.getMinutes(), clock);
  }
  if (group === "This week") return weekdays[at.getDay()] ?? "";
  const day = `${String(at.getDate())} ${months[at.getMonth()] ?? ""}`;
  return at.getFullYear() === now.getFullYear() ? day : `${day} ${String(at.getFullYear())}`;
}

/**
 * One line of the last message: the answer, why the turn failed, or the person's message.
 * A waiting approval or question comes first: the last answer no longer tells the current state.
 */
export function chatPreview(chat: Pick<ListedSession, "lastTurn">, state: ChatState = null): string {
  if (state === "needs-you") return "Eva waits for your answer";
  const last = chat.lastTurn;
  // In a chat that is also unread, the unseen answer is in a fork, and the chat itself has no turn yet.
  if (last === null)
    return state === "working" || state === "working-unread" ? "Eva is working on it" : "No messages yet";
  const line = oneLine(last.failure ?? "") || oneLine(shownAnswerText(last.answerText)) || oneLine(turnLine(last));
  if (line === "") return "No messages yet";
  // By code point, so the cut never splits an emoji.
  const characters = Array.from(line);
  return characters.length > previewLength ? `${characters.slice(0, previewLength).join("").trimEnd()}…` : line;
}

function oneLine(text: string): string {
  return plainLine(text, previewLength * 4);
}

/** What tells whether a session does work, or waits for the work that it gave to a Project chat. */
export type WorkFacts = Pick<SessionRecord, "id" | "reportsTo"> & Pick<ListedSession, "turnCount">;

/**
 * The ids of the sessions that work. A turn runs until the background tasks of its engine end, but the work that a
 * chat gives to a Project chat goes on after the turn. So the asking chat works until that work ends (#1583).
 * The pill can then rest for a moment: Eva reads the state of the clone before she sends the result.
 * That work is the first turn of the Project chat: each later one is the person's own.
 */
export function workingSessions(
  sessions: readonly WorkFacts[],
  isRunning: (sessionId: string) => boolean,
): ReadonlySet<string> {
  return new Set(
    sessions
      .filter((session) => isRunning(session.id))
      .flatMap((session) =>
        session.reportsTo === null || session.turnCount > 0 ? [session.id] : [session.id, session.reportsTo],
      ),
  );
}

/** The state of a chat and its forks. Any session of the tree counts. */
export function chatState(
  tree: readonly (Pick<SessionRecord, "id"> & UnseenFacts)[],
  isRunning: (sessionId: string) => boolean,
  approvalSessionIds: readonly string[],
): ChatState {
  if (tree.some((session) => approvalSessionIds.includes(session.id))) return "needs-you";
  const unread = tree.some(hasUnseenTurns);
  if (tree.some((session) => isRunning(session.id))) return unread ? "working-unread" : "working";
  return unread ? "unread" : null;
}

/** The state of the chat on screen. The person reads it now, and its mark reaches the core a moment later. */
export function openChatState(state: ChatState): ChatState {
  if (state === "working-unread") return "working";
  return state === "unread" ? null : state;
}

export function isUnread(state: ChatState): boolean {
  return state === "unread" || state === "working-unread";
}

/**
 * The first chats whose tree has an answer that the person did not see, for the badges of the
 * main navigation and the project list (#614). An archived chat or branch waits apart, so it does not count.
 * Neither does the chat on screen: the person reads it now, and its mark reaches the core a moment later. A chat that
 * shows an archived branch is not on screen for the list (#1589).
 */
export function unreadChats<
  S extends Pick<SessionRecord, "id" | "parentId" | "archived"> & Pick<BranchSession, "branchArchived"> & UnseenFacts,
>(sessions: readonly S[], shownIds: readonly string[]): S[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const rootOf = (session: S): S => {
    let root = session;
    // The bound stops a loop of parents, which only a damaged list can hold.
    for (let depth = 0; root.parentId !== null && depth < 1000; depth += 1) {
      const parent = byId.get(root.parentId);
      if (parent === undefined) break;
      root = parent;
    }
    return root;
  };
  const shownRoots = new Set(
    shownIds.flatMap((id) => {
      const shown = byId.get(id);
      return shown === undefined || shown.branchArchived === true ? [] : [rootOf(shown).id];
    }),
  );
  const unread = new Map<string, S>();
  for (const session of sessions) {
    if (session.branchArchived === true || !hasUnseenTurns(session)) continue;
    const root = rootOf(session);
    if (!root.archived && !shownRoots.has(root.id)) unread.set(root.id, root);
  }
  return sessions.filter((session) => unread.has(session.id));
}

/** Case and the spaces around the query do not count. An empty query keeps every chat. */
export function matchesSearch(title: string, query: string): boolean {
  return title.toLowerCase().includes(query.trim().toLowerCase());
}

/** The chats in their day groups, in list order. A group with no chat is left out. */
export function groupChats<Chat>(
  chats: readonly Chat[],
  timeOf: (chat: Chat) => Date,
  now: Date,
): { readonly group: ChatGroup; readonly chats: Chat[] }[] {
  const groups: { group: ChatGroup; chats: Chat[] }[] = [];
  for (const chat of chats) {
    const group = chatGroup(timeOf(chat), now);
    const last = groups.at(-1);
    if (last?.group === group) last.chats.push(chat);
    else groups.push({ group, chats: [chat] });
  }
  return groups;
}

/** The words of each state's pill: a state shows with a word, never with colour alone. */
export const chatStateLabels: Record<NonNullable<ChatState>, string> = {
  "needs-you": "Needs you",
  working: "Working",
  "working-unread": "Working",
  unread: "Unread",
};

/**
 * The branches that a chat lists under its row, by name. A chat with one branch in the list shows none: its row opens
 * that branch. A branch that the person archived alone has a row of its own in the archived list (#1589).
 */
export function chatForks<S extends Pick<BranchSession, "id" | "forkName" | "branchArchived">>(
  tree: readonly S[],
): { readonly session: S; readonly name: string }[] {
  const listed = branchesInList(tree);
  if (listed.length < 2) return [];
  const names = branchNames(tree);
  return listed.map((session) => ({ session, name: names.get(session.id) ?? "" }));
}

/** The facts that link a chat to its forks. */
type ChatLink = Pick<SessionRecord, "id" | "parentId">;

/** A chat and each of its forks, the chat first. */
export function chatTree<S extends ChatLink>(root: S, sessions: readonly S[]): S[] {
  return [root, ...descendantsOf(root.id, sessions)];
}

function descendantsOf<S extends ChatLink>(sessionId: string, sessions: readonly S[]): S[] {
  const children = sessions.filter((session) => session.parentId === sessionId);
  return children.flatMap((child) => [child, ...descendantsOf(child.id, sessions)]);
}

/** The first chat of a fork's line, found through the parents that the list still has. */
export function rootIdOf(chat: ChatLink, sessions: readonly ChatLink[]): string {
  let current = chat;
  const seen = new Set<string>();
  while (current.parentId !== null && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = sessions.find((candidate) => candidate.id === current.parentId);
    if (parent === undefined) break;
    current = parent;
  }
  return current.id;
}

/** The chats that start a tree: no parent, newest first. */
export function rootChats<S extends ChatLink & ChatActivityFacts>(sessions: readonly S[]): S[] {
  return sessions
    .filter((session) => session.parentId === null)
    .sort((first, second) => chatActivityTime(second).localeCompare(chatActivityTime(first)));
}

/** The branch whose last message a chat shows in the list: the main line, or the newest one when it is archived. */
export function listedBranch<S extends ChatLink & Pick<BranchSession, "lastTurnAt" | "createdAt" | "branchArchived">>(
  root: S,
  sessions: readonly S[],
): S {
  return root.branchArchived === true ? firstShownBranch([root, ...descendantsOf(root.id, sessions)]) : root;
}

/** One row of the archived list: a whole chat, or one branch that the person archived alone (#1589). */
export interface ArchivedRow<S> {
  /** The first chat, which gives the title. */
  readonly chat: S;
  /** The branch that the row opens, or null for a whole chat. */
  readonly branch: S | null;
  /** The name of the branch, or null for a whole chat. */
  readonly name: string | null;
  readonly remindAt: string | null;
}

/** The rows of the archived list, the newest activity first. `roots` are the first chats of Chats. */
export function archivedRows<
  S extends ChatLink &
    ChatActivityFacts &
    Pick<SessionRecord, "archived" | "remindAt" | "branchRemindAt"> &
    Pick<BranchSession, "forkName" | "branchArchived">,
>(roots: readonly S[], sessions: readonly S[]): ArchivedRow<S>[] {
  const rows = roots.flatMap((chat): ArchivedRow<S>[] => {
    const tree = chatTree(chat, sessions);
    const names = branchNames(tree);
    return [
      ...(chat.archived ? [{ chat, branch: null, name: null, remindAt: chat.remindAt }] : []),
      ...tree
        .filter((branch) => branch.branchArchived === true)
        .map((branch) => ({ chat, branch, name: names.get(branch.id) ?? "", remindAt: branch.branchRemindAt })),
    ];
  });
  const timeOf = (row: ArchivedRow<S>): string => chatActivityTime(row.branch ?? row.chat);
  return rows.sort((first, second) => timeOf(second).localeCompare(timeOf(first)));
}

/** What the archive items of a menu change: a whole chat, or one branch of it (#1589). */
export interface ArchiveTarget {
  readonly sessionId: string;
  readonly onlyBranch: boolean;
  readonly archived: boolean;
  readonly remindAt: string | null;
}

export function chatArchiveTarget(chat: Pick<SessionRecord, "id" | "archived" | "remindAt">): ArchiveTarget {
  return { sessionId: chat.id, onlyBranch: false, archived: chat.archived, remindAt: chat.remindAt };
}

/**
 * What the archive items of one branch change. A branch that is alone in the list stands for its whole chat, and so does
 * a branch of an archived chat. A branch that the person archived alone stays apart, also in an archived chat.
 */
export function branchArchiveTarget<
  S extends ChatLink & Pick<SessionRecord, "archived" | "remindAt" | "branchArchived" | "branchRemindAt">,
>(branch: S, sessions: readonly S[]): ArchiveTarget {
  const rootId = rootIdOf(branch, sessions);
  const root = sessions.find((session) => session.id === rootId) ?? branch;
  const alone = branchesInList(chatTree(root, sessions)).length < 2;
  if (!branch.branchArchived && (root.archived || alone)) return chatArchiveTarget(root);
  return {
    sessionId: branch.id,
    onlyBranch: true,
    archived: branch.branchArchived,
    remindAt: branch.branchRemindAt,
  };
}

/**
 * The chat that the Chats page shows: the chat that the address names, else the chat that already shows, else the
 * newest one. A new message moves its chat to the top of the list, so without `keptIds` the page would leave the chat
 * that the person writes in (#1536). Each list of ids starts with the best one, such as the heir of a deleted branch.
 */
export function shownChat<S extends Pick<SessionRecord, "id">>({
  roots,
  listed,
  namedIds,
  keptIds,
}: {
  readonly roots: readonly S[];
  /** The chats that can show when the address names none, the newest first. */
  readonly listed: readonly S[];
  readonly namedIds: readonly string[];
  /** The chat that the page picked before for an address that names none. */
  readonly keptIds: readonly string[];
}): S | undefined {
  const find = (chats: readonly S[], ids: readonly string[]): S | undefined =>
    ids.map((id) => chats.find((chat) => chat.id === id)).find((chat) => chat !== undefined);
  return find(roots, namedIds) ?? find(listed, keptIds) ?? listed[0];
}

/** A chat that can get a share from the Android share menu, and the branch that gets it (#1391). */
export interface ShareChoice<S> {
  readonly chat: S;
  /** The branch that the chat shows when it opens: its box gets the share. */
  readonly branchId: string;
}

/**
 * The chats of the share chooser (#1391): the chats of the Chats list, the newest first, that match the search. A
 * share goes to the box of the branch that the chat shows when it opens, because each branch has its own box.
 */
export function shareChoices<
  S extends ChatLink &
    ChatActivityFacts &
    Pick<SessionRecord, "mode" | "archived" | "title"> &
    Pick<BranchSession, "branchArchived">,
>(sessions: readonly S[], query: string): ShareChoice<S>[] {
  return rootChats(sessions.filter((session) => session.mode === "assistant"))
    .filter((chat) => !chat.archived && matchesSearch(chat.title, query))
    .map((chat) => ({ chat, branchId: firstShownBranch([chat, ...chatTree(chat, sessions).slice(1)]).id }));
}

/** The time that a list sorts and groups a chat by. */
export function chatActivity(chat: ChatActivityFacts): Date {
  return new Date(chatActivityTime(chat));
}
