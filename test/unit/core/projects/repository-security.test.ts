import { expect, test } from "bun:test";
import { securityItems } from "../../../../src/core/projects/repository-security.ts";
import type { RepositoryFacts, SetupItem } from "../../../../src/core/projects/setup-report.ts";

const facts: RepositoryFacts = {
  slug: "example-owner/example-app",
  defaultBranch: "main",
  isPrivate: false,
  isArchived: false,
  isAdmin: true,
  allowAutoMerge: null,
  allowUpdateBranch: null,
  deleteBranchOnMerge: null,
  files: null,
  workflows: [],
  scripts: null,
  hooks: null,
  labels: null,
  allowRules: null,
  requiredChecks: null,
  privateVulnerabilityReporting: false,
  dependabotAlerts: true,
  securityPolicy: false,
  dependabotSecurityUpdates: null,
  secretScanning: false,
  pushProtection: true,
  codeScanningDefaultSetup: false,
  readOnlyWorkflowToken: true,
  hasCode: true,
  pages: null,
  widgetFiles: null,
};

function item(label: string, change: Partial<RepositoryFacts> = {}): SetupItem | undefined {
  return securityItems({ ...facts, ...change }).find((entry) => entry.label === label);
}

test("a setting that is on is green, and one that is off has the call that turns it on", () => {
  expect(item("Dependabot alerts")).toMatchObject({ light: "green", fixRequest: null });
  expect(item("Secret scanning")).toMatchObject({
    light: "red",
    directFix: {
      method: "PATCH",
      path: "repos/example-owner/example-app",
      body: { security_and_analysis: { secret_scanning: { status: "enabled" } } },
    },
  });
  expect(item("Security policy")).toMatchObject({ light: "red", detail: "No SECURITY.md." });
});

test("an unknown setting is grey with its reason: the rights, the plan, or GitHub", () => {
  const label = "Dependabot security updates";
  expect(item(label)?.detail).toBe("Eva could not read this from GitHub.");
  expect(item(label, { isAdmin: false })?.detail).toContain("needs admin rights");
  expect(item("Secret scanning", { isPrivate: true })).toMatchObject({
    light: "grey",
    detail: "GitHub does not offer this free on a private repository.",
  });
});

test("a CodeQL workflow counts as code scanning, and a repository with no code needs none yet", () => {
  const codeql = {
    path: ".github/workflows/scan.yml",
    runsOnPullRequest: true,
    usesCodeql: true,
    commands: [],
    jobs: [],
  };
  expect(item("Code scanning")?.light).toBe("red");
  expect(item("Code scanning", { workflows: [codeql] })?.light).toBe("green");
  expect(item("Code scanning", { hasCode: false })?.light).toBe("grey");
});
