import { describe, expect, test } from "bun:test";
import {
  personWords,
  reportHasMore,
  reportHeadline,
  reportPlace,
  reportPreview,
  reportResultText,
  fromSchedule,
  turnLine,
  type ProjectReport,
} from "../../../src/shared/project-report.ts";
import { scheduledRunNote } from "../../../src/shared/scheduled-prompt.ts";

const report: ProjectReport = {
  projectId: "2025-03-02-1015-example-app",
  projectTitle: "Example app",
  projectSessionId: "p1",
  request: "Fix the login bug.",
  clone: "clone-0",
  repositories: [{ name: "example-app", branch: "main", pullRequest: 12 }],
  failed: false,
  result: "Fixed the login bug.\n\nThe tests pass.",
  resultCut: false,
};

describe("reportHeadline", () => {
  test("says that the work in the project finished, or failed", () => {
    expect(reportHeadline(report)).toBe("Eva finished the work in Example app");
    expect(reportHeadline({ ...report, failed: true })).toBe("The work in Example app failed");
  });
});

describe("reportPlace", () => {
  test("names the clone, then each repository with its branch and pull request", () => {
    expect(reportPlace(report)).toBe("clone-0 · example-app on main, PR #12");
    expect(
      reportPlace({
        ...report,
        repositories: [
          { name: "api", branch: null, pullRequest: null },
          { name: "web", branch: "fix-login", pullRequest: null },
        ],
      }),
    ).toBe("clone-0 · api · web on fix-login");
  });

  test("work in a project folder has no clone and no repository, so it names the project folder (#768)", () => {
    expect(reportPlace({ ...report, clone: null, repositories: [] })).toBe("project folder");
  });
});

describe("reportPreview", () => {
  test("shows the first paragraph of the result", () => {
    expect(reportPreview(report)).toBe("Fixed the login bug.");
  });

  test("cuts a long paragraph, and marks the start of a result that holds only its end", () => {
    const long = "word ".repeat(100).trim();
    const preview = reportPreview({ ...report, result: long });
    expect(preview.length).toBeLessThanOrEqual(241);
    expect(preview.endsWith("…")).toBe(true);
    expect(reportPreview({ ...report, result: "the end of it.", resultCut: true })).toBe("…the end of it.");
  });
});

describe("reportPreview and reportHasMore", () => {
  test("skip a heading-only paragraph, such as a summary title", () => {
    expect(reportPreview({ ...report, result: "## Summary\n\nFixed the bug." })).toBe("Fixed the bug.");
  });

  test("say whether the whole result holds more than the preview", () => {
    expect(reportHasMore({ ...report, result: "Fixed it." })).toBe(false);
    expect(reportHasMore({ ...report, result: "## Done\n\nFixed it." })).toBe(true);
    expect(reportHasMore(report)).toBe(true);
    expect(reportHasMore({ ...report, result: "Fixed it.", resultCut: true })).toBe(true);
    expect(reportHasMore({ ...report, result: "word ".repeat(100) })).toBe(true);
  });
});

describe("personWords and turnLine", () => {
  const evaTurn = { userText: "[Project work finished: x]", fromEva: true, projectReports: [report], personText: null };

  test("a result that Eva sent alone has no words of the person: its card stands for it", () => {
    expect(personWords(evaTurn)).toBeNull();
    expect(turnLine(evaTurn)).toBe("Eva finished the work in Example app");
  });

  test("a turn that gathered a result and the person's message keeps only the person's words", () => {
    const mixed = { ...evaTurn, fromEva: false, personText: "and the tests?" };
    expect(personWords(mixed)).toBe("and the tests?");
    expect(turnLine(mixed)).toBe("and the tests?");
  });

  test("any other turn shows its message", () => {
    const plain = { userText: "hi", fromEva: false, projectReports: [], personText: null };
    expect(personWords(plain)).toBe("hi");
    expect(personWords({ ...plain, fromEva: true })).toBe("hi");
  });

  test("a line shows the name of each sent file, not its note (#1302)", () => {
    const note = "[The person sent a file, saved as .eva/scratch/received/photo-1.jpg]";
    const sent = { userText: `Look\n\n${note}`, fromEva: false, projectReports: [], personText: null };
    expect(turnLine(sent)).toBe("Look");
    expect(turnLine({ ...sent, userText: note })).toBe("photo-1.jpg");
  });
});

describe("reportPreview with a heading", () => {
  test("keeps the text under a heading in the same paragraph", () => {
    expect(reportPreview({ ...report, result: "## Summary\nThe login works now.\n\nDetails here." })).toBe(
      "The login works now.",
    );
  });
});

describe("reportResultText", () => {
  test("drops the file marker lines of the Project chat's answer, as the chat does", () => {
    const withMarker = { ...report, result: "Fixed it.\n[[attach: Notes/plan.md]]" };
    expect(reportResultText(withMarker)).toBe("Fixed it.");
    expect(reportPreview(withMarker)).toBe("Fixed it.");
    expect(reportHasMore(withMarker)).toBe(false);
  });
});

describe("a scheduled prompt", () => {
  const late =
    "[This scheduled run comes late: it was due at 2026-12-06 09:00. Say so in one short sentence at the start of your answer.]";
  const text = `${late}\n\nCheck the mail.\n\n${scheduledRunNote}`;

  test("its words and its line drop Eva's notes", () => {
    expect(personWords({ userText: text })).toBe("Check the mail.");
    expect(turnLine({ userText: text })).toBe("Check the mail.");
  });

  test("a schedule sent it, not the person", () => {
    expect(fromSchedule({ userText: text })).toBe(true);
    expect(fromSchedule({ userText: "Check the mail." })).toBe(false);
  });
});
