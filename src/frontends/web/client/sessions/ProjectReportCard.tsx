import { useMemo, useState, type ReactElement } from "react";
import { Icon } from "../ui/icons.tsx";
import { stateFaces } from "../visor/visor-faces.ts";
import { toWebHtml } from "../text/web-format.ts";
import {
  reportHasMore,
  reportHeadline,
  reportPlace,
  reportPreview,
  reportResultText,
  type ProjectReport,
} from "../../../../shared/project-report.ts";
import { EvaMessage } from "./EvaMessage.tsx";

/**
 * The result of project work, sent back to the Assistant chat that gave the work. It speaks for the
 * Project side, so its visor has the Project eyes. A phone hides the visor, so the chip shows the mode too.
 */
export function ProjectReportCard({
  report,
  turnKey,
}: {
  readonly report: ProjectReport;
  readonly turnKey: string | undefined;
}): ReactElement {
  const [showWhole, setShowWhole] = useState(false);
  const html = useMemo(
    () => toWebHtml(showWhole ? reportResultText(report) : reportPreview(report)),
    [showWhole, report],
  );
  return (
    <EvaMessage face={report.failed ? stateFaces.failed : stateFaces.greeting} mode="project" turnKey={turnKey}>
      <div className="project-report-head">
        <span className="mode-chip soft">
          <Icon name="briefcase" /> <span className="mode-chip-label">Project mode</span>
        </span>
        <strong>{reportHeadline(report)}</strong>
      </div>
      <p className="field-hint">{reportPlace(report)}</p>
      {showWhole && <p className="field-hint">Request: {report.request}</p>}
      {showWhole && report.resultCut && (
        <p className="field-hint">This is the end of a longer answer. The Project chat has all of it.</p>
      )}
      {/* toWebHtml escapes all text and adds only its own tags, so the HTML is safe. */}
      <div className="answer-body project-report-result" dangerouslySetInnerHTML={{ __html: html }} />
      {reportHasMore(report) && (
        <button className="whole-answer ghost" onClick={() => setShowWhole((shown) => !shown)}>
          {showWhole ? "Show the summary only" : "Show the whole result"}
        </button>
      )}
      <div className="project-report-actions">
        <a className="button-link plain" href={`#/chat/${encodeURIComponent(report.projectSessionId)}`}>
          <Icon name="briefcase" />
          Open the Project chat
        </a>
      </div>
    </EvaMessage>
  );
}
