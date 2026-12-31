/**
 * Starts Eva for the Playwright tests: a neutral demo vault in a temporary folder, a local bare
 * remote, a scripted engine, and the local API on the ports of `e2e-ports.ts`. No real login is used.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Eva } from "../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../src/core/settings/home.ts";
import { assistantBasePrompt } from "../../src/core/modes/assistant-base-prompt.ts";
import { templateParts } from "../../src/core/vault/vault-template.ts";
import { createVaultKey, encryptFile } from "../../src/core/vault/vault-crypto.ts";
import { widgetTemplate } from "../../src/core/widgets/widget-template.ts";
import { startLocalApi } from "../../src/frontends/api/local-api.ts";
import { systemProcessRunner, type ProcessRunner } from "../../src/shared/process-runner.ts";
import { evaRepository } from "../../src/shared/version.ts";
import type { PermissionContext } from "../../src/shared/permissions.ts";
import { describeClaudePermissions } from "../../src/engines/claude-code/claude-code-permissions.ts";
import { describeClaudeContext } from "../../src/engines/claude-code/claude-code-context.ts";
import type { EngineContextInput } from "../../src/shared/chat-context.ts";
import { FakeEngine } from "../support/fake-engine.ts";
import { fakeGithub, fakeGithubWrite } from "../support/fake-github.ts";
import { fakeGh } from "../support/fake-gh.ts";
import { fakeGoogle } from "../support/fake-google.ts";
import { googleScopes } from "../../src/core/google/google-scopes.ts";
import { FakeTailscale, runningStatus } from "../support/fake-tailscale.ts";
import { createGitSandbox, gitEnvironment } from "../support/git-sandbox.ts";
import visorGallery from "./visor-gallery.html";
import { e2ePorts } from "./e2e-ports.ts";
import { demoWidgets } from "./demo-widgets.ts";
import { demoChartPage, networkProbePage } from "./demo-pages.ts";

const { demo: demoPort, gallery: galleryPort } = e2ePorts();
export const demoToken = "e2e-demo-token";

const sandbox = createGitSandbox();
const vault = sandbox.clone("vault");
const appRemote = createGitSandbox();
// A clone holds every repository of the project (issue 521). The demo never reaches the real GitHub,
// so a clone of the GitHub repository of the Example app copies a local remote instead.
const githubAppUrl = "https://github.com/example-owner/example-app";
const githubAppRemote = createGitSandbox();
sandbox.write(vault, ".eva/assistant.md", "# You are Eva\n");
// A demo vault has every place that Eva needs, so no page shows the missing places warning (#1183).
// The note has no name, so the greeting stays as the captures show it. EVA_DEMO_MISSING_PLACES=1 leaves it out, to capture the warning.
if (process.env["EVA_DEMO_MISSING_PLACES"] !== "1") sandbox.write(vault, "Life/About me.md", "# About me\n");
sandbox.write(
  vault,
  "Projects/2025-03-02-1015-example-app/AGENTS.md",
  `---\ncreated: 2025-03-02T10:15\nstatus: active\nresult: https://example-owner.github.io/example-app\ndeadline: 2025-06-30\ndesign_url: https://www.figma.com/file/example-app\ntags: [web]\nrepos:\n  - ${appRemote.remote}\n  - ${githubAppUrl}\n---\n# Example app\n\nA web app for the client portal.\n`,
);
sandbox.write(
  vault,
  "Projects/2019-03-old-tool/AGENTS.md",
  "---\ncreated: 2019-03\nstatus: closed\nclosed: 2020-06-30\ntags: [legacy]\n---\n# Old tool\n",
);
// A project that the person uses, and no longer develops (#690, #859). It closed a week ago, so the
// timeline of the last 12 months draws it up to that day.
const recipesClosed = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
sandbox.write(
  vault,
  "Projects/2024-09-01-0900-family-recipes/AGENTS.md",
  `---\ncreated: 2024-09-01T09:00\nstatus: closed\nclosed: ${recipesClosed}\nin-use: true\ntags: [home]\n---\n# Family recipes\n\nThe recipes and the menus of each week.\n`,
);
// A project whose work stopped: the timeline draws it with stripes (#857).
sandbox.write(
  vault,
  "Projects/2025-11-01-0900-garden-plan/AGENTS.md",
  "---\ncreated: 2025-11-01T09:00\nstatus: paused\ntags: [home]\n---\n# Garden plan\n\nThe beds and the seeds of the garden.\n",
);
sandbox.write(
  vault,
  "Projects/2024-06-01-0900-broken-notes/AGENTS.md",
  "---\ncreated: 2024-06-01T09:00\nstatus: active\nrepos: nope\n---\n# Broken notes\n",
);
// The details test changes a project, so each browser run gets its own. Its old `idea` status and
// comment show that the migration of #859 rewrites them when Eva starts.
for (const run of ["desktop", "phone"]) {
  sandbox.write(
    vault,
    `Projects/2025-05-01-0800-${run}-draft/AGENTS.md`,
    `---\ncreated: 2025-05-01T08:00\nstatus: idea # idea, active, paused or closed\n---\n# Draft ${run}\n\nFirst thoughts.\n`,
  );
}
// The Files tests edit and rename notes, so each browser run gets its own.
for (const run of ["desktop", "phone"]) {
  sandbox.write(vault, `Notes/${run}-list.md`, "# Shopping\n\n- Milk\n");
  sandbox.write(vault, `Notes/${run}-draft.md`, "# Draft\n");
}
sandbox.write(vault, "Notes/settings.json", '{"theme":"dark","size":2}');
// An HTML file shows as a page (#1381). Its script says that it ran, and that the page reaches nothing.
// One test edits the file, so each browser run gets its own.
for (const run of ["desktop", "phone"]) {
  sandbox.write(
    vault,
    `Notes/Formats/${run}-report.html`,
    `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Year report</title></head>
<body>
<h1>Year report</h1>
<p id="script">The script did not run.</p>
<p id="network">The network was not tried.</p>
<script>
  document.getElementById("script").textContent = "The script ran.";
  fetch("/api/files").then(
    () => (document.getElementById("network").textContent = "The page reached Eva."),
    () => (document.getElementById("network").textContent = "The page reached nothing."),
  );
</script>
</body>
</html>
`,
  );
}
// A JSON or XML file shows as a tree (#1381).
sandbox.write(
  vault,
  "Notes/Formats/trips.xml",
  '<?xml version="1.0"?>\n<trips year="2027">\n  <trip id="1">\n    <name>North coast</name>\n    <days>4</days>\n  </trip>\n  <trip id="2"/>\n</trips>\n',
);
sandbox.write(vault, "Notes/Formats/steps.jsonl", '{"day":"Monday","steps":8200}\n{"day":"Tuesday","steps":6400}\n');
// A note with each kind of Markdown, and a code file, for the raw view and the editor (#1393).
sandbox.write(
  vault,
  "Notes/Formats/field-guide.md",
  `---
title: Field guide
tags: [garden, notes]
---
# Field guide

A short guide to the **raised beds** and the *herbs* of the garden.

## Watering

> Water early in the day, so the leaves dry before night.

- Check the soil with a finger: water when it is \`dry\` at 2 cm.
- Read the [weather notes](https://example.com/weather/forecast-for-the-garden) first.
- See also [[Seed list]] and ~~the old plan~~.

1. Fill the can.
2. Water the roots, not the leaves.

\`\`\`python
def liters(beds: int) -> float:
    # Each bed takes 4.5 liters.
    return beds * 4.5
\`\`\`

---

The end of the guide.
`,
);
sandbox.write(
  vault,
  "Notes/Formats/garden.py",
  `"""Plans the water of the garden."""

BEDS = 3


def liters(beds: int) -> float:
    # Each bed takes 4.5 liters.
    return beds * 4.5


if __name__ == "__main__":
    print(f"Water: {liters(BEDS)} liters")
`,
);
// A tag that never closes: no tree, so the code shows.
sandbox.write(vault, "Notes/Formats/broken.xml", "<trips><trip></trips>\n");
// More nodes than a tree opens at once, and more items than one node draws at once.
sandbox.write(
  vault,
  "Notes/Formats/readings.json",
  JSON.stringify({
    unit: "steps",
    days: Array.from({ length: 250 }, (_, index) => ({ day: index + 1, places: { home: index, work: index * 2 } })),
  }),
);
// A CSV file shows as a table (#1210): a quoted cell, a column of amounts and a long cell.
sandbox.write(
  vault,
  "Notes/expenses.csv",
  'date,shop,amount,category,note\n2025-07-01,"Corner bakery, north",-6.50,food,\n2025-07-03,Example salary,474.00,income,\n2025-07-06,Train,-33.50,transport,A return ticket for the weekend trip to the mountains with two friends\n2025-07-10,Market,-9,food,\n',
);
// More rows than the table draws at once.
sandbox.write(
  vault,
  "Notes/readings.csv",
  `day;reading\n${Array.from({ length: 250 }, (_, index) => `${index + 1};${(index * 7) % 100},5`).join("\n")}\n`,
);
// A quote that never closes: no table, so the plain text shows.
sandbox.write(vault, "Notes/broken.csv", 'name,note\nMilk,"no end\n');
// Two notes link to one, so the Files page shows its backlinks (#992).
sandbox.write(vault, "Methods/Small steps.md", "# Small steps\n\nSplit each goal into a step that fits one day.\n");
sandbox.write(vault, "Methods/Weekly review.md", "# Weekly review\n\nPick one of the [[Small steps]] for the week.\n");
sandbox.write(
  vault,
  "Journal/2027-garden.md",
  "# Garden\n\nI follow [small steps](../Methods/Small%20steps.md) in the garden.\n",
);
// A browser shows an image and plays a sound, so the Files page shows them too (issue 737).
mkdirSync(join(vault, "Media"), { recursive: true });
writeFileSync(join(vault, "Media/landscape.png"), readFileSync(join(import.meta.dir, "demo-landscape.png")));
writeFileSync(join(vault, "Media/dusk.png"), readFileSync(join(import.meta.dir, "demo-landscape.png")));
writeFileSync(join(vault, "Media/silence.wav"), silentWave());
writeFileSync(join(vault, "Media/data.bin"), new Uint8Array([0, 159, 146, 150, 255, 0, 1]));
// A PDF shows in the browser's viewer, and an SVG shows as an image (#1064).
sandbox.write(vault, "Media/report.pdf", demoPdf());
sandbox.write(
  vault,
  "Media/logo.svg",
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="teal"/></svg>\n',
);
// The vault has a key, so the demo shows no "no password" notice. The tests unlock it with this password.
const vaultKey = await createVaultKey("a long demo password", { logN: 10 });
sandbox.write(vault, ".eva/vault-key.json", `${JSON.stringify(vaultKey, null, 2)}\n`);
// A secret file of each browser run, encrypted, as Eva leaves it (#707).
for (const run of ["desktop", "phone"])
  sandbox.write(
    vault,
    `Private/${run}.secrets`,
    new TextDecoder().decode(
      encryptFile(new TextEncoder().encode("API_KEY=demo-value\n"), vaultKey, `Private/${run}.secrets`),
    ),
  );
// An encrypted image is no text, so it downloads. Only the `.eva-secret` end goes from its name (#1108).
const pngStart = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
for (const run of ["desktop", "phone"])
  for (const name of [`Private/${run}-photo.png.eva-secret`, `Private/${run}-photo.png.secrets`])
    sandbox.write(vault, name, new TextDecoder().decode(encryptFile(pngStart, vaultKey, name)));
// Encrypted files that the Decrypt action of the Files page turns plain again (#1109).
for (const run of ["desktop", "phone"]) {
  const memo = `Private/${run}-memo.md.eva-secret`;
  sandbox.write(
    vault,
    memo,
    new TextDecoder().decode(encryptFile(new TextEncoder().encode("A memo to decrypt.\n"), vaultKey, memo)),
  );
  const badge = `Private/${run}-badge.png.eva-secret`;
  sandbox.write(vault, badge, new TextDecoder().decode(encryptFile(pngStart, vaultKey, badge)));
}
// A plain file that the Encrypt action of the Files page encrypts (#1108).
for (const run of ["desktop", "phone"]) {
  sandbox.write(vault, `Private/${run}-plan.md`, "A plan that only I may read.\n");
  sandbox.write(vault, `Private/${run}-draft.md`, "# Draft\n");
  writeFileSync(join(vault, `Private/${run}-scan.png`), pngStart);
}
// The message box menu shows the examples that each vault gets (issue 661).
for (const path of [".eva/settings/text-actions/Polish.md", ".eva/settings/saved-prompts/Summary.md"]) {
  sandbox.write(vault, path, templateParts[path] ?? "");
}
// A date at the start of a name shows as a pill (issue 429).
sandbox.write(vault, "Journal/2027-trips.md", "# Trips\n");
// Real names can be long, and a long word has no break point. narrow-phone.spec.ts checks that no page then
// scrolls sideways on a narrow phone (issue 675). No button name or test search holds these words.
sandbox.write(
  vault,
  "Projects/2025-07-01-1200-quarterly-infrastructure-migration-of-the-northwind-holdings-reporting-backend/AGENTS.md",
  "---\ncreated: 2025-07-01T12:00\nstatus: active\n---\n# Quarterly infrastructure migration of the Northwind Holdings reporting backend\n",
);
sandbox.write(
  vault,
  "Notes/Benachrichtigungseinstellungen-Datenschutzrichtlinien-Zusammenfassung.md",
  "# Zusammenfassung\n",
);
/** A local remote with one commit of these files. The demo never reaches the real GitHub. */
function widgetRemoteOf(files: Readonly<Record<string, string>>): ReturnType<typeof createGitSandbox> {
  const remote = createGitSandbox();
  const work = remote.clone("work");
  for (const [path, text] of Object.entries(files)) remote.write(work, path, text);
  remote.git(work, "add", "-A");
  remote.git(work, "commit", "-q", "-m", "widget");
  remote.git(work, "push", "-q", "origin", "main");
  return remote;
}
// The habits widget of the template, approved for `Life/Habits`, so the home page shows a widget (#691).
// It is small here, so the day panel shows three sizes beside the demo Calendar and Cases (#972).
const habitsWidgetFiles = widgetTemplate({ owner: "example-owner", repository: "habits-widget", title: "Habits" });
const smallHabits = {
  ...habitsWidgetFiles,
  "eva-widget.json": (habitsWidgetFiles["eva-widget.json"] ?? "").replace('"size": "medium"', '"size": "small"'),
};
const habitsWidget = widgetRemoteOf(smallHabits);
const demoWidgetRemotes = new Map(
  Object.entries(demoWidgets).map(([name, files]) => [name, widgetRemoteOf(files).remote] as const),
);
for (const [path, text] of Object.entries(habitsWidgetFiles)) {
  if (path.startsWith("data/habits/") && path !== "data/habits/index.json")
    sandbox.write(vault, `Life/Habits/${path.slice("data/habits/".length)}`, text);
}
// A widget project of the same widget, with one clone, so its page shows Preview (#693). The person
// still builds it and uses it, so the timeline draws a ring around its solid bar (#859).
const widgetProject = "Projects/2026-01-01-0900-habits-widget";
sandbox.write(
  vault,
  `${widgetProject}/AGENTS.md`,
  `---\ncreated: 2026-01-01T09:00\nstatus: active\nin-use: true\nrepos:\n  - https://github.com/example-owner/habits-widget\nrepo_types:\n  https://github.com/example-owner/habits-widget: widget\n---\n# Habits widget\n\nThe habits of the home page.\n`,
);
// The Things of a project and of a case (#1412). A finish of 2099 stays in the future on any day of a run.
sandbox.write(
  vault,
  "Projects/2025-03-02-1015-example-app/Write the release notes.thing.md",
  "---\nid: demo-release-notes\nimportance: critical\ndurationMin: 30m\ndurationMax: 1h 30m\nfinishDate: 2099-06-30\n---\n\nList the new features of the client portal.\n",
);
sandbox.write(
  vault,
  "Projects/2025-03-02-1015-example-app/Publish the release.thing.md",
  "---\nid: demo-publish\nimportance: mandatory\ndurationMin: 5m\ndurationMax: 30m\ndependencies:\n  - thingId: demo-release-notes\n    completionCriteria: temporallyFinished\n---\n",
);
sandbox.write(
  vault,
  "Projects/2025-03-02-1015-example-app/Set up the project.thing.md",
  "---\nid: demo-setup\nimportance: mandatory\ndurationMin: 5m\ndurationMax: 30m\nrepetitions: 1\nrepetitionsUnit: total\ncompletionDates:\n  - 2025-03-03T10:00:00Z\n---\n",
);
// A Thing with most fields, for its page to read (#1570). Its completions are old, so it is ready on any day of a run.
sandbox.write(
  vault,
  "Projects/2025-03-02-1015-example-app/Answer the beta testers.thing.md",
  "---\nid: demo-beta-testers\nimportance: desirable\ndurationMin: 15m\ndurationMax: 45m\nstartDate: 2025-03-03T09:00:00Z\nfinishDate: 2099-06-30T16:00:00Z\nrepetitions: 3\nrepetitionsUnit: week\nwait: 1\nwaitUnit: day\nneeds: [At a computer, Quiet room]\ndependencies:\n  - thingId: demo-setup\n    completionCriteria: fullyFinished\ncompletionDates:\n  - 2025-03-04T10:00:00Z\n  - 2025-03-06T17:30:00Z\n---\n\nRead the new messages of the **beta group**, and answer each one:\n\n- Thank the person for the report.\n- Add each bug to the [list of bugs](https://example.com/bugs).\n- Say when the fix comes.\n",
);
sandbox.write(
  vault,
  "Life/Cases/2026-05-15-phone-repair/Take the phone to the shop.thing.md",
  "---\nid: demo-phone-shop\nimportance: mandatory\ndurationMin: 30m\ndurationMax: 1h 30m\nneeds: [Shop is open]\n---\n",
);
// Two Things with no project or case, for the Things page (#1440): one finishes in 5 days, and one is deleted.
// Eva removes a Thing for good some days after its deletion, so the deletion is yesterday.
const inFiveDays = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 86_400_000).toISOString();
sandbox.write(
  vault,
  "Life/Things/Renew the passport.thing.md",
  `---\nid: demo-passport\nimportance: critical\ndurationMin: 30m\ndurationMax: 1h 30m\nfinishDate: ${inFiveDays}\n---\n`,
);
sandbox.write(
  vault,
  "Life/Things/Learn the banjo.thing.md",
  `---\nid: demo-banjo\nimportance: negligible\ndurationMin: 1h 30m\ndurationMax: 4h\ndeletionDate: ${yesterday}\n---\n`,
);
// Eva's work (#1417). Neither Thing runs in a demo: one starts in 2099, and the other is off.
sandbox.write(
  vault,
  ".eva/Things/Daily summary.thing.md",
  "---\nid: demo-daily-summary\nimportance: mandatory\ndurationMin: 0m\ndurationMax: 5m\nstartDate: 2099-01-01\nrepetitions: 1\nrepetitionsUnit: anyTime\nwait: 22\nwaitUnit: hour\nmodel: haiku\n---\n\nSummarise my calendar for today.\n",
);
sandbox.write(
  vault,
  ".eva/Things/Water the plants.thing.md",
  "---\nid: demo-water-plants\nimportance: mandatory\ndurationMin: 0m\ndurationMax: 5m\nenabled: false\ntext: Water the plants.\n---\n",
);
// A Thing that the person wrote by hand holds no id. Its first change stores one, so each browser run gets its own.
for (const run of ["desktop", "phone"])
  sandbox.write(
    vault,
    `.eva/Things/Handmade ${run}.thing.md`,
    "---\nenabled: false\nstartDate: 2099-01-01\n---\nSay hello.\n",
  );
// The entities of the Life pages (#911). A date of 2099 stays in the future, and a date of 2025
// has passed, so the open, waiting and overdue cases keep their state on any day of a run.
const lifeSamples: Readonly<Record<string, string>> = {
  "Life/Cases/2026-05-15-phone-repair/Case.md": [
    "---",
    "opened: 2026-05-15",
    "closed:",
    "steps:",
    "  - { step: Back up the phone, done-on: 2026-05-15 }",
    "  - { step: Take the phone to the repair shop, due-by: 2099-06-01 }",
    "  - { step: Collect the phone and the invoice }",
    "deadline:",
    "summary: The screen of the phone broke. The backup is done.",
    "---",
    "# Phone repair",
    "",
    "- 2026-05-15: The screen broke. Backed up the phone.",
    "",
  ].join("\n"),
  "Life/Cases/2026-05-15-phone-repair/Repair quote.md": "# Repair quote\n\nA new screen costs 120 euros.\n",
  "Life/Cases/2026-09-01-bumper-claim/Case.md": [
    "---",
    "opened: 2026-09-01",
    "closed:",
    "steps:",
    "  - { step: Send the photos to the insurer, done-on: 2026-09-02 }",
    "  - { step: Get the insurer's answer, waiting-for: Example Insurance, due-by: 2099-01-15 }",
    '  - { step: "Take the car to the garage, and ask for the invoice" }',
    "deadline: { date: 2099-02-01, cost: The right to claim expires }",
    "aliases: [the bumper claim]",
    "summary: Claim for a broken bumper. The insurer has the photos.",
    "---",
    "# Bumper claim",
    "",
    "The case is about Life/Inventory/Car - Example Model - 1234ABC.",
    "",
    "- 2026-09-02: Sent the photos to Example Insurance.",
    "",
  ].join("\n"),
  "Life/Cases/2025-11-03-gym-refund/Case.md": [
    "---",
    "opened: 2025-11-03",
    "closed:",
    "steps:",
    "  - { step: Ask the gym for the refund, done-on: 2025-11-03 }",
    "  - { step: Call the gym again, due-by: 2025-12-01 }",
    "summary: Refund of a month of the gym that was closed.",
    "---",
    "# Gym refund",
    "",
    "- 2025-11-03: Sent the request by email.",
    "",
  ].join("\n"),
  "Life/Cases/2025-02-10-flat-move/Case.md": [
    "---",
    "opened: 2025-02-10",
    "closed: 2025-04-30",
    "steps:",
    "  - { step: Book the van, done-on: 2025-03-01 }",
    "  - { step: Move the boxes, done-on: 2025-04-12 }",
    "summary: Moved to the new flat on 2025-04-12.",
    "---",
    "# Flat move",
    "",
    "- 2025-04-12: Moved with the help of Life/People/Sam Example.",
    "",
  ].join("\n"),
  "Life/People/Alex Example/Person.md":
    "---\nrelation: friend from university\naliases: [Al]\nsummary: Lives in the city. Vegetarian.\n---\n\nLikes board games.\n",
  "Life/People/Sam Example/Person.md":
    "---\nrelation: sister of Life/People/Alex Example\nsummary: Plays the piano.\n---\n\nAllergic to cats.\n",
  "Life/People/Jordan Example/Person.md":
    "---\nrelation: colleague at Example Corp\nsummary: Works on the example app.\n---\n\nPrefers short meetings.\n",
  "Life/Inventory/Car - Example Model - 1234ABC/Item.md":
    "---\nkind: thing\nstatus: in-use\ntype: car\nowner:\nids: { plate: 1234ABC, vin: EXAMPLEVIN0000000 }\naliases: [the car]\nsummary: The family car. The insurance ends on 2099-03-01.\n---\n\nThe service is every 15000 km.\n",
  "Life/Inventory/Drill - Example Tools - 2022/Item.md":
    "---\nkind: thing\nstatus: lent\ntype: drill\nowner: Life/People/Sam Example\ntags: [workshop]\nsummary: Sam's drill, lent to Jordan Example.\n---\n\nIt needs a new battery.\n",
  "Life/Inventory/Phone - Example Phone 12 - 4321/Item.md":
    "---\nkind: thing\nstatus: sold\ntype: phone\nowner:\nids: { imei: '4321' }\nsummary: The old phone. Sold on 2026-03-01.\n---\n\nSold with its case.\n",
  // A service is an item too (#940).
  "Life/Inventory/Streaming - Example Stream - 2024/Item.md":
    "---\nkind: subscription\nstatus: in-use\ntype: streaming\nprovider: Example Stream\ncost: { amount: 9.99, currency: EUR, every: month }\nrenews: 2099-01-15\nsummary: Shared with Sam Example.\n---\n\nShared with Life/People/Sam Example. Cancel in the app settings.\n",
  "Life/Pets/Luna/Pet.md":
    '---\nspecies: dog\nbreed: Border collie\nbirth: 2020-08-01\ndeath:\nchip: "941000012345678"\nsummary: Border collie. Allergic to chicken.\n---\n\nEats twice a day.\n',
  "Life/Pets/Milo/Pet.md":
    "---\nspecies: cat\nbirth: 2008\ndeath: 2024-03-10\nsummary: A calm cat.\n---\n\nLiked the sun on the balcony.\n",
  // A main file with broken front matter: the page shows it with a warning, and the other pets too.
  "Life/Pets/Pebble/Pet.md": "---\nspecies: [goldfish\n---\n\nSwims in slow circles.\n",
  // A long name with no break point, for the narrow phone check.
  "Life/People/Wolfeschlegelsteinhausenbergerdorff Example/Person.md":
    "---\nrelation: neighbour\nsummary: Waters the plants in August.\n---\n",
  "Life/Periods/2024-09-01-example-corp-engineer/Period.md":
    "---\ntype: job\nfrom: 2024-09-01\nto:\norg: Example Corp\nrole: Software engineer\nsummary: Software engineer at Example Corp, a company that makes example apps.\n---\n\nThe first job after the sabbatical.\n\n## Work and achievements\n\n- Built the example app.\n",
  "Life/Periods/2019-09-01-example-university-study/Period.md":
    "---\ntype: study\nfrom: 2019-09-01\nto: 2023-06-30\norg: Example University\nrole: Computer science student\nsummary: A degree in computer science.\n---\n\nFour years of study.\n",
  "Life/Periods/2023-07-01-sabbatical/Period.md":
    "---\ntype: sabbatical\nfrom: 2023-07-01\nto: 2024-08-31\nsummary: A year of travel.\n---\n\nA year to travel and rest.\n",
};
for (const [path, text] of Object.entries(lifeSamples)) sandbox.write(vault, path, text);
sandbox.write(vault, ".gitignore", "Projects/*/repos/\n");
sandbox.git(vault, "add", "-A");
sandbox.git(vault, "commit", "-q", "-m", "demo vault");
sandbox.git(vault, "push", "-q", "origin", "main");
mkdirSync(join(vault, widgetProject, "repos", "clone-0"), { recursive: true });
habitsWidget.git(join(vault, widgetProject, "repos", "clone-0"), "clone", "-q", habitsWidget.remote, "habits-widget");
// A change that is not pushed: the preview shows it, and the installed widget does not.
writeFileSync(
  join(vault, widgetProject, "repos", "clone-0", "habits-widget", "config.json"),
  `${JSON.stringify({ title: "Mock habits", habits: "Life/Habits" }, null, 2)}\n`,
);

const writtenNotes = new Set<string>();
const engine = new FakeEngine(async function* (request, turnNumber) {
  if (request.mode === "model-call" && request.prompt.startsWith("Summarize this chat.")) {
    yield* FakeEngine.answer(request, "Goal: the demo summary.");
    return;
  }
  // A name that the person asks for (#996). The demo turns the automatic names off.
  if (request.mode === "model-call" && request.prompt.startsWith("Name this chat.")) {
    yield* FakeEngine.answer(request, "Kestrel field notes");
    return;
  }
  // The plain-words explanation of a step or of a permission request (#963, #1324).
  if (request.mode === "model-call" && request.prompt.startsWith("Explain this")) {
    yield* FakeEngine.answer(request, "1. Open a new issue on GitHub.");
    return;
  }
  // A text action of the message box menu, such as Polish (issue 661).
  const typed = /<text>\n([\s\S]*)\n<\/text>$/.exec(request.prompt)?.[1];
  if (request.mode === "model-call" && typed !== undefined) {
    yield* FakeEngine.answer(request, `${typed.charAt(0).toUpperCase()}${typed.slice(1).trim()}. (polished)`);
    return;
  }
  const lastLine = request.prompt.split("\n").at(-1) ?? "";
  yield {
    kind: "task_changed",
    taskId: `task-${String(turnNumber)}`,
    description: "Search the notes",
    state: "running",
  };
  yield {
    kind: "tool_started",
    toolUseId: `tool-${String(turnNumber)}`,
    name: "Grep",
    category: "tool",
    summary: "Grep notes",
    input: '{\n  "pattern": "notes"\n}',
  };
  yield {
    kind: "tool_finished",
    toolUseId: `tool-${String(turnNumber)}`,
    isError: false,
    output: "Notes/ideas.md\nNotes/settings.json",
  };
  yield {
    kind: "tool_started",
    toolUseId: `command-${String(turnNumber)}`,
    name: "Bash",
    category: "command",
    summary: "ls",
    input: '{\n  "command": "ls"\n}',
  };
  yield {
    kind: "tool_finished",
    toolUseId: `command-${String(turnNumber)}`,
    isError: false,
    output: "Journal\nNotes",
  };
  if (lastLine.includes("stream")) {
    // The approval holds the turn, so the page shows the draft for as long as the test needs.
    const words = "Streaming the words of this answer while the engine writes them. ".repeat(3);
    yield { kind: "text_delta", text: words };
    yield { kind: "text_delta", text: "More words " };
    await request.requestApproval({ requestId: "", toolName: "Bash", summary: "echo streamed" });
    yield* FakeEngine.answer(request, `${words}More words to end it.`);
    return;
  }
  // An answer that streams past the end of the screen, for the place of a sent message (#1585).
  if (lastLine.includes("tell me a saga")) {
    const parts = Array.from({ length: 70 }, (_, part) => `Part ${String(part + 1)} of the saga goes on.\n\n`);
    for (const text of parts) {
      yield { kind: "text_delta", text };
      await Bun.sleep(50);
    }
    if (lastLine.includes("ask"))
      await request.requestApproval({ requestId: "", toolName: "Bash", summary: "echo saga" });
    yield* FakeEngine.answer(request, parts.join(""));
    return;
  }
  if (lastLine.includes("live vault link")) {
    // The approval holds the turn, so the test sees the live link before the stored one (#1205).
    const answer = `See \`Journal/2027-trips.md\`.\n\n${"Then read what it holds. ".repeat(8)}`;
    yield { kind: "text_delta", text: answer };
    await request.requestApproval({ requestId: "", toolName: "Bash", summary: "echo link" });
    yield* FakeEngine.answer(request, answer);
    return;
  }
  if (lastLine.includes("code block")) {
    // The approval holds the turn, so the test sees the live block before the stored one.
    // The redactor holds back the tail of a draft, as long as the longest secret: more words push the block out.
    const answer = `Run this:\n\n\`\`\`sh\necho one && echo <two>\n\`\`\`\n\n${"Then read what it prints. ".repeat(8)}`;
    yield { kind: "text_delta", text: answer };
    await request.requestApproval({ requestId: "", toolName: "Bash", summary: "echo code" });
    yield* FakeEngine.answer(request, answer);
    return;
  }
  if (lastLine.includes("a quote")) {
    const answer =
      "Send this:\n\n> Hello **team**,\n> the demo is ready.\n>\n> - first\n> - second\n>\n> > an inner quote\n\nThat is all.";
    yield* FakeEngine.answer(request, answer);
    return;
  }
  // The vault upgrade request holds its turn too, so a test sees its message while the turn runs (#804).
  if (lastLine.includes("approve") || lastLine.includes("vault-upgrade skill")) {
    const answer = await request.requestApproval({
      requestId: "",
      toolName: "Bash",
      summary: "gh issue create",
      categories: ["github"],
    });
    yield* FakeEngine.answer(request, `The person answered: ${answer}`);
    return;
  }
  if (lastLine.includes("ask me")) {
    const outcome = await request.askQuestions("AskUserQuestion", [
      {
        question: "Which format should the review take?",
        header: "Format",
        options: [
          { label: "A one-to-one talk", description: "A talk with each person." },
          { label: "A form with scores", description: "A template with criteria and a score." },
        ],
        multiSelect: false,
      },
      {
        question: "Which notes should Eva read?",
        header: "Notes",
        options: [
          { label: "Journal", description: "" },
          { label: "Ideas", description: "" },
        ],
        multiSelect: true,
      },
    ]);
    yield* FakeEngine.answer(request, `The person answered: ${JSON.stringify(outcome)}`);
    return;
  }
  yield { kind: "task_changed", taskId: `task-${String(turnNumber)}`, description: "Search the notes", state: "done" };
  if (lastLine.includes("limit")) {
    // The real engine sends the limit after the first answer text.
    const [text, end] = FakeEngine.answer(request, `**Echo ${String(turnNumber)}**: ${lastLine}`);
    if (text !== undefined) yield text;
    yield {
      kind: "usage_limit",
      status: "warning",
      window: "five_hour",
      usedPercent: 86,
      resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
    };
    if (end !== undefined) yield end;
    return;
  }
  if (lastLine.includes("calendar")) {
    yield { kind: "notice", text: 'Eva could not start the MCP server "google": no uvx' };
    yield* FakeEngine.answer(request, "No calendar today.");
    return;
  }
  // An answer that writes a note, once, then echoes: the retry of the undo test starts from the files before it (#525).
  const note = /write the note (\S+)/.exec(lastLine)?.[1];
  if (note !== undefined && !writtenNotes.has(note)) {
    writtenNotes.add(note);
    writeFileSync(join(vault, "Notes", `${note}.md`), "Written by an answer.\n");
  }
  // The chat takes these words as its title, and a title shows as a button in the list. So they
  // hold no word of a button that another test looks for, such as "Send".
  if (lastLine.includes("point at the journal")) {
    yield* FakeEngine.answer(request, "See `Journal/2027-trips.md` and `Paperwork/`.");
    return;
  }
  if (lastLine.includes("frame the vista")) {
    yield* FakeEngine.answer(request, "Here is the view.\n[[attach: Media/landscape.png]]");
    return;
  }
  if (lastLine.includes("frame both vistas")) {
    yield* FakeEngine.answer(
      request,
      "Here are the views.\n[[attach: Media/landscape.png]]\n[[attach: Media/dusk.png]]",
    );
    return;
  }
  if (lastLine.includes("hand me the parcel")) {
    yield* FakeEngine.answer(request, "Here are the trips.\n[[attach: Journal/2027-trips.md]]");
    return;
  }
  // A page inside the answer (#1129): Eva writes the file in the scratch folder, then shows it. "sketch the stroll
  // <name>" gives each test of Save and Pin (#1130) a page of its own, because a saved page outlives its test.
  const stroll = /sketch the stroll ([a-z0-9-]+)/.exec(lastLine)?.[1];
  const shownPage = lastLine.includes("draw my walking")
    ? { name: "steps-this-week", html: demoChartPage, text: "Here are your steps of this week." }
    : lastLine.includes("probe the wire")
      ? { name: "network-probe", html: networkProbePage, text: "The probe ran." }
      : stroll !== undefined
        ? { name: stroll, html: demoChartPage, text: "Here is the stroll." }
        : null;
  if (shownPage !== null) {
    mkdirSync(join(vault, ".eva", "scratch"), { recursive: true });
    writeFileSync(join(vault, ".eva", "scratch", `${shownPage.name}.html`), shownPage.html);
    yield* FakeEngine.answer(request, `${shownPage.text}\n[[show: .eva/scratch/${shownPage.name}.html]]`);
    return;
  }
  // Eva changes a page that the person saved or pinned (#1130): she edits the file in .eva/pages/, as the prompt says.
  const raised = /raise the stroll goal of ([a-z0-9-]+)/.exec(lastLine)?.[1];
  if (raised !== undefined) {
    const saved = join(vault, ".eva", "pages", `${raised}.html`);
    const target = existsSync(saved) ? saved : join(vault, ".eva", "scratch", `${raised}.html`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, demoChartPage.replace("const goal = 8000;", "const goal = 10000;"));
    yield* FakeEngine.answer(request, "The goal is now 10,000 steps.");
    return;
  }
  // A saved page that took a secret: Eva no longer shows it, and the person can still remove it (#1130).
  const spoiled = /spoil the stroll ([a-z0-9-]+)/.exec(lastLine)?.[1];
  if (spoiled !== undefined) {
    mkdirSync(join(vault, ".eva", "pages"), { recursive: true });
    writeFileSync(join(vault, ".eva", "pages", `${spoiled}.html`), "<p>ghp_abcdefghijklmnopqrstuvwxyz0123456789</p>");
    yield* FakeEngine.answer(request, "The stroll took a token.");
    return;
  }
  if (lastLine.includes("the lost drawing")) {
    yield* FakeEngine.answer(request, "Here it was.\n[[show: .eva/scratch/old-chart.html]]");
    return;
  }
  // An answer that ends with a question and suggests replies (#1127). No reply holds the name of a button.
  if (lastLine.includes("weekend plan")) {
    const replies = ["Yes, add them", "Only the first one", "Maybe later"].map((reply) => `[[reply: ${reply}]]`);
    yield* FakeEngine.answer(
      request,
      ["Two things for the weekend:\n- water the plants\n- call the plumber", "Shall I add them to the calendar?"]
        .concat(replies.join("\n"))
        .join("\n\n"),
    );
    return;
  }
  // A reply of the longest size, 60 characters, which must show whole before a tap sends it.
  if (lastLine.includes("garden question")) {
    const longest = "Water the roses, the tomatoes and the basil before lunch, ok";
    yield* FakeEngine.answer(
      request,
      `Which plants get water today?\n[[reply: ${longest}]]\n[[reply: Only the roses]]`,
    );
    return;
  }
  // An answer with each Markdown mark, for its pretty raw view (#1393).
  if (lastLine.includes("tour of marks")) {
    const answer = [
      "## Trip plan",
      "",
      "A **bold** step, an *easy* walk and the `trips.md` note.",
      "Read [the long guide](https://example.com/guides/walking/a-very-long-address-that-must-break-on-a-phone.html) first.",
      "",
      "> Pack light,",
      "> and leave early.",
      "",
      "```ts",
      'const steps = ["pack", "walk"];',
      "```",
      "",
      "- first",
      "- second",
    ].join("\n");
    yield* FakeEngine.answer(request, answer);
    return;
  }
  if (lastLine.includes("list")) {
    yield* FakeEngine.answer(request, "Two steps:\n- first\n- second\n\nDone.");
    return;
  }
  // Like `eva work` in the shell of the turn: the Project chat becomes a task of this answer (#571).
  if (request.mode === "assistant" && lastLine.includes("give work")) {
    await eva.projectWork.start({
      projectId: "2025-03-02-1015-example-app",
      request: lastLine.includes("without end") ? "Tidy the code without end." : "Fix the login bug.",
      reportToSessionId: request.environment["EVA_SESSION_ID"] ?? null,
    });
    yield* FakeEngine.answer(request, "Started the work.");
    return;
  }
  // The work of "give work" answers in two paragraphs, so its result card has more to show than its summary.
  if (request.mode === "project" && lastLine === "Fix the login bug.") {
    yield* FakeEngine.answer(request, `**Echo ${String(turnNumber)}**: ${lastLine}\n\nThe tests pass.`);
    return;
  }
  // A chat that nearly fills its window, so the page offers to compact it (#969).
  if (lastLine.includes("crowded")) {
    yield* FakeEngine.answer(request, `**Echo ${String(turnNumber)}**: ${lastLine}`, 164_000);
    return;
  }
  // Long enough for the person to open another chat before the answer comes.
  if (lastLine.includes("slow")) await Bun.sleep(2_000);
  // Work that runs until the person stops it, so a test can look at a chat that works for as long as it needs (#1583).
  // The answer leaves out the message: a report that repeats it would start work without end in the asking chat.
  if (lastLine.includes("without end")) {
    if (!request.signal.aborted)
      await new Promise((resolve) => request.signal.addEventListener("abort", resolve, { once: true }));
    yield* FakeEngine.answer(request, "Stopped.");
    return;
  }
  yield* FakeEngine.answer(request, `**Echo ${String(turnNumber)}**: ${lastLine}`);
});

/** A machine without Tailscale, where the Install button makes the address ready. */
const tailscale = new FakeTailscale();
const demoRemoteAccess = tailscale.watcher({
  install: () => {
    tailscale.status = runningStatus(true, "owner@example.com", "eva.example-tailnet.ts.net");
    return Promise.resolve();
  },
});
await demoRemoteAccess.refresh();

// The Google Test runs `uvx --version`, and a CI machine has no uv.
// A saved GitHub token logs in gh, which must never reach the real GitHub (#244).
const demoGh = fakeGh(systemProcessRunner);
const demoRunner: ProcessRunner = {
  run: (command, options) =>
    // An exact argument of the command, never a part of a longer text.
    command[0] === "git" && command.includes("clone") && command.some((part) => part === githubAppUrl)
      ? systemProcessRunner.run(
          command.map((part) => (part === githubAppUrl ? githubAppRemote.remote : part)),
          options,
        )
      : command[0] === "uvx"
        ? Promise.resolve({ exitCode: 0, stdout: "uv 0.9.0\n", stderr: "" })
        : command[0] === "gh" && command[1] === "auth"
          ? demoGh.run(command, options)
          : systemProcessRunner.run(command, options),
};

// Google allows every scope that Eva asks for, so the Test passes after the login.
const google = fakeGoogle();
google.grantedScope = googleScopes(defaultConfig.google).join(" ");

const home = mkdtempSync(join(tmpdir(), "eva-e2e-home-"));
// The demo engine counts as logged in, so the chats can answer (issue 214).
mkdirSync(join(home, "engines", "claude"), { recursive: true });
writeFileSync(join(home, "engines", "claude", ".credentials.json"), "{}");
// The Engines page lists the real words of Claude Code's permissions, and rules of the person's own.
writeFileSync(
  join(home, "engines", "claude", "settings.json"),
  JSON.stringify({ permissions: { allow: ["Bash(npm test:*)"], deny: ["Read(./.env)"] } }),
);
const demoEngine = Object.assign(engine, {
  describePermissions: (context: PermissionContext) => describeClaudePermissions("auto", context),
  describeContext: (input: EngineContextInput) => describeClaudeContext(input),
});
const eva = new Eva({
  remoteAccess: demoRemoteAccess,
  paths: homePaths(home),
  // The automatic chat names are off: the tests find each chat by the first line of its first message (#1288).
  config: {
    ...defaultConfig,
    vaultPath: vault,
    timeZone: "UTC",
    chatNames: { ...defaultConfig.chatNames, enabled: false },
  },
  secrets: { localApiToken: demoToken },
  engines: [demoEngine],
  runner: demoRunner,
  processEnvironment: gitEnvironment,
  now: () => new Date(),
  basePrompt: assistantBasePrompt,
  gatherMs: 20,
  googleBaseUrl: google.url,
  // The Versions card never reaches npm or GitHub: a test answers for the latest versions.
  toolLatestSources: { npmBaseUrl: "http://127.0.0.1:1", githubApiBaseUrl: "http://127.0.0.1:1" },
  // GitHub shows a code, and nobody types it: the demo never reaches the real GitHub.
  githubBrowserLogin: (show) => {
    show("WXYZ-1234", "https://github.com/login/device");
    return new Promise<string>(() => undefined);
  },
  // The reference has a skill that the project's repository lacks, and auto-merge is off there.
  githubRequest: fakeGithub({
    [evaRepository]: {
      repository: { allow_auto_merge: true },
      files: {
        "AGENTS.md": "# Rules\n",
        ".agents/skills/write-commit/SKILL.md": "# Commits\n",
        ".claude/settings.json": '{"permissions":{"allow":["Read"]}}',
      },
      labels: ["bug"],
    },
    "example-owner/example-app": {
      repository: { allow_auto_merge: false },
      files: { "AGENTS.md": "# Rules\n" },
      labels: ["bug"],
    },
  }),
  // The demo branch requires checks, so a file fix shows its pull request (#717).
  githubWrite: fakeGithubWrite({ requiredChecks: true }),
  // The demo Calendar and Cases have their own remotes. Every other address leads to the habits remote,
  // so a base widget would show the habits template.
  widgetRemote: (address) => demoWidgetRemotes.get(address.name) ?? habitsWidget.remote,
  baseWidgets: [],
});
const habitsWidgetId = "example-owner/habits-widget";
const demoHosts = ["127.0.0.1", "localhost"];
/** Adds a widget and approves it, so its frame shows on the home page. The list keeps this order. */
async function approveWidget(id: string, values: Readonly<Record<string, string>>): Promise<void> {
  eva.widgets?.add(`https://github.com/${id}`);
  const review = await eva.widgets?.review(id, demoHosts);
  if (review !== undefined) await eva.widgets?.approve(id, review.commit, values, demoHosts);
}
// The order of the design (#972): Calendar, Habits, Cases.
await approveWidget("example-owner/calendar-widget", {});
await approveWidget(habitsWidgetId, { habits: "Life/Habits" });
await approveWidget("example-owner/cases-widget", {});
// A stand-in Summary of the size header: it takes the free header slot beside the greeting (#1007).
await approveWidget("example-owner/summary-widget", {});
// A real start reports its checks here, the missing places among them (#1183). The demo does it only for their capture.
if (process.env["EVA_DEMO_MISSING_PLACES"] === "1")
  eva.reportStartMigrations({ machine: { kind: "done", applied: [], later: [] }, vault: null });
// The faces get their own port, so the product's server has no test route.
Bun.serve({ hostname: "127.0.0.1", port: galleryPort, routes: { "/": visorGallery }, development: false });
startLocalApi({ eva, port: demoPort, token: demoToken, extraHosts: [], allowedTailscaleIdentities: [] });
process.stdout.write(`Eva demo ready on http://127.0.0.1:${String(demoPort)}\n`);

/** A PDF of one empty page, in plain letters only, so the core reads it as text. The page shows it as a PDF still. */
function demoPdf(): string {
  return [
    "%PDF-1.1",
    "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
    "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj",
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj",
    "trailer<</Root 1 0 R>>",
    "%%EOF",
    "",
  ].join("\n");
}

/** A tenth of a second of silence: a WAV file of 8 kHz, 8-bit mono samples. */
function silentWave(): Uint8Array {
  const samples = 800;
  const bytes = new Uint8Array(44 + samples).fill(128, 44);
  const view = new DataView(bytes.buffer);
  const text = (at: number, word: string): void => {
    bytes.set(new TextEncoder().encode(word), at);
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  return bytes;
}
