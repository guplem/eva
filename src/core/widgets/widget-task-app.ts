/**
 * The contract path of the task app that contract 6 added (#1144). Things inside Eva replaced the
 * outside task app (#1420), and contract 7 drops the input. A widget of contract 6 with the input
 * still gets the path, with the answer `null` of "no task app", so it keeps working.
 */
import { jsonAnswer, type WidgetAnswer } from "./widget-data.ts";

const taskAppPath = "eva/task-app.json";

/** The answer to the task app path, or null when the path is another one. */
export function taskAppAnswer(path: string, granted: boolean): WidgetAnswer | null {
  if (path !== taskAppPath) return null;
  if (!granted) return { status: 404 };
  return jsonAnswer(null);
}
