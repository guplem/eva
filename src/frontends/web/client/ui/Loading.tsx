/**
 * The standard waits of the web page. A wait inside a card shows a `ProgressBar`. A button that
 * waits also shows a `ButtonSpinner`. A wait for content that fills a large area shows a
 * skeleton with the shape of that content.
 */
import { Fragment, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { Icon } from "./icons.tsx";
import { navChoice, navParts } from "../app/nav-choice.ts";
import { evaWorkTitle, homePage, notificationCenter, type Destination, type NavEntry } from "../app/navigation.ts";
import { settingsSections } from "../settings/settings-routes.ts";
import { inUseRow, statusRow } from "../projects/project-format.ts";
import { lifePages } from "../life/life-pages.ts";
import { isLifeKind, type LifeKind } from "../../../../shared/life-kinds.ts";

/**
 * A pill bar with the sentence of the wait. A known share (0 to 1) fills the bar and shows the
 * percentage. With no share, lines run across the bar, so the person sees that the work goes on.
 * A detail, such as the time left, goes beside the percentage.
 */
export function ProgressBar({
  label,
  share = null,
  detail = null,
}: {
  readonly label: string;
  readonly share?: number | null;
  readonly detail?: string | null;
}): ReactElement {
  const percent = share === null ? null : Math.round(Math.min(1, Math.max(0, share)) * 100);
  const side = [percent === null ? null : `${String(percent)}%`, detail].filter((part) => part !== null).join(" · ");
  return (
    <div className="progress">
      <div className="progress-text">
        {/* Only the sentence is a status: a percentage that changes each second would talk too much. */}
        <span role="status">{label}</span>
        {side !== "" && (
          <span className="progress-percent" aria-hidden="true">
            {side}
          </span>
        )}
      </div>
      <div
        className={percent === null ? "progress-track running" : "progress-track"}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(percent === null ? {} : { "aria-valuenow": percent })}
        {...(detail === null ? {} : { "aria-valuetext": side })}
      >
        <span className="progress-fill" style={percent === null ? undefined : { width: `${String(percent)}%` }} />
      </div>
    </div>
  );
}

/**
 * The wait inside a button, before its label. A known share (0 to 1) fills the ring, as a
 * `ProgressBar` fills its track. With no share, an arc turns. The label of the button and the
 * `ProgressBar` below it give the words, so a screen reader skips the ring.
 */
export function ButtonSpinner({ share = null }: { readonly share?: number | null }): ReactElement {
  const percent = share === null ? null : Math.round(Math.min(1, Math.max(0, share)) * 100);
  return (
    <svg
      className={percent === null ? "button-spinner running" : "button-spinner"}
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <circle className="button-spinner-track" cx="8" cy="8" r="6" />
      {/* A path length of 100 makes the dash of the arc equal to the percentage. */}
      <circle
        className="button-spinner-arc"
        cx="8"
        cy="8"
        r="6"
        pathLength={100}
        strokeDasharray={`${String(percent ?? 28)} 100`}
      />
    </svg>
  );
}

/**
 * The box of a skeleton. The shapes are hidden from a screen reader, which reads the sentence
 * instead, and they take no focus. A skeleton inside a larger one has no sentence of its own.
 *
 * A skeleton reuses the frame of its page: the same elements and classes, so the page CSS puts
 * each part where the real part goes. Only the content is grey. A part that stands for a real
 * part names it in `data-copies`, and `test/e2e/skeletons.spec.ts` checks that both have one place.
 */
function Skeleton({
  label,
  className,
  children,
}: {
  readonly label: string | undefined;
  readonly className: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div className={`skeleton ${className}`} aria-busy="true">
      {label !== undefined && (
        <span className="visually-hidden" role="status">
          {label}
        </span>
      )}
      <div className="skeleton-shapes" aria-hidden="true" inert>
        {children}
      </div>
    </div>
  );
}

/** The real part that a skeleton part stands for, and the edges that must match. All four by default. */
function copies(selector: string, edges?: string): Record<string, string> {
  return edges === undefined ? { "data-copies": selector } : { "data-copies": selector, "data-edges": edges };
}

/** One grey line of text. The width varies, so the lines look like real text. */
function Line({ width, className = "" }: { readonly width: string; readonly className?: string }): ReactElement {
  const style: CSSProperties = { width };
  return <span className={`skeleton-line ${className}`} style={style} />;
}

/** A grey line one text line high in the font around it, so its box has the height of the real text. */
function Text({ width }: { readonly width: string }): ReactElement {
  return (
    <span className="skeleton-text">
      <Line width={width} />
    </span>
  );
}

/**
 * A grey word or icon that is not data, such as a menu label. Its content is invisible, so it
 * has the size of the real word. A grey control, such as a button, is the real element with the
 * `skeleton-ghost` class: it takes the exact size of the real control.
 */
function Ghost({
  className = "",
  children,
}: {
  readonly className?: string;
  readonly children?: ReactNode;
}): ReactElement {
  return <span className={`skeleton-ghost ${className}`}>{children}</span>;
}

const lineWidths = ["72%", "54%", "64%", "46%", "80%", "58%"];

/** The names of a facts list are short words, such as "Eva" or "git". */
const nameWidths = ["40px", "64px", "52px", "72px", "48px"];

/** The names of files and folders in a folder card. */
const fileNameWidths = ["56px", "72px", "48px", "88px", "64px"];

/** The values of a facts list are short too: a version, "Not installed", or a version with a button. */
const valueWidths = ["44px", "52px", "140px", "76px", "48px", "120px"];

function widthAt(index: number): string {
  return lineWidths[index % lineWidths.length] ?? "60%";
}

/** A title or a name is short, and its width in px, because it sits in a row that takes the width of its content. */
function nameWidthAt(index: number): string {
  return nameWidths[index % nameWidths.length] ?? "64px";
}

function indexesOf(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

/** The rows of a `facts` list, such as the Versions card: a short name, then a value. */
export function FactsSkeleton({ label, rows }: { readonly label?: string; readonly rows: number }): ReactElement {
  return (
    <Skeleton label={label} className="facts-skeleton">
      {indexesOf(rows).map((index) => (
        <span key={index} className="skeleton-fact">
          <Line width={nameWidthAt(index)} />
          <Line width={valueWidths[index % valueWidths.length] ?? "64px"} />
        </span>
      ))}
    </Skeleton>
  );
}

/**
 * The items of a list. Each shape copies one list: `chats` the chat list, `projects` the project
 * cards, `files` the card of a folder, and `plain` any other list, such as the releases.
 */
export function ListSkeleton({
  label,
  rows = 6,
  shape = "plain",
}: {
  readonly label?: string;
  readonly rows?: number;
  readonly shape?: "plain" | "chats" | "projects" | "files";
}): ReactElement {
  const indexes = indexesOf(rows);
  return (
    <Skeleton label={label} className={`list-skeleton ${shape}`}>
      {shape === "chats" && (
        <div className="chat-group" {...copies(".chat-group", "left top right")}>
          <h3>
            <Text width="44px" />
          </h3>
          {indexes.map((index) => (
            <span
              key={index}
              className="list-item chat-item"
              {...(index === 0 ? copies(".chat-item", "left top right") : {})}
            >
              <span className="chat-item-title">
                <Text width={widthAt(index)} />
              </span>
              <span className="chat-item-time">
                <Text width="24px" />
              </span>
              <span className="chat-item-preview">
                <Text width={widthAt(index + 3)} />
              </span>
            </span>
          ))}
        </div>
      )}
      {/* The row of tag filters above the cards comes with the projects, so the top of a card can move. */}
      {shape === "projects" &&
        indexes.map((index) => (
          <span key={index} className="project-card" {...(index === 0 ? copies(".project-card", "left right") : {})}>
            <span className="card-row">
              <b>
                <Text width={index % 2 === 0 ? "88px" : "72px"} />
              </b>
              <Ghost className="pill">Active</Ghost>
            </span>
            <span className="card-row muted">
              <Text width="80px" />
            </span>
          </span>
        ))}
      {shape === "files" && (
        <ul className="files-list" {...copies(".files-list", "left top right")}>
          {indexes.map((index) => (
            <li key={index}>
              <span className="files-entry" {...(index === 0 ? copies(".files-entry") : {})}>
                <Ghost className="icon" />
                <Text width={fileNameWidths[index % fileNameWidths.length] ?? "64px"} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {shape === "plain" &&
        indexes.map((index) => (
          <span key={index} className="skeleton-item">
            <Line width={widthAt(index)} className="title" />
            <Line width="32px" className="time" />
            <Line width={widthAt(index + 3)} />
          </span>
        ))}
    </Skeleton>
  );
}

/** The buttons under each answer of Eva. */
const answerActions = ["Retry", "Fork", "Copy"];

/**
 * A chat: a question of the person, then an answer of Eva, twice, and the message box. It uses
 * the classes of the chat, so the visor sits at the bottom of the answer, as in the chat.
 */
/** The open chat while its turns load: the list holds no turns, so each chat reads its own (#1046). */
export function ChatSkeleton(): ReactElement {
  return (
    <Skeleton label="Loading the chat…" className="chat-skeleton">
      <ConversationSkeleton />
    </Skeleton>
  );
}

/** The details of the open chat while its turns load. */
export function ChatPanelLoading(): ReactElement {
  return (
    <Skeleton label={undefined} className="chat-panel-skeleton">
      <ChatPanelSkeleton />
    </Skeleton>
  );
}

function ConversationSkeleton(): ReactElement {
  return (
    <div className="branches">
      <div className="branch">
        {[0, 1].map((turn) => (
          <Fragment key={turn}>
            <div className="msg me">
              <div className="message user" {...(turn === 0 ? copies(".message.user", "top right") : {})}>
                <div className="who">
                  <Text width="22px" />
                </div>
                <Text width={turn === 0 ? "180px" : "120px"} />
              </div>
            </div>
            <div className="msg">
              <span className="mk s skeleton-visor" {...(turn === 0 ? copies(".msg .mk") : {})} />
              <div className="message answer" {...(turn === 0 ? copies(".message.answer", "left top") : {})}>
                <div className="step-fold">
                  <button className="steps-line skeleton-ghost" disabled>
                    <Icon name="check" />
                    <span className="pill step-pill steps-count">3 steps</span>
                    <span className="steps-last">
                      <span className="pill step-pill">Command</span>
                    </span>
                  </button>
                </div>
                {/* The first answer is short, as most answers are, so its visor sits where the real one does. */}
                <div className="answer-body">
                  {turn === 1 && <Text width="88%" />}
                  <Text width={turn === 0 ? "56%" : "68%"} />
                </div>
                <div className="answer-actions">
                  {answerActions.map((action) => (
                    <button key={action} className="ghost" disabled>
                      <Ghost className="icon" />
                      <Ghost>{action}</Ghost>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </Fragment>
        ))}
        <ComposerSkeleton />
      </div>
    </div>
  );
}

/** A column of cards, such as the settings: a title, a description and a body. */
export function CardsSkeleton({
  label,
  cards = 3,
}: {
  readonly label?: string;
  readonly cards?: number;
}): ReactElement {
  return (
    <Skeleton label={label} className="cards-skeleton">
      {indexesOf(cards).map((index) => (
        <span key={index} className="skeleton-card">
          <Line width={index % 2 === 0 ? "36%" : "28%"} className="title" />
          <Line width={widthAt(index + 4)} />
          <span className="skeleton-block" />
        </span>
      ))}
    </Skeleton>
  );
}

/** The Settings page: the list of sections, the header with the search, and the cards. */
export function SettingsSkeleton({ label }: { readonly label?: string }): ReactElement {
  return (
    <Skeleton label={label} className="main settings-main">
      <div className="settings-shell">
        <div className="settings-nav" {...copies(".settings-nav")}>
          {["Overview", ...settingsSections.map((section) => section.title)].map((title, index) => (
            <button
              key={title}
              className="nav-item"
              disabled
              {...(index === 0 ? copies(".settings-nav .nav-item", "left top right") : {})}
            >
              <Ghost className="icon" />
              <Ghost>{title}</Ghost>
            </button>
          ))}
        </div>
        <div className="settings-content">
          <header className="settings-header" {...copies(".settings-header", "left top right")}>
            <h1>
              <Text width="120px" />
            </h1>
            <label className="search-field skeleton-ghost" {...copies(".settings-header .search-field")}>
              <Icon name="search" />
              <input disabled placeholder="Search settings" />
            </label>
            <button className="restart-button skeleton-ghost" disabled {...copies(".restart-button")}>
              <Icon name="restart" />
              Restart Eva
            </button>
          </header>
          <div className="settings-page">
            <CardsSkeleton />
          </div>
        </div>
      </div>
    </Skeleton>
  );
}

/** The chat list, beside a chat: its title, the New button and the search. */
function ChatListSkeleton(): ReactElement {
  return (
    <div className="sidebar has-list">
      <div className="sidebar-list">
        <div className="chat-list-header" {...copies(".chat-list-header", "left top right")}>
          <h2>Chats</h2>
          <button className="primary wide-only skeleton-ghost" disabled {...copies(".chat-list-header .primary")}>
            <Icon name="plus" /> New
          </button>
        </div>
        <label className="chat-search skeleton-ghost" {...copies(".chat-search")}>
          <Icon name="search" />
          <input disabled placeholder="Search chats" />
        </label>
        <ListSkeleton shape="chats" rows={5} />
      </div>
    </div>
  );
}

/** The project list: its title, the Statistics and New project buttons, the search and the status filters. */
function ProjectListSkeleton(): ReactElement {
  return (
    <div className="sidebar">
      <div className="list-title-row" {...copies(".list-title-row", "left top right")}>
        <h2 className="list-title">Projects</h2>
        <div className="list-title-actions">
          <button className="icon-button skeleton-ghost" disabled {...copies(".list-title-actions .icon-button")}>
            <Icon name="chart" />
          </button>
          <button className="primary skeleton-ghost" disabled {...copies(".list-title-actions .primary")}>
            <Icon name="plus" />
          </button>
        </div>
      </div>
      <input
        className="project-search skeleton-ghost"
        disabled
        placeholder="Search projects"
        {...copies(".project-search")}
      />
      {[statusRow, inUseRow].map((row, rowIndex) => (
        <div key={row.name} className="filter-chips">
          <span className="filter-name" aria-hidden="true">
            {row.name}
          </span>
          {row.chips.map((chip, index) => (
            <button
              key={chip.value}
              className="filter-chip skeleton-ghost"
              disabled
              {...(rowIndex === 0 && index === 0 ? copies(".filter-chip") : {})}
            >
              {chip.text}
            </button>
          ))}
        </div>
      ))}
      <ListSkeleton shape="projects" rows={3} />
    </div>
  );
}

const lifeCardWidths = ["62%", "48%", "70%", "54%"];

/**
 * The list of a Life page (#911): the search, the filter and a grid of cards. The grid copies
 * the real one, so the cards keep their place.
 */
export function LifeListSkeleton({ kind, label }: { readonly kind: LifeKind; readonly label?: string }): ReactElement {
  const page = lifePages[kind];
  const marked = kind === "people" || kind === "pets";
  return (
    <Skeleton label={label} className="life-skeleton">
      <div className="life-tools" {...copies(".life-tools", "left top right")}>
        <input className="project-search life-search skeleton-ghost" disabled placeholder={page.searchLabel} />
        {page.filters.length > 0 && (
          <div className="segmented skeleton-ghost">
            {page.filters.map((filter) => (
              <button key={filter.id} disabled>
                {filter.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="life-group">
        <ul className={kind === "periods" ? "life-grid rows" : "life-grid"} {...copies(".life-grid", "left top right")}>
          {lifeCardWidths.map((width, index) => (
            <li key={width}>
              <span className="card life-card" {...(index === 0 ? copies(".life-card", "left top right") : {})}>
                <span className="life-card-head">
                  {marked && <span className="project-mark life-mark skeleton-block" />}
                  <span className="life-card-name">
                    <b className="life-card-title">
                      <Text width={width} />
                    </b>
                  </span>
                </span>
                <Text width={lifeCardWidths[(index + 2) % lifeCardWidths.length] ?? "50%"} />
                <Text width="36%" />
              </span>
            </li>
          ))}
        </ul>
      </div>
    </Skeleton>
  );
}

/** A Life page before its list or its entity comes: the header, then the list or the facts of the entity. */
/**
 * The header of an entity page, as `LifeView.tsx` draws it: a person and a pet have a mark, an item
 * has its status pill, and an item, a pet and a period have a sub line. So the title does not move.
 */
function LifeEntityHeaderSkeleton({ kind }: { readonly kind: LifeKind }): ReactElement {
  const { title } = lifePages[kind];
  return (
    <div className="main-header life-entity-header" {...copies(".life-entity-header", "left top right")}>
      <button className="back-named skeleton-ghost" disabled>
        <Icon name="back" />
        {title}
      </button>
      {(kind === "people" || kind === "pets") && <span className="project-mark life-mark skeleton-block" />}
      <div className="header-text">
        <div className="header-title">
          <h1 {...copies(".life-entity-header h1", "left")}>
            <Text width="160px" />
          </h1>
          {kind === "inventory" && <Ghost className="pill life-pill">In use</Ghost>}
        </div>
        {(kind === "inventory" || kind === "pets" || kind === "periods") && (
          <div className="sub">
            <Text width="80px" />
          </div>
        )}
      </div>
    </div>
  );
}

function LifePageSkeleton({ kind, entity }: { readonly kind: LifeKind; readonly entity: boolean }): ReactElement {
  const { title } = lifePages[kind];
  return (
    <div className="main life-view">
      {entity ? (
        <LifeEntityHeaderSkeleton kind={kind} />
      ) : (
        <div className="main-header" {...copies(".life-view .main-header", "left top right")}>
          <div className="header-text">
            <h1>{title}</h1>
            <div className="sub">
              <Text width="120px" />
            </div>
          </div>
        </div>
      )}
      {entity ? (
        <div className="life-page life-entity">
          <section className="card project-facts life-facts">
            <FactsSkeleton rows={4} />
          </section>
        </div>
      ) : (
        <div className="life-page">
          <LifeListSkeleton kind={kind} />
        </div>
      )}
    </div>
  );
}

/** The header of a chat: the name of the chat, and the button that opens the list on a phone. */
function ChatHeaderSkeleton(): ReactElement {
  return (
    <div className="main-header chat-header" {...copies(".main-header")}>
      <button className="menu-button icon-button" disabled {...copies(".menu-button")}>
        <Ghost className="icon" />
      </button>
      <div className="header-text">
        <h1>
          <Text width="180px" />
        </h1>
        <div className="sub">
          <Text width="140px" />
        </div>
      </div>
    </div>
  );
}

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

/** The details at the right of a chat, when the person keeps them shown. */
function ChatPanelSkeleton(): ReactElement {
  return (
    <div className="chat-panel-frame open" {...copies(".chat-panel-frame")}>
      <div className="chat-panel">
        <h2>
          <Text width="72px" />
        </h2>
        {indexesOf(6).map((index) => (
          <Line key={index} width={widthAt(index)} />
        ))}
      </div>
    </div>
  );
}

/** The Files page: the folder path, the search and the first folder. */
function FilesSkeleton(): ReactElement {
  return (
    <div className="main">
      <div className="files-page">
        <div className="files-header" {...copies(".files-header", "left top right")}>
          <div className="files-crumbs">
            <h1>
              <Ghost>Vault</Ghost>
            </h1>
          </div>
          <div className="more-picker">
            <button className="icon-button" disabled {...copies(".files-header > .more-picker > button")}>
              <Ghost className="icon" />
            </button>
          </div>
        </div>
        <div className="files-search">
          <div className="search-field skeleton-ghost" {...copies(".files-search .search-field")}>
            <label className="files-search-text">
              <Icon name="search" />
              <input disabled placeholder="Search the vault" />
            </label>
            <span className="files-search-inside">
              <span>Inside files</span>
              <button className="toggle" role="switch" aria-checked={false} disabled />
            </span>
          </div>
        </div>
        <div className="files-columns">
          <div className="files-pane">
            <ListSkeleton shape="files" rows={5} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** The page of Eva's work, laid out as a Life page: its title, then the card of her Things. */
function EvaWorkSkeleton(): ReactElement {
  return (
    <div className="main life-view">
      <div className="main-header" {...copies(".life-view .main-header", "left top right")}>
        <div className="header-text">
          <h1>{evaWorkTitle}</h1>
          <div className="sub">
            <Text width="240px" />
          </div>
        </div>
      </div>
      <div className="life-page life-entity">
        {/* Eva can have no work, so the skeleton promises no row. */}
        <ListSkeleton rows={3} />
      </div>
    </div>
  );
}

/** The Things page (#1440): its title, its tools, and the rows of the list. */
function ThingsSkeleton(): ReactElement {
  return (
    <div className="main life-view">
      <div className="main-header" {...copies(".life-view .main-header", "left top right")}>
        <div className="header-text">
          <h1>Things</h1>
          <div className="sub">
            <Text width="200px" />
          </div>
        </div>
      </div>
      <div className="life-page things-page">
        <ListSkeleton rows={5} />
      </div>
    </div>
  );
}

/** The message box of a chat, and of the home page. */
function ComposerSkeleton(): ReactElement {
  return (
    <div className="composer">
      <div className="composer-box" {...copies(".composer-box")}>
        <span className="skeleton-composer-text">
          <Text width="96px" />
        </span>
        <div className="composer-row">
          <Ghost className="icon composer-icon" />
          <Ghost className="composer-chip" />
          <span className="grow" />
          <button className="send skeleton-ghost" disabled {...copies(".composer .send")} />
        </div>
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
