import { noCalendar, type CalendarSource } from "../google/google-calendar.ts";
import { noTasks, type TasksSource } from "../google/google-tasks.ts";
import type { Project } from "../projects/project-catalog.ts";
import type { LastLocation } from "../vault/about-me.ts";
import { configOf } from "./widget-approvals.ts";
import type { WidgetCopies } from "./widget-copies.ts";
import { answerDataPath, contractLocation, jsonAnswer, type WidgetAnswer } from "./widget-data.ts";
import { evaDataAnswer } from "./widget-eva-data.ts";
import { installedSchema } from "./widget-formats.ts";
import type { LiveWidget } from "./widget-frames.ts";
import { calendarAnswer, calendarWriteAnswer } from "./widget-google-calendar.ts";
import { tasksAnswer } from "./widget-google-tasks.ts";
import { themeCss } from "./widget-policy.ts";
import { answerStatePath, statePath } from "./widget-state.ts";
import { taskAppAnswer } from "./widget-task-app.ts";

export interface WidgetRequest {
  /** The decoded part after the token. */
  readonly path: string;
  readonly method: string;
  readonly body: Uint8Array | null;
  readonly query: URLSearchParams;
}

export interface WidgetRequestOptions {
  readonly vaultPath: string;
  readonly copies: Pick<WidgetCopies, "serveFile">;
  readonly projects: () => readonly Project[];
  readonly location: () => LastLocation | null;
  readonly calendar?: CalendarSource;
  readonly tasks?: TasksSource;
  readonly exclusive: <Result>(work: () => Result) => Promise<Result>;
  readonly redact: (text: string) => string;
  /** Hears of each path that a widget wrote. */
  readonly wrote: (path: string) => void;
  /** True while the copy of a widget switches to another commit. */
  readonly isInstalling: (id: string) => boolean;
}

/** Answers one request of an installed widget. A contract path never falls through to the copy's mock files. */
export async function answerWidgetRequest(
  live: LiveWidget,
  { path, method, body, query }: WidgetRequest,
  options: WidgetRequestOptions,
): Promise<WidgetAnswer> {
  const { session, record, entry, address } = live;
  const [first] = path.split("/");
  // Without case: on a file system that ignores case, `Data/` or `Config.json` would read the mock files of the copy.
  const contract = (first ?? "").toLowerCase();
  if (first === "data")
    return answerDataPath({
      vaultPath: options.vaultPath,
      paths: record.paths,
      path,
      method,
      body,
      schemaOf: (schema) => installedSchema(options.copies, address, schema),
      exclusive: options.exclusive,
      redact: options.redact,
      wrote: (written) => options.wrote(written),
    });
  if (path === statePath)
    return answerStatePath({
      vaultPath: options.vaultPath,
      id: session.id,
      method,
      body,
      exclusive: options.exclusive,
      redact: options.redact,
    });
  // The approved record decides: only `write` access writes (#974).
  const calendarWrite = await calendarWriteAnswer({
    path,
    method,
    query,
    body,
    access: record.googleCalendar,
    source: options.calendar ?? noCalendar,
    projects: options.projects,
  });
  if (calendarWrite !== null) return calendarWrite;
  if (method !== "GET" && method !== "HEAD") return { status: 405 };
  if (path === "config.json") return jsonAnswer(configOf(record, entry));
  if (path === "eva/location.json") return jsonAnswer(record.location ? contractLocation(options.location()) : null);
  const calendar = await calendarAnswer(
    path,
    query,
    record.googleCalendar,
    options.calendar ?? noCalendar,
    options.projects,
  );
  if (calendar !== null) return calendar;
  const tasks = await tasksAnswer(path, query, record.googleTasks, options.tasks ?? noTasks);
  if (tasks !== null) return tasks;
  const taskApp = taskAppAnswer(path, record.taskApp);
  if (taskApp !== null) return taskApp;
  const evaData = evaDataAnswer(path, record, { vaultPath: options.vaultPath });
  if (evaData !== null) return evaData;
  if (path === "eva/theme.css")
    return { status: 200, contentType: "text/css; charset=utf-8", body: themeCss(session.theme) };
  if (contract === "eva" || contract === "data" || path.toLowerCase() === "config.json" || path === "")
    return { status: 404 };
  // While git switches the copy, a file could come from either commit.
  if (options.isInstalling(session.id)) return { status: 503 };
  return options.copies.serveFile(address, path);
}
