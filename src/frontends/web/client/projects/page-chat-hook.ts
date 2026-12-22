import { useEffect, useState, type RefObject } from "react";
import type { ListedSession } from "../api/api.ts";
import { latestId, type LiveState } from "../api/live-state.ts";
import { projectAddressOf, type ProjectRoute } from "../app/navigation.ts";
import { leaveFor, replaceAddress } from "../ui/back-layers.ts";
import { routeOfPage, type Page } from "./shown-page.ts";

/**
 * The chat of a chat page, or undefined. The address follows the fork that takes the place of a deleted
 * chat, and a chat that is gone gives its place to its project page.
 */
export function usePageChat({
  page,
  roots,
  heirs,
  opening,
  setRoute,
}: {
  readonly page: Page | null;
  /** The chats of the list with no parent. */
  readonly roots: readonly ListedSession[];
  readonly heirs: LiveState["heirs"];
  /** The page that the next address shows at once, with no read. */
  readonly opening: RefObject<Page | null>;
  readonly setRoute: (route: ProjectRoute) => void;
}): ListedSession | undefined {
  // A deleted first branch gives its place to a fork (issue 647). Until the list knows it, the old record answers.
  const chat =
    page?.kind === "chat"
      ? (roots.find((candidate) => candidate.id === latestId(page.chatId, heirs)) ??
        roots.find((candidate) => candidate.id === page.chatId))
      : undefined;
  const heirChatId = page?.kind === "chat" && chat !== undefined && chat.id !== page.chatId ? chat.id : null;
  useEffect(() => {
    // The address names the fork that took the place, so a reload opens it. The page itself stays.
    if (heirChatId === null || page?.kind !== "chat") return;
    const next: Page = { ...page, chatId: heirChatId };
    opening.current = next;
    replaceAddress(projectAddressOf(routeOfPage(next)));
    setRoute(routeOfPage(next));
  }, [heirChatId, page]);
  // The open chat is gone, for example deleted: its project page shows again. Only a chat that was
  // on the page counts: a new chat can be missing from a session list that is late or failed.
  const [shownChatId, setShownChatId] = useState<string | null>(null);
  const shownId = chat?.id ?? null;
  useEffect(() => {
    if (shownId !== null) setShownChatId(shownId);
  }, [shownId]);
  const chatIsGone =
    page?.kind === "chat" &&
    chat === undefined &&
    shownChatId !== null &&
    [page.chatId, latestId(page.chatId, heirs)].includes(shownChatId);
  const goneProject = chatIsGone ? page.project : null;
  useEffect(() => {
    if (goneProject === null) return;
    const above: Page = { kind: "project", project: goneProject };
    opening.current = above;
    leaveFor(projectAddressOf(routeOfPage(above)), () => setRoute(routeOfPage(above)));
  }, [goneProject]);
  return chat;
}
