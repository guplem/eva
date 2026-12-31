/**
 * Project mode: the projects with search and filter chips, the page of one project with a card per
 * clone, the chat of a clone with a header that says where it runs, the project details, and the
 * repository setup.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  api,
  type ChatBlocker,
  type CloneDetails,
  type CloneFetch,
  type Project,
  type RepositoryDetails,
  type ListedSession,
} from "../api/api.ts";
import { PushCloneDialog } from "./PushCloneDialog.tsx";
import { Toast } from "../ui/Toast.tsx";
import { useShownChat, type ChatApprovals } from "../sessions/ApprovalCard.tsx";
import {
  chatState,
  chatTree,
  rootChats,
  rootIdOf,
  unreadChats,
  workingSessions,
  type ChatState,
} from "../sessions/chat-list.ts";
import { useMarkSeen } from "../sessions/seen-chats.ts";
import type { LiveState } from "../api/live-state.ts";
import { seenPart, showsLastTurn } from "../sessions/branch-path.ts";
import { LeaveMarkedChat } from "../sessions/mark-unread.ts";
import { BranchesButton, useBranchStates, useShownBranch } from "../sessions/Branches.tsx";
import { Conversation } from "../sessions/Conversation.tsx";
import { UnpinnedChatPages } from "../pages/PinnedPage.tsx";
import { useShowError } from "../ui/show-error.ts";
import { ChatHeader, useChatActionRequest } from "../sessions/ChatHeader.tsx";
import { ChatPanel, tasksOf, useChatPanelShown } from "../sessions/ChatPanel.tsx";
import { Icon } from "../ui/icons.tsx";
import { SearchField } from "../ui/SearchField.tsx";
import { NewProjectDialog } from "./NewProjectDialog.tsx";
import { startChatAbout } from "../new-chat/NewChatDraft.tsx";
import { ProjectDetailsEditor } from "./ProjectDetailsEditor.tsx";
import { ProjectPage } from "./ProjectPage.tsx";
import { NeedsYouCard, ProjectsHome } from "./ProjectsHome.tsx";
import { ProjectStatsPage } from "./ProjectStats.tsx";
import { defaultRange, type RangeChoice } from "./projects-home.ts";
import { RepositorySetup } from "./RepositorySetup.tsx";
import {
  defaultListFilter,
  inUseRow,
  listFilterOf,
  matchesListFilter,
  shownTags,
  statusRow,
  tagsByUse,
  toggledChip,
  type ListFilter,
  type StatusCount,
} from "./project-format.ts";
import { projectStatusFilters } from "../../../../shared/project-statuses.ts";
import { ChatPanelLoading, ChatSkeleton } from "../sessions/ChatSkeleton.tsx";
import { ListSkeleton } from "../ui/Loading.tsx";
import { useOpenedTree } from "../sessions/opened-chats.ts";
import { goTo, goUp } from "../ui/back-layers.ts";
import { subscribeToStay } from "../ui/leave-guard.ts";
import { linkedChatIdOf, projectAddressOf, projectRouteOf, type ProjectRoute } from "../app/navigation.ts";
import { chatKind, chatKindName } from "../../../../shared/chat-kind.ts";
import { type LoadedClones, type Page, routeOfPage } from "./shown-page.ts";
import { useAddressPage } from "./address-page-hook.ts";
import { usePageChat } from "./page-chat-hook.ts";
import { FilterRowChips } from "./FilterRowChips.tsx";
import { ProjectCard } from "./ProjectCard.tsx";

interface ProjectViewProps {
  readonly sessions: readonly ListedSession[];
  readonly live: LiveState;
  readonly sidebarOpen: boolean;
  readonly onChanged: () => Promise<void>;
  readonly onNavigate: () => void;
  /** The chat that the address names; its project and clone open with it. */
  readonly linkedChat: ListedSession | null;
  /** `address` names the page of the opened chat, so the used link leaves the history. */
  readonly onLinkedChatOpened: (address?: string) => void;
  readonly approvals: ChatApprovals;
  /** The missing setup step that stops every chat, or null. */
  readonly blocker: ChatBlocker | null;
  /** True when Eva's machine can turn a voice note into text. */
  readonly voiceNotes: boolean;
}

/**
 * The filter words that parseProjectQuery reads in the search text. A typed word wins over its
 * chip. The status words come from the shared list. Keep the tag pattern in step with the parser
 * in `core/projects/project-catalog.ts`.
 */
const statusWordPattern = new RegExp(`(^|\\s)status:(${[...projectStatusFilters, "any"].join("|")})(\\s|$)`, "i");
const tagWordPattern = /(^|\s)(tag:|#)\S/i;

/** About three rows of tag chips on a phone. */
const shortTagListLength = 6;

export function ProjectView({
  sessions,
  live,
  sidebarOpen,
  onChanged,
  onNavigate,
  linkedChat,
  onLinkedChatOpened,
  approvals,
  blocker,
  voiceNotes,
}: ProjectViewProps): ReactElement {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ListFilter>(defaultListFilter);
  const [tag, setTag] = useState("");
  const [allTags, setAllTags] = useState<string[]>([]);
  const [tagsOpen, setTagsOpen] = useState(false);
  const tagChips = shownTags(allTags, tag, tagsOpen, shortTagListLength);
  /**
   * Null until the first read, so the list never says "No project matches." too early. "failed"
   * when the first read failed: no list is known, and a later failure keeps the list it has.
   */
  const [projects, setProjects] = useState<Project[] | "failed" | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  // The address names the page, so Back goes from a chat to its project, and from there to the list.
  const [route, setRoute] = useState<ProjectRoute>(() => projectRouteOf(window.location.hash));
  // The home page and the statistics page share the range, so it stays when the person moves between them.
  const [range, setRange] = useState<RangeChoice>(defaultRange);
  useEffect(() => {
    // A Telegram link names no page of Projects: the link effect opens its chat, with no flash of the list.
    const onHashChange = (): void => {
      if (linkedChatIdOf(window.location.hash) === null) setRoute(projectRouteOf(window.location.hash));
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  /** The page that a tap asked for. It shows at once when its address arrives, with no read. */
  const opening = useRef<Page | null>(null);
  const [loaded, setLoaded] = useState<LoadedClones | null>(null);
  const [listVersion, setListVersion] = useState(0);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const showError = useShowError();

  useEffect(() => {
    // A slow answer to an older search must not replace the answer to a newer one.
    let isCurrent = true;
    const timer = setTimeout(() => {
      // The page filters the statuses itself: the API takes one status, and the person can pick more.
      api.projects(search, "", tagWordPattern.test(search) ? "" : tag).then(
        (found) => {
          if (isCurrent) setProjects(found);
        },
        (caught: unknown) => {
          if (!isCurrent) return;
          setProjects((current) => current ?? "failed");
          showError(caught);
        },
      );
    }, 200);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [search, tag, listVersion, showError]);
  // A status word typed in the search wins over both filters.
  const typedStatus = statusWordPattern.test(search);
  const shownProjects = useMemo(
    () =>
      Array.isArray(projects) && !typedStatus
        ? projects.filter((project) => matchesListFilter(project.frontMatter, filter))
        : projects,
    [projects, typedStatus, filter],
  );

  // The tags come from every project, so a tag of a closed project is offered too. The home page counts every project.
  const [allProjects, setAllProjects] = useState<Project[] | null>(null);
  useEffect(() => {
    api.projects("", "").then((all) => {
      setAllTags(tagsByUse(all));
      setAllProjects(all);
    }, showError);
  }, [listVersion, showError]);

  const openProjectId = page?.project.id ?? null;
  // Null while the clones of the open project load, so the page never says "No clones yet" too early,
  // and never shows the cards of the project that was open before.
  const clones = loaded !== null && loaded.projectId === openProjectId ? loaded.clones : null;
  const clonesFailed = clones !== null && loaded?.failed === true;
  const [cloneVersion, setCloneVersion] = useState(0);
  /** A fetch or a pull of all clones, with its project: a page shows only the work of its own project. */
  const [syncWork, setSyncWork] = useState<{ readonly projectId: string; readonly label: string } | null>(null);
  const openProjectRef = useRef<string | null>(null);
  openProjectRef.current = page?.project.id ?? null;
  const [pulling, setPulling] = useState<string | null>(null);
  /** The projects, by id, whose new clone Eva makes now. */
  const [cloning, setCloning] = useState<ReadonlySet<string>>(new Set());
  // Eva may check a chat with a model, reset a clone or clone every repository, which takes seconds.
  const [startingChat, setStartingChat] = useState(false);
  /** The clone whose Push sheet is open. */
  const [pushing, setPushing] = useState<{
    readonly clone: CloneDetails;
    readonly repository: RepositoryDetails;
  } | null>(null);
  /** The message of the last push, for a toast. */
  const [pushed, setPushed] = useState<string | null>(null);
  useEffect(() => {
    if (openProjectId === null) return;
    // A slow answer for another project must not land on this page.
    let current = true;
    api.clones(openProjectId).then(
      (details) => {
        if (current) setLoaded({ projectId: openProjectId, clones: details });
      },
      (caught: unknown) => {
        if (!current) return;
        setLoaded({ projectId: openProjectId, clones: [], failed: true });
        showError(caught);
      },
    );
    return () => {
      current = false;
    };
  }, [openProjectId, cloneVersion, showError]);

  const actionRequest = useChatActionRequest();
  const clearAction = actionRequest.clear;

  // A linked Project chat opens in its clone, whatever the search and the filters show. A fork opens
  // as a branch of its first chat, because the page shows a chat with all its forks.
  const linkedId = linkedChat?.mode === "project" ? rootIdOf(linkedChat, sessions) : null;
  const linkedProjectId = linkedChat?.projectId ?? null;
  const linkedClone = linkedChat?.clone ?? null;
  // A specialist chat has no clone, and opens in its project all the same (#703).
  const linkedSpecialist = linkedChat !== null && chatKind(linkedChat) === "specialist";
  useEffect(() => {
    if (linkedId === null) return;
    if (linkedProjectId === null || (linkedClone === null && !linkedSpecialist)) {
      showError(new Error("The linked chat has no project or clone."));
      onLinkedChatOpened();
      setRoute({ kind: "list" });
      return;
    }
    clearAction();
    const next: ProjectRoute = { kind: "chat", projectId: linkedProjectId, chatId: linkedId };
    onLinkedChatOpened(projectAddressOf(next));
    setRoute(next);
  }, [linkedId, linkedProjectId, linkedClone, linkedSpecialist, showError, onLinkedChatOpened, clearAction]);

  const roots = useMemo(() => rootChats(sessions), [sessions]);
  const chatsOf = useCallback(
    (clone: CloneDetails): ListedSession[] => roots.filter((session) => session.startFolder === clone.path),
    [roots],
  );
  const specialistChats = (project: Project): ListedSession[] =>
    roots.filter((session) => session.projectId === project.id && chatKind(session) === "specialist");
  // The same rule as the clone cards: a chat counts when its clone folder is still there. A closed chat takes no work.
  // A type that changed by hand or on another machine can leave chats of both kinds (#703).
  const chatCount = (project: Project): number =>
    specialistChats(project).length +
    roots.filter(
      (session) =>
        session.projectId === project.id &&
        !session.closed &&
        session.clone !== null &&
        project.clones.includes(session.clone),
    ).length;

  /** The project whose page must make a new clone once it shows. Stay on unsaved changes makes none. */
  const cloneOnOpen = useRef<Project | null>(null);
  useEffect(
    () =>
      subscribeToStay(() => {
        cloneOnOpen.current = null;
      }),
    [],
  );
  const newCloneRef = useRef<(project: Project) => Promise<void>>(() => Promise.resolve());
  const show = useCallback((next: Page | null): void => {
    setError(null);
    setPage(next);
    // A chat may have changed files or the branch, so the clone cards ask git again.
    if (next?.kind === "project") setCloneVersion((version) => version + 1);
    const cloneFor = cloneOnOpen.current;
    cloneOnOpen.current = null;
    if (next?.kind === "project" && cloneFor?.id === next.project.id) void newCloneRef.current(cloneFor);
  }, []);
  const showNow = (next: Page | null): void => {
    opening.current = null;
    show(next);
  };

  // The details page can hold unsaved changes: the unsaved changes guard asks before the address changes.
  const open = (next: Page | null): void => {
    opening.current = next;
    goTo(projectAddressOf(routeOfPage(next)), () => showNow(next));
    onNavigate();
  };

  /** Opens the page above, such as the project of a chat. It steps back when the person came from there. */
  const openUp = (next: Page | null): void => {
    opening.current = next;
    goUp(projectAddressOf(routeOfPage(next)), () => showNow(next));
    onNavigate();
  };

  useAddressPage({ route, setRoute, page, loaded, sessions, opening, show, showError });

  // Eva picks the clone, so the cards load again to find it.
  const startChat = async (project: Project): Promise<void> => {
    setStartingChat(true);
    try {
      const chat = await api.newProjectChat(project.id);
      await onChanged();
      // Eva may have made a new clone, and the list counts the chats of the clones that it knows.
      setListVersion((version) => version + 1);
      if (chat.clone === null) {
        open({ kind: "chat", project, clone: null, chatId: chat.id });
        return;
      }
      const clone = (await api.clones(project.id)).find((candidate) => candidate.name === chat.clone);
      if (clone === undefined) throw new Error("The new chat's clone is not on this computer.");
      open({ kind: "chat", project, clone, chatId: chat.id });
    } catch (caught) {
      showError(caught);
    } finally {
      setStartingChat(false);
    }
  };

  /** Runs a fetch or a pull of all clones, and shows the fresh cards and each clone that failed. */
  const syncAll = useCallback(
    async (projectId: string, work: string, run: () => Promise<CloneFetch>): Promise<void> => {
      setSyncWork({ projectId, label: work });
      try {
        const result = await run();
        setLoaded((current) =>
          current === null || current.projectId === projectId ? { projectId, clones: result.clones } : current,
        );
        if (openProjectRef.current === projectId)
          setError(result.problems.length === 0 ? null : result.problems.join(" "));
      } catch (caught) {
        showError(caught);
      } finally {
        setSyncWork((current) => (current?.projectId === projectId ? null : current));
      }
    },
    [showError],
  );

  // A fetch on each open of a project, so the cards count the commits to pull. It needs the network,
  // so the cards show first, with the counts of the last fetch.
  useEffect(() => {
    if (openProjectId === null) return;
    void syncAll(openProjectId, "Eva checks the remote of each clone.", () => api.fetchClones(openProjectId));
  }, [openProjectId, syncAll]);

  const pullOne = async (project: Project, clone: CloneDetails, repository: RepositoryDetails): Promise<void> => {
    setPulling(`${clone.name}/${repository.name}`);
    try {
      await api.pullClone(project.id, clone.name, repository.name);
      setCloneVersion((version) => version + 1);
    } catch (caught) {
      showError(caught);
    } finally {
      setPulling(null);
    }
  };

  const pushOne = async (
    project: Project,
    clone: CloneDetails,
    repository: RepositoryDetails,
    note: string,
  ): Promise<void> => {
    const { message } = await api.pushClone(project.id, clone.name, repository.name, note);
    setPushing(null);
    const subject = message.split("\n")[0] ?? "";
    setPushed(subject === "" ? `Pushed ${repository.name}.` : `Pushed ${repository.name}: ${subject}`);
    setCloneVersion((version) => version + 1);
  };

  const newClone = async (project: Project): Promise<void> => {
    // The core only queues a second call, so it would make a second clone.
    if (cloning.has(project.id)) return;
    setCloning((ids) => new Set([...ids, project.id]));
    setError(null);
    try {
      await api.newClone(project.id);
      setCloneVersion((version) => version + 1);
      setListVersion((version) => version + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setCloning((ids) => new Set([...ids].filter((id) => id !== project.id)));
    }
  };
  newCloneRef.current = newClone;

  /** Rethrows, so the question stays open after a refusal. */
  const deleteClone = async (project: Project, clone: CloneDetails): Promise<void> => {
    try {
      await api.deleteClone(project.id, clone.name);
    } catch (caught) {
      showError(caught);
      throw caught;
    }
    setCloneVersion((version) => version + 1);
    setListVersion((version) => version + 1);
    // The chats of the clone are gone, so the list of chats changes too.
    await onChanged();
  };

  // The filters may hide the new project, but its page opens all the same. A new specialist opens its first chat.
  const openCreated = async (projectId: string, chatId: string | null): Promise<void> => {
    setCreating(false);
    setListVersion((version) => version + 1);
    try {
      if (chatId !== null) await onChanged();
      const created = (await api.projects("", "")).find((candidate) => candidate.id === projectId);
      if (created === undefined) return;
      if (chatId === null) open({ kind: "project", project: created });
      else open({ kind: "chat", project: created, clone: null, chatId });
    } catch (caught) {
      showError(caught);
    }
  };

  // A saved title or status shows at once in the open page, even when the filters hide the project.
  const reloadProject = async (projectId: string): Promise<void> => {
    setListVersion((version) => version + 1);
    try {
      const fresh = (await api.projects("", "")).find((candidate) => candidate.id === projectId);
      if (fresh !== undefined)
        setPage((current) => (current?.project.id === projectId ? { ...current, project: fresh } : current));
    } catch (caught) {
      showError(caught);
    }
  };

  const chat = usePageChat({ page, roots, heirs: live.heirs, opening, setRoute });
  // A specialist chat has no clone, so its header names no repository (#703).
  const pageRepositories = page?.kind === "chat" ? (page.clone?.repositories ?? []) : [];

  const listedTree = chat === undefined ? [] : chatTree(chat, sessions);
  const openedTree = useOpenedTree(listedTree);
  // Until the turns arrive, the facts of the list stand in with no turns, and the chat shows its skeleton.
  const tree = openedTree ?? listedTree.map((session) => ({ ...session, turns: [] }));
  const branch = useShownBranch(tree, linkedChat?.id ?? null, live.heirs);
  const branchStates = useBranchStates(tree, branch.id, approvals.pending, live);
  // Only the chat page shows a conversation: on the other pages the tree is empty, so no chat is on screen.
  // Only the shown branch shows its requests as cards, so a hidden branch gets the notice.
  useShownChat(approvals.onShowChat, branch.id === null ? [] : [branch.id]);
  const approvalSessionIds = approvals.pending.map((approval) => approval.sessionId);
  const isWorking = (candidate: ListedSession): boolean =>
    chatTree(candidate, sessions).some((session) => live.steps[session.id] !== undefined);
  const workingIds = workingSessions(sessions, (sessionId) => live.steps[sessionId] !== undefined);
  const stateOf = (candidate: ListedSession): ChatState =>
    chatState(chatTree(candidate, sessions), (sessionId) => workingIds.has(sessionId), approvalSessionIds);
  // On a phone, the open list covers the chat.
  useMarkSeen(branch.id === null ? [] : seenPart(tree, branch.id), !sidebarOpen);
  // A project card says when one of its chats has an answer that the person did not see (#614).
  const unreadProjects = new Set(
    unreadChats(sessions, branch.id === null || sidebarOpen ? [] : [branch.id]).map((session) => session.projectId),
  );
  // A chat of the home page opens by its address: the page reads its project and its clone, as after a reload.
  const openHomeChat = (picked: ListedSession): void => {
    if (picked.projectId === null) return;
    clearAction();
    opening.current = null;
    goTo(projectAddressOf({ kind: "chat", projectId: picked.projectId, chatId: picked.id }));
    onNavigate();
  };
  const [panelShown, togglePanel] = useChatPanelShown();
  const chatDetails = {
    tree,
    // The Mode line names a chat in a project folder after the project's type (#768).
    ...(page === null ? {} : { projectType: page.project.frontMatter.type }),
    shownId: branch.id,
    sessions,
    onChanged,
    tasks: tasksOf(
      live.tasks,
      tree.map((session) => session.id),
    ),
  };

  // The statistics page has no project: on a phone it covers the list, as a project page does.
  const statsShown = route.kind === "stats" && page === null;
  const openStats = (): void => {
    goTo(projectAddressOf({ kind: "stats" }));
    onNavigate();
  };
  const filterList = (count: StatusCount): void => {
    setSearch("");
    setFilter(listFilterOf(count));
  };

  /**
   * Leaves a chat that the person marks as unread for its project page (#1101). The page marks what it shows as
   * seen, so it must not show the marked answer. A new entry also takes the place of each open layer, such as a sheet.
   */
  const leaveMarked = (sessionId: string): void => {
    if (page?.kind !== "chat" || chat === undefined) return;
    if (sessionId !== chat.id && (branch.id === null || !showsLastTurn(tree, branch.id, sessionId))) return;
    clearAction();
    open({ kind: "project", project: page.project });
  };

  return (
    <LeaveMarkedChat.Provider value={leaveMarked}>
      <div className={`layout${page === null && !statsShown ? " list-home" : ""}`}>
        <nav className={`sidebar${sidebarOpen ? " open" : ""}`} aria-label="Projects">
          <div className="list-title-row">
            <h2 className="list-title">Projects</h2>
            <div className="list-title-actions">
              <button
                className="icon-button"
                aria-label="Statistics"
                data-tooltip="Statistics"
                aria-current={statsShown ? "page" : undefined}
                onClick={openStats}
              >
                <Icon name="chart" />
              </button>
              <button
                className="primary"
                aria-label="New project"
                data-tooltip="New project"
                onClick={() => setCreating(true)}
              >
                <Icon name="plus" />
              </button>
            </div>
          </div>
          {page === null && allProjects !== null && (
            <NeedsYouCard
              className="phone-only"
              chats={roots}
              projects={allProjects}
              stateOf={stateOf}
              onOpenChat={openHomeChat}
            />
          )}
          <SearchField onSide label="Search projects" value={search} onChange={setSearch} />
          <FilterRowChips
            row={statusRow}
            picked={filter.statuses}
            onTap={(status) => setFilter({ ...filter, statuses: toggledChip(filter.statuses, status, statusRow) })}
          />
          <FilterRowChips
            row={inUseRow}
            picked={filter.inUse}
            onTap={(choice) => setFilter({ ...filter, inUse: toggledChip(filter.inUse, choice, inUseRow) })}
          />
          {allTags.length > 0 && (
            <div className="filter-chips" role="group" aria-label="Tag">
              {tagChips.shown.map((candidate) => (
                <button
                  key={candidate}
                  className="filter-chip"
                  aria-pressed={tag === candidate}
                  onClick={() => setTag(tag === candidate ? "" : candidate)}
                >
                  {tag === candidate && <Icon name="check" className="choice-tick" />}#{candidate}
                </button>
              ))}
              {(tagsOpen || tagChips.hidden > 0) && (
                <button className="filter-chip more" aria-expanded={tagsOpen} onClick={() => setTagsOpen(!tagsOpen)}>
                  {tagsOpen ? "Fewer tags" : `+${tagChips.hidden} more`}
                </button>
              )}
            </div>
          )}
          {projects === null && <ListSkeleton label="Loading the projects…" rows={3} shape="projects" />}
          {projects === "failed" && (
            <div className="muted" role="status">
              Eva could not read the projects.{" "}
              <button
                onClick={() => {
                  setProjects(null);
                  setListVersion((version) => version + 1);
                }}
              >
                Try again
              </button>
            </div>
          )}
          {Array.isArray(shownProjects) && shownProjects.length === 0 && (
            <span className="muted">No project matches.</span>
          )}
          {Array.isArray(shownProjects) &&
            shownProjects.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                chatCount={chatCount(project)}
                unread={unreadProjects.has(project.id)}
                isOpen={page?.project.id === project.id}
                onOpen={(kind) => open({ kind, project })}
                onNewClone={() => {
                  cloneOnOpen.current = project;
                  open({ kind: "project", project });
                }}
              />
            ))}
        </nav>
        {creating && (
          <NewProjectDialog
            onClose={() => setCreating(false)}
            onCreated={(projectId, chatId) => void openCreated(projectId, chatId)}
          />
        )}
        {sidebarOpen && page !== null && (
          <button className="sidebar-backdrop" aria-label="Close the list" onClick={onNavigate} />
        )}
        <main className="main">
          {statsShown ? (
            <ProjectStatsPage
              projects={allProjects}
              range={range}
              onRangeChange={setRange}
              onBack={() => goUp(projectAddressOf({ kind: "list" }))}
              onOpenProject={(project) => open({ kind: "project", project })}
              onFilterStatus={(chosen) => {
                filterList(chosen);
                goUp(projectAddressOf({ kind: "list" }));
              }}
            />
          ) : page === null ? (
            <ProjectsHome
              range={range}
              onRangeChange={setRange}
              projects={allProjects}
              chats={roots}
              stateOf={stateOf}
              onOpenChat={openHomeChat}
              onOpenProject={(project) => open({ kind: "project", project })}
              onFilterStatus={filterList}
            />
          ) : page.kind === "details" ? (
            <ProjectDetailsEditor
              key={page.project.id}
              projectId={page.project.id}
              onSaved={() => void reloadProject(page.project.id)}
              onBack={() => openUp({ kind: "project", project: page.project })}
            />
          ) : page.kind === "setup" ? (
            <RepositorySetup
              key={page.project.id}
              projectId={page.project.id}
              title={page.project.title}
              onBack={() => openUp({ kind: "project", project: page.project })}
              onFix={(request) => startChatAbout(page.project.id, request)}
            />
          ) : page.kind === "chat" && chat !== undefined ? (
            <>
              <ChatHeader
                key={actionRequest.headerProps(chat.id).key}
                startWith={actionRequest.headerProps(chat.id).startWith}
                chat={chat}
                details={chatDetails}
                subtitle={
                  <span className="crumbs">
                    <button className="crumb" onClick={() => openUp({ kind: "project", project: page.project })}>
                      {page.project.title}
                    </button>
                    {page.clone !== null && <>{" › "}</>}
                    {page.clone?.name}
                    {pageRepositories.map((repository) =>
                      repository.branch === null ? null : (
                        <span key={repository.path} className="crumb-detail">
                          {" · "}
                          {pageRepositories.length > 1 && `${repository.name}: `}
                          <span className="mono">{repository.branch}</span>
                        </span>
                      ),
                    )}
                  </span>
                }
                extra={
                  <>
                    {pageRepositories.map((repository) =>
                      repository.pullRequest === null ? null : (
                        <span key={repository.path} className="pill idle">
                          {pageRepositories.length > 1 && `${repository.name} `}PR #{repository.pullRequest}
                        </span>
                      ),
                    )}
                    {/* Eva adds no prompt and no skill here: the chip only says which mode runs. */}
                    <span className="mode-chip soft">
                      <Icon name="briefcase" />{" "}
                      <span className="mode-chip-label">
                        {page.clone === null
                          ? chatKindName("specialist", page.project.frontMatter.type)
                          : "Project mode"}
                      </span>
                    </span>
                    <BranchesButton tree={tree} shown={branch} states={branchStates} />
                  </>
                }
                back={{
                  label: "Back to the project",
                  onClick: () => openUp({ kind: "project", project: page.project }),
                }}
                panelShown={panelShown}
                onTogglePanel={togglePanel}
                onChanged={onChanged}
              />
              {openedTree === null ? (
                <ChatSkeleton />
              ) : (
                <UnpinnedChatPages
                  tree={tree}
                  chat={branch.id}
                  takesMessages={tree.find((session) => session.id === branch.id)?.closed !== true}
                >
                  <Conversation
                    root={tree[0] ?? { ...chat, turns: [] }}
                    tree={tree}
                    shown={branch}
                    sessions={sessions}
                    live={live}
                    onChanged={onChanged}
                    approvals={approvals}
                    blocker={blocker}
                    voiceNotes={voiceNotes}
                    projectTitle={page.project.title}
                  />
                </UnpinnedChatPages>
              )}
            </>
          ) : (
            <ProjectPage
              project={page.project}
              clones={clones}
              chatsOf={chatsOf}
              stateOf={stateOf}
              isWorking={isWorking}
              error={error}
              clonesFailed={clonesFailed}
              onBackToList={() => openUp(null)}
              onDetails={() => open({ kind: "details", project: page.project })}
              onSetup={() => open({ kind: "setup", project: page.project })}
              onNewClone={() => void newClone(page.project)}
              makingClone={cloning.has(page.project.id)}
              specialistChats={specialistChats(page.project)}
              onOpenChat={(clone, picked, action) => {
                if (action === undefined) clearAction();
                else actionRequest.ask(picked.id, action);
                open({ kind: "chat", project: page.project, clone, chatId: picked.id });
              }}
              onNewChat={() => void startChat(page.project)}
              onAskEva={() => startChatAbout(page.project.id)}
              startingChat={startingChat}
              onDeleteClone={(clone) => deleteClone(page.project, clone)}
              syncWork={syncWork?.projectId === page.project.id ? syncWork.label : null}
              pulling={pulling}
              onCheckRemotes={() =>
                void syncAll(page.project.id, "Eva checks the remote of each clone.", () =>
                  api.fetchClones(page.project.id),
                )
              }
              onPullAll={() =>
                void syncAll(page.project.id, "Eva pulls each clone that is behind.", () =>
                  api.pullClones(page.project.id),
                )
              }
              onPull={(clone, repository) => void pullOne(page.project, clone, repository)}
              onPush={(clone, repository) => setPushing({ clone, repository })}
            />
          )}
          {pushing !== null && page?.kind === "project" && (
            <PushCloneDialog
              cloneName={pushing.clone.name}
              repository={pushing.repository}
              onClose={() => setPushing(null)}
              onPush={(note) => pushOne(page.project, pushing.clone, pushing.repository, note)}
            />
          )}
          {pushed !== null && <Toast message={pushed} onClose={() => setPushed(null)} />}
        </main>
        {/* The inspector is about one chat, so a project page has none. */}
        {chat !== undefined &&
          (openedTree === null ? (
            panelShown && <ChatPanelLoading />
          ) : (
            <ChatPanel shown={panelShown} {...chatDetails} />
          ))}
      </div>
    </LeaveMarkedChat.Provider>
  );
}
