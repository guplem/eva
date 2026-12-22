import type { ReactElement } from "react";
import { Icon } from "../ui/icons.tsx";
import { navChoice, navParts } from "./nav-choice.ts";
import { homePage, notificationCenter, type Destination, type NavEntry } from "./navigation.ts";
import { isLifeKind } from "../../../../shared/life-kinds.ts";
import { Skeleton, copies, Ghost } from "../ui/skeleton-parts.tsx";
import {
  ConversationSkeleton,
  ChatListSkeleton,
  ChatHeaderSkeleton,
  ChatPanelSkeleton,
} from "../sessions/ChatSkeleton.tsx";
import { CardsSkeleton } from "../ui/Loading.tsx";
import { SettingsSkeleton } from "../settings/SettingsSkeleton.tsx";
import { ProjectListSkeleton } from "../projects/ProjectListSkeleton.tsx";
import { LifePageSkeleton } from "../life/LifeSkeleton.tsx";
import { FilesSkeleton } from "../files/FilesSkeleton.tsx";
import { EvaWorkSkeleton, ThingsSkeleton } from "../things/ThingsSkeleton.tsx";
import { ComposerSkeleton } from "../composer/ComposerSkeleton.tsx";

/** The header of the home page: no title on screen, and the bell at the right. A phone adds the ☰ and the gear (#1037). */
function HomeHeaderSkeleton({ isPhone }: { readonly isPhone: boolean }): ReactElement {
  return (
    <div className="main-header chat-header home-header" {...copies(".main-header")}>
      {isPhone && (
        <button className="icon-button" disabled {...copies(".pages-menu-button")}>
          <Ghost className="icon" />
        </button>
      )}
      <div className="home-actions">
        <button className="icon-button" disabled {...copies(".home-bell")}>
          <Ghost className="icon" />
        </button>
        {isPhone && (
          <button className="icon-button" disabled {...copies(".home-gear")}>
            <Ghost className="icon" />
          </button>
        )}
      </div>
    </div>
  );
}

/** The main navigation: the visor, a button for each destination, and Settings at the end. */
function MainNavSkeleton({
  current,
  isPhone,
}: {
  readonly current: Destination;
  readonly isPhone: boolean;
}): ReactElement {
  const parts = navParts(navChoice(), isPhone);
  const button = (destination: NavEntry): ReactElement => (
    <button
      key={destination.id}
      className={`nav-button nav-${destination.id}`}
      disabled
      aria-current={destination.id === current ? "page" : undefined}
      {...copies(`.main-nav .nav-${destination.id}`)}
    >
      <span className="nav-icon">
        <Ghost className="nav-glyph">
          <Icon name={destination.icon} />
        </Ghost>
      </span>
      <span className="nav-label">
        <Ghost>{destination.label}</Ghost>
      </span>
    </button>
  );
  return (
    <div className="main-nav">
      <button
        className="main-nav-visor"
        disabled
        aria-current={current === homePage ? "page" : undefined}
        {...copies(".main-nav-visor")}
      >
        <span className="nav-icon">
          <span className="mk skeleton-visor" />
        </span>
        <span className="nav-label">
          <Ghost>Eva</Ghost>
        </span>
      </button>
      <div className="main-nav-scroll">{parts.scroll.map(button)}</div>
      {parts.foot.map(button)}
    </div>
  );
}

/**
 * The first load of the page, before Eva answers: the navigation, then the shape of the page
 * that opens. A chat shows the chat list, the chat and, when the person keeps them shown, its details.
 */
export function AppSkeleton({
  page,
  chatPanel = false,
  project = "list",
  isPhone = false,
  lifeEntity = false,
}: {
  readonly page: Destination;
  /** A Life page opens one entity, not the list. */
  readonly lifeEntity?: boolean;
  /** The page of Projects that opens: the list, a project, or one of its chats. */
  readonly project?: "list" | "page" | "chat";
  /** The person keeps the details of a chat shown. */
  readonly chatPanel?: boolean;
  /** A phone shows its own, shorter list of navigation entries. */
  readonly isPhone?: boolean;
}): ReactElement {
  return (
    <Skeleton label="Loading Eva…" className="app">
      <MainNavSkeleton current={page} isPhone={isPhone} />
      <div className="app-body">
        {page === "chats" && (
          <div className="layout">
            <ChatListSkeleton />
            <div className="main">
              <ChatHeaderSkeleton />
              <ConversationSkeleton />
            </div>
            {chatPanel && <ChatPanelSkeleton />}
          </div>
        )}
        {page === "projects" &&
          (project === "list" ? (
            <div className="layout list-home">
              <ProjectListSkeleton />
              <div className="main" />
            </div>
          ) : (
            <div className="layout">
              <ProjectListSkeleton />
              <div className="main">
                {project === "chat" ? (
                  <>
                    <ChatHeaderSkeleton />
                    <ConversationSkeleton />
                  </>
                ) : (
                  <div className="page-skeleton">
                    <CardsSkeleton cards={2} />
                  </div>
                )}
              </div>
              {project === "chat" && chatPanel && <ChatPanelSkeleton />}
            </div>
          ))}
        {isLifeKind(page) && <LifePageSkeleton kind={page} entity={lifeEntity} />}
        {page === "files" && <FilesSkeleton />}
        {page === "eva-work" && <EvaWorkSkeleton />}
        {page === "things" && <ThingsSkeleton />}
        {page === "settings" && <SettingsSkeleton />}
        {page === homePage && (
          // The home page is a page of its own, with no chat list (#1037): the widgets, then the message box.
          <div className="main">
            <HomeHeaderSkeleton isPhone={isPhone} />
            <div className="page-skeleton home-skeleton">
              <CardsSkeleton />
            </div>
            <ComposerSkeleton />
          </div>
        )}
        {page === notificationCenter && (
          <div className="main">
            <div className="page-skeleton">
              <CardsSkeleton />
            </div>
          </div>
        )}
      </div>
    </Skeleton>
  );
}
