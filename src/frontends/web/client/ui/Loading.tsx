/**
 * The standard waits of the web page. A wait inside a card shows a `ProgressBar`. A button that
 * waits also shows a `ButtonSpinner`. A wait for content that fills a large area shows a
 * skeleton with the shape of that content.
 */
import type { ReactElement } from "react";
import { Skeleton, copies, Line, Text, Ghost, widthAt, indexesOf } from "./skeleton-parts.tsx";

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

/** The names of a facts list are short words, such as "Eva" or "git". */
const nameWidths = ["40px", "64px", "52px", "72px", "48px"];

/** The names of files and folders in a folder card. */
const fileNameWidths = ["56px", "72px", "48px", "88px", "64px"];

/** The values of a facts list are short too: a version, "Not installed", or a version with a button. */
const valueWidths = ["44px", "52px", "140px", "76px", "48px", "120px"];

/** A title or a name is short, and its width in px, because it sits in a row that takes the width of its content. */
function nameWidthAt(index: number): string {
  return nameWidths[index % nameWidths.length] ?? "64px";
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
