/** The security items of a setup report: the security settings of GitHub, and how to turn on each one. */
import {
  adminCommand,
  green,
  grey,
  pullRequestStep,
  unknownReason,
  type DirectFix,
  type RepositoryFacts,
  type SetupItem,
} from "./setup-report.ts";

export function securityItems(target: RepositoryFacts): SetupItem[] {
  const slug = target.slug;
  const settingsPage = `https://github.com/${slug}/settings/security_analysis`;
  // The bracket form of -f works in every shell, unlike a piped JSON body.
  const securityPatch = (field: string): string =>
    `gh api -X PATCH repos/${slug} -f "security_and_analysis[${field}][status]=enabled"`;
  const securityCall = (field: string): DirectFix =>
    call("PATCH", `repos/${slug}`, { security_and_analysis: { [field]: { status: "enabled" } } });
  const codeScanning =
    target.codeScanningDefaultSetup === true || (target.workflows ?? []).some((workflow) => workflow.usesCodeql)
      ? true
      : target.codeScanningDefaultSetup;
  return [
    featureItem(
      target,
      "Private vulnerability reporting",
      target.isPrivate ? null : target.privateVulnerabilityReporting,
      true,
      adminCommand(
        target,
        `gh api -X PUT repos/${slug}/private-vulnerability-reporting`,
        "let people report a vulnerability in private",
      ),
      call("PUT", `repos/${slug}/private-vulnerability-reporting`),
    ),
    {
      ...featureItem(
        target,
        "Security policy",
        target.securityPolicy,
        false,
        `In ${slug}, add a \`SECURITY.md\` that tells people to report a vulnerability in private, not in a public issue: ${
          target.isPrivate
            ? "they contact the maintainers in private"
            : `at https://github.com/${slug}/security/advisories/new`
        }.${pullRequestStep}`,
      ),
      ...(target.securityPolicy === null
        ? {}
        : { detail: target.securityPolicy ? "Has a SECURITY.md." : "No SECURITY.md." }),
    },
    featureItem(
      target,
      "Dependabot alerts",
      target.dependabotAlerts,
      false,
      adminCommand(target, `gh api -X PUT repos/${slug}/vulnerability-alerts`, "turn on Dependabot alerts"),
      call("PUT", `repos/${slug}/vulnerability-alerts`),
    ),
    featureItem(
      target,
      "Dependabot security updates",
      target.dependabotSecurityUpdates,
      false,
      adminCommand(
        target,
        `gh api -X PUT repos/${slug}/automated-security-fixes`,
        "let Dependabot open pull requests that fix vulnerable dependencies",
      ),
      call("PUT", `repos/${slug}/automated-security-fixes`),
    ),
    {
      label: "Malware alerts",
      light: "grey",
      detail: "GitHub has no API for this. Check it on the settings page.",
      fixRequest: `Open ${settingsPage} and turn on Dependabot malware alerts.`,
    },
    featureItem(
      target,
      "Secret scanning",
      target.secretScanning,
      true,
      adminCommand(target, securityPatch("secret_scanning"), "turn on secret scanning"),
      securityCall("secret_scanning"),
    ),
    featureItem(
      target,
      "Push protection",
      target.pushProtection,
      true,
      adminCommand(target, securityPatch("secret_scanning_push_protection"), "block pushes that contain a secret"),
      securityCall("secret_scanning_push_protection"),
    ),
    codeScanning !== true && target.hasCode === false && !target.isPrivate
      ? grey("Code scanning", "No code to scan yet. Turn it on once the repository has code.")
      : featureItem(
          target,
          "Code scanning",
          codeScanning,
          true,
          adminCommand(
            target,
            `gh api -X PATCH repos/${slug}/code-scanning/default-setup -f state=configured`,
            "turn on CodeQL code scanning",
          ),
          call("PATCH", `repos/${slug}/code-scanning/default-setup`, { state: "configured" }),
        ),
    featureItem(
      target,
      "Read-only workflow token",
      target.readOnlyWorkflowToken,
      false,
      adminCommand(
        target,
        `gh api -X PUT repos/${slug}/actions/permissions/workflow -f default_workflow_permissions=read`,
        "give workflows a read-only token by default",
      ),
      call("PUT", `repos/${slug}/actions/permissions/workflow`, { default_workflow_permissions: "read" }),
    ),
  ];
}

/** One call of the GitHub API, as a direct fix. */
function call(method: "PUT" | "PATCH", path: string, body: Readonly<Record<string, unknown>> | null = null): DirectFix {
  return { kind: "api", method, path, body };
}

function featureItem(
  target: RepositoryFacts,
  label: string,
  isOn: boolean | null,
  publicOnly: boolean,
  fixRequest: string,
  directFix?: DirectFix,
): SetupItem {
  if (isOn === true) return green(label, "On.");
  if (isOn === null || (publicOnly && target.isPrivate)) return grey(label, unknownReason(target, publicOnly));
  return { label, light: "red", detail: "Off.", fixRequest, ...(directFix === undefined ? {} : { directFix }) };
}
