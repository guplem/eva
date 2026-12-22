import { useEffect, useRef, type RefObject } from "react";
import { api, type ListedSession } from "../api/api.ts";
import { projectAddressOf, projectRouteOf, type ProjectRoute } from "../app/navigation.ts";
import { replaceAddress } from "../ui/back-layers.ts";
import { chatKind } from "../../../../shared/chat-kind.ts";
import { routeOfPage, type LoadedClones, type Page } from "./shown-page.ts";

/** Shows the page that the address names, and reads its project and its clone when no tap gave them. */
export function useAddressPage({
  route,
  setRoute,
  page,
  loaded,
  sessions,
  opening,
  show,
  showError,
}: {
  readonly route: ProjectRoute;
  readonly setRoute: (route: ProjectRoute) => void;
  readonly page: Page | null;
  readonly loaded: LoadedClones | null;
  readonly sessions: readonly ListedSession[];
  /** The page that a tap asked for. This hook takes it when its address arrives. */
  readonly opening: RefObject<Page | null>;
  readonly show: (next: Page | null) => void;
  readonly showError: (caught: unknown) => void;
}): void {
  // The reads below see the newest page and clones, with no new run at each change.
  const pageRef = useRef(page);
  pageRef.current = page;
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  // Each new address shows its page. A tap gave the page already. Back, a reload or a link reads it.
  const routeAddress = projectAddressOf(route);
  useEffect(() => {
    const wanted = projectRouteOf(routeAddress);
    const tapped = opening.current;
    opening.current = null;
    if (wanted.kind === "list" || wanted.kind === "stats") {
      show(null);
      return undefined;
    }
    if (tapped !== null && projectAddressOf(routeOfPage(tapped)) === routeAddress) {
      // A tap can wait behind an unsaved changes question, and a save meanwhile can change the project.
      const fresh = pageRef.current?.project;
      show(fresh?.id === tapped.project.id ? { ...tapped, project: fresh } : tapped);
      return undefined;
    }
    let current = true;
    // A function, not the variable: after an await, the checker still reads the variable as true.
    const isCurrent = (): boolean => current;
    /** The page is gone, such as a deleted chat: the page above shows in its place. */
    const replace = (above: ProjectRoute): void => {
      replaceAddress(projectAddressOf(above));
      setRoute(above);
    };
    void (async (): Promise<void> => {
      try {
        const known = pageRef.current?.project;
        const project =
          known?.id === wanted.projectId
            ? known
            : (await api.projects("", "")).find((candidate) => candidate.id === wanted.projectId);
        if (!isCurrent()) return;
        if (project === undefined) {
          showError(new Error("This project is not on this computer any more."));
          replace({ kind: "list" });
          return;
        }
        if (wanted.kind !== "chat") {
          show({ kind: wanted.kind, project });
          return;
        }
        const record = sessionsRef.current.find((session) => session.id === wanted.chatId);
        if (record !== undefined && chatKind(record) === "specialist") {
          show({ kind: "chat", project, clone: null, chatId: wanted.chatId });
          return;
        }
        const cloneName = record?.clone ?? null;
        // The cards of the open project know the clone, unless it is new, such as the clone of a fork.
        const shown = loadedRef.current;
        const clone =
          (shown?.projectId === project.id ? shown.clones : []).find((candidate) => candidate.name === cloneName) ??
          (await api.clones(project.id)).find((candidate) => candidate.name === cloneName);
        if (!isCurrent()) return;
        if (clone === undefined) {
          showError(new Error("This chat or its clone is not on this computer any more."));
          replace({ kind: "project", projectId: project.id });
          return;
        }
        show({ kind: "chat", project, clone, chatId: wanted.chatId });
      } catch (caught) {
        if (isCurrent()) showError(caught);
      }
    })();
    return () => {
      current = false;
    };
  }, [routeAddress, show, showError]);
}
