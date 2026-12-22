/**
 * A conversation as a tree, one branch at a time: the turns that the branch shares with its parents,
 * then its own, with a switcher at each answer that has a fork and a map of the tree beside them. Eva's answers are cards with her visor beside them, with the steps folded
 * into one line, and Retry, Fork and Copy under each answer.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import { api, type ChatBlocker, type OpenedSession, type SessionRecord } from "../api/api.ts";
import { useAnswerActions } from "./AnswerActions.tsx";
import type { ChatApprovals } from "./ApprovalCard.tsx";
import { forkedFromText } from "./branch-choices.ts";
import { BranchMapColumn, pickRow, useBranchStates, type ShownBranch } from "./Branches.tsx";
import { isGliding, markFollowing, takeKeptPlace } from "../composer/send-glide.ts";
import { followsBottom, snapsToBottom } from "./conversation-parts.ts";
import { loadReadAloudSettings } from "../voice/read-aloud-settings.ts";
import type { LiveState } from "../api/live-state.ts";
import { ChatBranch } from "./ChatBranch.tsx";

interface ConversationProps {
  readonly root: OpenedSession;
  /** The chat and its forks with their turns, from `useOpenedTree`, the chat first. */
  readonly tree: readonly OpenedSession[];
  /** The chat list, which names the chat that this chat came from. */
  readonly sessions: readonly Pick<SessionRecord, "id" | "title">[];
  /** The branch of the chat that the page shows, from `useShownBranch`. */
  readonly shown: ShownBranch;
  readonly live: LiveState;
  readonly onChanged: () => Promise<void>;
  /** The shown branch shows its own requests. The page gives a request of a hidden branch a notice. */
  readonly approvals: Pick<ChatApprovals, "pending" | "onAnswer">;
  /** The missing setup step that stops every chat, or null. */
  readonly blocker: ChatBlocker | null;
  /** The title of the project of a project chat. The message box addresses it, not Eva. */
  readonly projectTitle?: string | null;
  /** True when Eva's machine can turn a voice note into text. */
  readonly voiceNotes: boolean;
  /** A bar above the message box, such as the pinned page on a phone (#1130). */
  readonly aboveComposer?: ReactNode;
}

export function Conversation({
  root,
  tree,
  sessions,
  shown,
  live,
  onChanged,
  approvals,
  blocker,
  voiceNotes,
  projectTitle = null,
  aboveComposer,
}: ConversationProps): ReactElement {
  const branch = tree.find((session) => session.id === shown.id) ?? root;
  // A change on another device applies at the next open of a chat.
  useEffect(() => {
    void loadReadAloudSettings(api.settings);
  }, [root.id]);
  const states = useBranchStates(tree, branch.id, approvals.pending, live);
  const answers = useAnswerActions(onChanged, `${root.id} ${branch.id}`);
  const scroller = useRef<HTMLDivElement>(null);
  // The view follows the newest message, until the person scrolls up to read.
  const isAtBottom = useRef(true);
  // Each render scrolls down while the view follows, so only a move up tells that the person reads.
  const lastScroll = useRef({ top: 0, height: 0 });
  // True while a finger is on the chat, so a render does not pull back its drag.
  const fingerDown = useRef(false);

  // A layout effect, so it runs before the scroll to a picked turn in the same commit.
  useLayoutEffect(() => {
    isAtBottom.current = true;
  }, [root.id, branch.id]);

  /**
   * Snaps a view that follows to the newest message, and keeps the place as the base of the next
   * scroll event. Shorter content pulls the view up, and its scroll event can come only after the
   * content grew again. The base must hold the pulled place, or that event looks like the person's.
   */
  const settle = useCallback((element: HTMLDivElement): void => {
    // A send's glide takes the chat down smoothly, so a snap here would undo it.
    if (snapsToBottom(isAtBottom.current, fingerDown.current) && !isGliding(element)) {
      element.scrollTop = element.scrollHeight;
    }
    lastScroll.current = { top: element.scrollTop, height: element.scrollHeight };
    markFollowing(element, isAtBottom.current);
  }, []);

  useLayoutEffect(() => {
    if (scroller.current !== null) settle(scroller.current);
  });

  // A part of the chat can change its height with no render of this view, such as the message box.
  const hasMap = tree.length > 1;
  useEffect(() => {
    const element = scroller.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => settle(element));
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }, [settle, branch.id, hasMap]);

  // A pick brings its turn into view, after the branch of the pick renders. A pick from before
  // this view opened, such as on another page, is done.
  const handledFocus = useRef(shown.focus?.count ?? 0);
  useLayoutEffect(() => {
    if (shown.focus === null || shown.focus.count === handledFocus.current) return;
    handledFocus.current = shown.focus.count;
    const turn = scroller.current?.querySelector(`[data-turn="${CSS.escape(shown.focus.key)}"]`);
    if (turn === null || turn === undefined) return;
    isAtBottom.current = false;
    turn.scrollIntoView({ block: "start" });
  }, [shown.focus]);

  return (
    <div
      className="branches"
      ref={scroller}
      onScroll={(event) => {
        const element = event.currentTarget;
        // A scroll that keeps a switch at its place is Eva's, so it tells nothing about where the person reads.
        if (!takeKeptPlace(element)) {
          isAtBottom.current = followsBottom(isAtBottom.current, lastScroll.current, {
            top: element.scrollTop,
            height: element.scrollHeight,
            visible: element.clientHeight,
          });
        }
        lastScroll.current = { top: element.scrollTop, height: element.scrollHeight };
        markFollowing(element, isAtBottom.current);
      }}
      onTouchStart={(event) => {
        // A drag in the message box moves no chat.
        const target = event.target;
        fingerDown.current = !(target instanceof Element && target.closest(".composer") !== null);
      }}
      onTouchEnd={() => {
        fingerDown.current = false;
      }}
      onTouchCancel={() => {
        fingerDown.current = false;
      }}
    >
      {tree.length > 1 && (
        <BranchMapColumn
          tree={tree}
          shownId={branch.id}
          states={states}
          onPick={(row) => pickRow(shown, branch.id, row)}
          answers={answers}
        />
      )}
      {answers.parts}
      <ChatBranch
        key={branch.id}
        session={branch}
        tree={tree}
        states={states}
        onShow={shown.show}
        live={live}
        onChanged={onChanged}
        approvals={approvals}
        blocker={blocker}
        voiceNotes={voiceNotes}
        projectTitle={projectTitle}
        forkedFrom={forkedFromNote(root, sessions)}
        answers={answers}
        aboveComposer={aboveComposer}
      />
    </div>
  );
}

/** The note of a chat that came from another clone (issue 523). A deleted parent gets no link. */
function forkedFromNote(
  root: SessionRecord,
  sessions: readonly Pick<SessionRecord, "id" | "title">[],
): { readonly text: string; readonly chatId: string | null } | null {
  const parent = sessions.find((session) => session.id === root.forkedFrom?.sessionId);
  const text = forkedFromText(root, parent?.title ?? null);
  return text === null ? null : { text, chatId: parent?.id ?? null };
}
