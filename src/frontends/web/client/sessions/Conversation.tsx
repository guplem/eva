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
import { isGliding, startGlide, stopGlide } from "../composer/send-glide.ts";
import { durationMs } from "../composer/send-morph.ts";
import { useOutbox } from "../composer/page-outbox.ts";
import { modeAfterScroll, samePlace, type ViewMode } from "./chat-place.ts";
import { followsBottom, snapsToBottom, type ScrollPlace } from "./conversation-parts.ts";
import {
  keepsPlace,
  makeRoom,
  messageBefore,
  newestMessage,
  newestMessageIndex,
  sentMessageScroll,
  takeKeptPlace,
  takeSend,
} from "./send-room.ts";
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
  // A chat opens at its newest message and follows it, until the person scrolls up to read or sends a message.
  const mode = useRef<ViewMode>("end");
  /** The message that the person sent last in this view, as its place among the person's messages, or null (#1585). */
  const sentIndex = useRef<number | null>(null);
  // A sent message must render this view too, in the same commit, so the view starts to move with it.
  useOutbox(branch.id);
  // Each render scrolls down while the view follows, so only a move up tells that the person reads.
  const lastScroll = useRef({ top: 0, height: 0, visible: 0 });
  // The scroll where a glide ended. Its last scroll event comes later, and it is not the person's.
  const glideEnd = useRef<number | null>(null);
  // True while a finger is on the chat, so a render does not pull back its drag.
  const fingerDown = useRef(false);
  // The time of the last wheel on the chat. Its scroll event can come after a render, as with a finger.
  const lastWheel = useRef(-Infinity);

  // A layout effect, so it runs before the scroll to a picked turn in the same commit.
  useLayoutEffect(() => {
    mode.current = "end";
    sentIndex.current = null;
    if (scroller.current !== null) stopGlide(scroller.current);
  }, [root.id, branch.id]);

  /** Keeps room below the sent message, and returns the scroll that shows it at the top. */
  const placeSentMessage = useCallback((element: HTMLDivElement): number | null => {
    const newest = newestMessageIndex(element);
    if (sentIndex.current === null || newest === null) return null;
    // Two messages can become one turn, and the person can take one back. A later message must not take its place.
    sentIndex.current = Math.min(sentIndex.current, newest);
    const top = sentMessageScroll(element, sentIndex.current);
    // A person who reads somewhere else keeps the place, also when the view changes its height.
    if (top !== null) makeRoom(element, mode.current === "message" ? top : Math.max(top, element.scrollTop));
    return top;
  }, []);

  /**
   * Holds the sent message at its place. Otherwise, it snaps a view that follows to the newest message, and keeps the place as the base of the next
   * scroll event. Shorter content pulls the view up, and its scroll event can come only after the
   * content grew again. The base must hold the pulled place, or that event looks like the person's.
   */
  const settle = useCallback(
    (element: HTMLDivElement): void => {
      // A switch in a message scrolls the view to stay under the finger, so the hold must not pull it back.
      if (mode.current === "message" && keepsPlace(element)) mode.current = "free";
      // A scroll can wait for its event while the chat renders, such as the scroll to a button that takes the focus.
      // Only shorter content moves the view with nobody behind it, and that leaves it at its end.
      const { top: lastTop, visible } = lastScroll.current;
      const place = placeOf(element);
      const isAtEnd = place.height - place.top - place.visible <= 1;
      if (mode.current === "message" && !isGliding(element) && place.visible === visible) {
        if (!samePlace(place.top, lastTop) && !isAtEnd) mode.current = "free";
      }
      // The hold moves the view itself, so the browser must not also move it when the content above changes.
      element.style.overflowAnchor = mode.current === "message" ? "none" : "";
      const personMoves = fingerDown.current || performance.now() - lastWheel.current < wheelPauseMs;
      if (mode.current === "message" && personMoves && !isGliding(element)) return;
      const newHeight = element.clientHeight !== lastScroll.current.visible;
      const top = mode.current === "message" || newHeight ? placeSentMessage(element) : null;
      const messageTop = mode.current === "message" ? top : null;
      // A send's glide takes the chat there smoothly, so a snap here would undo it.
      if (!isGliding(element)) {
        if (messageTop !== null && Math.abs(element.scrollTop - messageTop) > 1) {
          element.scrollTop = messageTop;
        }
        if (snapsToBottom(mode.current === "end", fingerDown.current)) element.scrollTop = element.scrollHeight;
      }
      lastScroll.current = placeOf(element);
    },
    [placeSentMessage],
  );

  /** Glides to `target`, or jumps there when the person asks for less motion. A scroll of the person ends the glide. */
  const glideTo = useCallback((element: HTMLDivElement, target: () => number | null): void => {
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = calm ? 0 : (durationMs(getComputedStyle(element).getPropertyValue("--dur-morph")) ?? 560);
    startGlide(element, target, duration, (byPerson) => {
      if (byPerson) mode.current = "free";
      else glideEnd.current = element.scrollTop;
      lastScroll.current = placeOf(element);
    });
  }, []);

  /** Takes the view to the message that the person just sent. */
  const showSentMessage = useCallback(
    (element: HTMLDivElement): void => {
      sentIndex.current = newestMessageIndex(element);
      if (sentIndex.current === null) return;
      mode.current = "message";
      const top = placeSentMessage(element);
      if (top === null || Math.abs(top - element.scrollTop) <= 1) return;
      glideTo(element, () => placeSentMessage(element));
    },
    [placeSentMessage, glideTo],
  );

  // Eva waits for an answer to a request, so a new one below the view comes into view once. The view does not follow
  // the answer after that.
  const requests = approvals.pending.filter((approval) => approval.sessionId === branch.id).length;
  const seenRequests = useRef(requests);
  useLayoutEffect(() => {
    const isNew = requests > seenRequests.current;
    seenRequests.current = requests;
    const element = scroller.current;
    if (!isNew || element === null || mode.current !== "message") return;
    const end = (): number => element.scrollHeight - element.clientHeight;
    if (end() - element.scrollTop <= 1) return;
    mode.current = "free";
    glideTo(element, end);
  }, [requests, glideTo]);

  const sizes = useRef<ResizeObserver | null>(null);
  const watchedMessage = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    if (takeSend(branch.id)) showSentMessage(element);
    settle(element);
    // The branch keeps its size while its content is longer than the view, so watch the message that moves the place:
    // the one above a held message, such as an answer that still grows, or else the newest one.
    const held = mode.current === "message" ? sentIndex.current : null;
    const moves = held === null ? newestMessage(element) : messageBefore(element, held);
    if (moves === watchedMessage.current || sizes.current === null) return;
    if (watchedMessage.current !== null) sizes.current.unobserve(watchedMessage.current);
    if (moves !== null) sizes.current.observe(moves);
    watchedMessage.current = moves;
  });

  // A part of the chat can change its height with no render of this view, such as the message box.
  const hasMap = tree.length > 1;
  useEffect(() => {
    const element = scroller.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => settle(element));
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    sizes.current = observer;
    return () => {
      observer.disconnect();
      sizes.current = null;
      watchedMessage.current = null;
    };
  }, [settle, branch.id, hasMap]);

  // A pick brings its turn into view, after the branch of the pick renders. A pick from before
  // this view opened, such as on another page, is done.
  const handledFocus = useRef(shown.focus?.count ?? 0);
  useLayoutEffect(() => {
    if (shown.focus === null || shown.focus.count === handledFocus.current) return;
    handledFocus.current = shown.focus.count;
    const turn = scroller.current?.querySelector(`[data-turn="${CSS.escape(shown.focus.key)}"]`);
    if (turn === null || turn === undefined) return;
    mode.current = "free";
    stopGlide(scroller.current ?? turn);
    turn.scrollIntoView({ block: "start" });
  }, [shown.focus]);

  return (
    <div
      className="branches"
      ref={scroller}
      onScroll={(event) => {
        const element = event.currentTarget;
        // A scroll that keeps a switch at its place is Eva's, so it tells nothing about where the person reads.
        if (takeKeptPlace(element)) {
          if (mode.current === "message") mode.current = "free";
        } else if (!isGliding(element)) {
          const place = placeOf(element);
          const byGlide = glideEnd.current === place.top;
          glideEnd.current = null;
          const last = lastScroll.current;
          // A new height of the view, or of the content above, moves the message with no scroll of the person.
          if (mode.current === "message" && (place.visible !== last.visible || samePlace(place.top, last.top))) {
            settle(element);
            return;
          }
          if (byGlide) return;
          const messageTop = sentIndex.current === null ? null : sentMessageScroll(element, sentIndex.current);
          if (messageTop !== null) {
            mode.current = modeAfterScroll(mode.current, lastScroll.current, place, messageTop);
          } else {
            mode.current = followsBottom(mode.current === "end", lastScroll.current, place) ? "end" : "free";
          }
        }
        lastScroll.current = placeOf(element);
      }}
      onWheel={() => {
        lastWheel.current = performance.now();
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

/** How long after a wheel its scroll can still come, in milliseconds. */
const wheelPauseMs = 200;

function placeOf(view: HTMLElement): ScrollPlace {
  return { top: view.scrollTop, height: view.scrollHeight, visible: view.clientHeight };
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
