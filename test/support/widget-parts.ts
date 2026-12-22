/** The parts that the tests of the widget files share: an approved widget "example-owner/habits" in a small vault. */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WidgetApprovals, type WidgetApproval } from "../../src/core/widgets/widget-approvals.ts";
import { WidgetCatalog } from "../../src/core/widgets/widget-catalog.ts";
import { writeWidgetList } from "../../src/core/widgets/widget-list.ts";

export const habitsId = "example-owner/habits";
export const habitsUrl = "https://github.com/example-owner/habits";

export const habitsApproval: WidgetApproval = {
  repository: habitsUrl,
  commit: "a".repeat(40),
  name: "Habits",
  size: "medium",
  entry: "index.html",
  paths: [],
  location: false,
  googleCalendar: null,
  googleTasks: null,
  taskApp: false,
  cases: false,
  asks: [],
  hosts: ["https://api.example.com"],
  prompt: null,
  approvedAt: "2026-01-01T09:00:00Z",
};

export interface WidgetParts {
  readonly vaultPath: string;
  readonly approvals: WidgetApprovals;
  readonly catalog: WidgetCatalog;
  readonly redact: (text: string) => string;
  dispose(): void;
}

export function widgetParts(): WidgetParts {
  const folder = mkdtempSync(join(tmpdir(), "eva-widget-parts-"));
  const vaultPath = join(folder, "vault");
  mkdirSync(join(vaultPath, ".eva"), { recursive: true });
  writeWidgetList(vaultPath, [{ id: habitsId, repository: habitsUrl, enabled: true, inputs: {} }]);
  const approvals = new WidgetApprovals(join(folder, "state", "widget-approvals.json"));
  approvals.save(habitsId, habitsApproval);
  return {
    vaultPath,
    approvals,
    catalog: new WidgetCatalog({ vaultPath, projects: () => [], baseWidgets: [] }),
    redact: (text) => text.replaceAll("hidden", "***"),
    dispose: () => {
      rmSync(folder, { recursive: true, force: true });
    },
  };
}
