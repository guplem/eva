import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  createVaultFromTemplate,
  defaultAssistantRules,
  vaultTemplateFiles,
} from "../../../../src/core/vault/vault-template.ts";
import { migrations } from "../../../../src/core/migrations/migrations.ts";
import { runMigrations } from "../../../../src/core/migrations/migration-runner.ts";
import { homePaths } from "../../../../src/core/settings/home.ts";
import { createVaultKey, type VaultKeyFile } from "../../../../src/core/vault/vault-crypto.ts";
import { defaultSecretPatterns } from "../../../../src/core/vault/secret-files.ts";
import { newestStructureVersion } from "../../../../src/core/vault/vault-structure.ts";
import { vaultFolders } from "../../../../src/core/vault/vault-folders.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { systemProcessRunner, type ProcessRunner } from "../../../../src/shared/process-runner.ts";

/** A cheap key: the cost of a real one would only slow the tests. */
const testKey = (): Promise<VaultKeyFile> => createVaultKey("a long vault password", { logN: 10 });

let folder: string;
let environment: Record<string, string>;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-template-"));
  const emptyConfig = join(folder, "empty.gitconfig");
  writeFileSync(emptyConfig, "");
  // No git identity at all: the template must still make its first commit.
  environment = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => !entry[0].startsWith("GIT_") && entry[1] !== undefined,
      ),
    ),
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const answers = {
  name: "Alex",
  notesLanguage: "Spanish",
  topics: ["Work", "Music"],
};

function git(cwd: string, ...args: string[]): string {
  return Bun.spawnSync(["git", ...args], { cwd, env: environment })
    .stdout.toString()
    .trim();
}

describe("the vault template", () => {
  test("holds the agent map, Eva's files and no personal data", () => {
    const files = vaultTemplateFiles(answers);
    expect(Object.keys(files).sort()).toEqual([
      ".eva/.claude-plugin/plugin.json",
      ".eva/AGENTS.md",
      ".eva/assistant.md",
      ".eva/migrations.json",
      ".eva/schedules.json",
      ".eva/settings/saved-prompts/Summary.md",
      ".eva/settings/text-actions/Polish.md",
      ".eva/vault-structure.json",
      ".gitignore",
      "AGENTS.md",
      "Library/.gitkeep",
      "Life/About me.md",
      "Life/Cases/AGENTS.md",
      "Life/Diary/AGENTS.md",
      "Life/Health/AGENTS.md",
      "Life/Health/Allergies and Diet.md",
      "Life/Inventory/AGENTS.md",
      "Life/People/AGENTS.md",
      "Life/Periods/AGENTS.md",
      "Life/Pets/AGENTS.md",
      "Life/Providers/AGENTS.md",
      "Methods/.gitkeep",
      "Principles/.gitkeep",
      "Projects/AGENTS.md",
      "README.md",
      "Toolbox/.gitkeep",
    ]);
    // The answer language and the time zone are settings now (#770): no line in the note.
    expect(files["Life/About me.md"]).toContain("# About Alex");
    expect(files["Life/About me.md"]).not.toContain("Language for answers");
    expect(files["Life/About me.md"]).not.toContain("Time zone");
    expect(files["Life/About me.md"]).toContain("\npinned: full ");
    expect(files["Life/Health/Allergies and Diet.md"]).toContain("pinned: full");
    expect(files["Life/Health/Allergies and Diet.md"]).toContain("None recorded.");
    // The header holds the name as one YAML value, and every other fact empty.
    expect(files["Life/About me.md"]).toStartWith("---\n");
    expect(files["Life/About me.md"]).toContain('\nname: "Alex"\n');
    expect(files["Life/About me.md"]).toContain("## Main topics\n\n- Work\n- Music\n");
    // The rules hold no setup answer, so the settings page can restore them as they are.
    expect(files[".eva/assistant.md"]).toBe(defaultAssistantRules);
    expect(vaultTemplateFiles({ ...answers, topics: [] })["Life/About me.md"]).toContain(
      "## Main topics\n\nNone yet.\n",
    );
    expect(Object.values(files).join("\n")).not.toContain("{{");
    expect(JSON.parse(files[".eva/schedules.json"] ?? "")).toEqual({ version: 1, schedules: [] });
    expect(files[".gitignore"]).toContain("Projects/*/repos/");
    expect(Object.keys(files).some((path) => path.endsWith("CLAUDE.md"))).toBe(false);
  });

  test("a new vault's rules hold only Style and Behaviour, and keep them after the hub's first start (#771)", async () => {
    const vault = join(folder, "vault");
    await createVaultFromTemplate({
      folder: vault,
      answers,
      key: await testKey(),
      runner: systemProcessRunner,
      environment,
    });
    const sections = (text: string): string[] => text.split("\n").filter((line) => line.startsWith("## "));
    expect(sections(defaultAssistantRules)).toEqual(["## Style", "## Behaviour"]);
    // A new vault has no skill of its own: Eva's skills ship with Eva.
    expect(existsSync(join(vault, ".eva", "skills"))).toBe(false);
    // The frozen migration of 2026-10-20 would bring back the sections that the base prompt holds now.
    const paths = homePaths(join(folder, "home"));
    mkdirSync(paths.root, { recursive: true });
    const run = runMigrations({
      store: "vault",
      migrations,
      paths,
      vaultPath: vault,
      version: "1.0.0",
      now: () => new Date("2026-11-03T08:00:00.000Z"),
    });
    expect(run.kind).toBe("done");
    expect(readFileSync(join(vault, ".eva", "assistant.md"), "utf-8")).toBe(defaultAssistantRules);
    expect(git(vault, "status", "--porcelain", "--", ".eva/assistant.md")).toBe("");
  });

  test("a new vault keeps the files of the chats in .eva/scratch/, and never names Scratch/ (#767)", () => {
    const files = vaultTemplateFiles(answers);
    expect((files[".gitignore"] ?? "").split("\n")).toContain(".eva/scratch/");
    for (const text of Object.values(files)) expect(text).not.toContain("Scratch/");
  });

  test("the .gitignore ignores no secret file and no plain .env, since Eva commits them encrypted or checked (#707)", () => {
    const repository = join(folder, "ignore-check");
    mkdirSync(repository);
    git(repository, "init", "-q");
    writeFileSync(join(repository, ".gitignore"), vaultTemplateFiles(answers)[".gitignore"] ?? "");
    // A sample name for each default, in a note folder and in a project folder.
    const samples = defaultSecretPatterns.map((pattern) => pattern.replaceAll("*", "example"));
    const paths = [...samples, ".env", "app.env"].flatMap((name) => [
      `Life/${name}`,
      `Projects/2026-01-01-0900-example-app/${name}`,
    ]);
    expect(git(repository, "check-ignore", "--no-index", ...paths)).toBe("");
    expect(
      git(repository, "check-ignore", "--no-index", "Projects/2026-01-01-0900-example-app/repos/clone-0/.env"),
    ).not.toBe("");
  });

  test("the agent map lists each folder, the outside services and the person's own section (#772)", () => {
    const map = vaultTemplateFiles(answers)["AGENTS.md"] ?? "";
    for (const folder of ["Principles/", "Methods/", "Toolbox/", "Library/", "Projects/", ".eva/"]) {
      expect(map).toContain(`\`${folder}`);
    }
    for (const folder of ["Cases", "Inventory", "People", "Pets", "Providers", "Periods", "Health", "Diary"]) {
      expect(map).toContain(`\`Life/${folder}/`);
    }
    for (const heading of ["## What is where", "## Outside the vault", "## Where things go", "## Entities"]) {
      expect(map).toContain(`\n${heading}\n`);
    }
    // The person's apps start unset, and the agent asks the first time a role matters.
    expect(map).toContain("## Personal rules\n");
    expect(map).toContain("| The calendar | not set |");
    // How pinning works is Eva's logic, in her docs, not in the vault.
    expect(map).toContain("Keep any key you do not know, such as `pinned`.");
    expect(map).not.toContain("pinned:");
  });

  test("the project rules say apart whether the person works on a project and whether they use it (#859)", () => {
    const files = vaultTemplateFiles(answers);
    const projects = files["Projects/AGENTS.md"] ?? "";
    expect(projects).toContain("status: active # active, paused or closed\nin-use: true # optional");
    expect(projects).toContain("**`in-use: true`** says that the person uses the project now, whatever its status");
    for (const text of [files["AGENTS.md"] ?? "", projects]) {
      expect(text).not.toContain("Never add a second status field.");
      expect(text).not.toContain("status `idea`");
    }
  });

  test("the agent map tells the agent to list Principles/ and Methods/ before it acts, never to grep them (#851)", () => {
    const map = vaultTemplateFiles(answers)["AGENTS.md"] ?? "";
    expect(map).toContain("Before you act on a request, list `Principles/` and `Methods/`.");
    expect(map).toContain("Never grep these two folders to decide:");
    expect(map).toContain("Follow each method that fits");
  });

  test("each folder of Life/ has its own rules, and Eva's folder has its guide (#772)", () => {
    const files = vaultTemplateFiles(answers);
    expect(files["Life/Cases/AGENTS.md"]).toContain("Case.md");
    expect(files["Life/Inventory/AGENTS.md"]).toContain("Item.md");
    expect(files["Life/People/AGENTS.md"]).toContain("Person.md");
    expect(files["Life/Pets/AGENTS.md"]).toContain("Pet.md");
    expect(files["Life/Periods/AGENTS.md"]).toContain("Period.md");
    // About me's `work` and the periods rules name the same key, the one that the reader checks.
    expect(files["Life/About me.md"]).toContain("\nwork: # a list of the open jobs and studies. Each has period (");
    expect(files["Life/Periods/AGENTS.md"]).toContain("in its `period` key");
    expect(files[".eva/AGENTS.md"]).toStartWith("# .eva\n");
    expect(files[".eva/AGENTS.md"]).toContain("`schedules.json`");
    expect(files["README.md"]).not.toContain("Life/");
    // The repository is public: the template keeps neutral examples only.
    expect(files["Life/Inventory/AGENTS.md"]).toContain("Example Bank");
    expect(Object.values(files).join("\n")).not.toMatch(/ES-CT|Barcelona/);
    // Review fixes where two texts disagreed (#772).
    expect(files["AGENTS.md"]).toContain("which win over them");
    expect(files["AGENTS.md"]).toContain("every other `AGENTS.md` in the vault");
    expect(files["AGENTS.md"]).not.toContain("offer status `gone`");
    expect(files["Life/Inventory/AGENTS.md"]).toContain("A finished repair → a dated line here.");
    expect(files["Life/Inventory/AGENTS.md"]).toContain("a login, the recovery codes of an account, a card PIN");
    expect(files[".eva/AGENTS.md"]).toContain("`settings/chat-names.md`");
    expect(files[".eva/AGENTS.md"]).toContain("`eva settings set`");
    expect(files["Life/Inventory/AGENTS.md"]).toContain(
      "**Closing:** when the person sells it, loses it, throws it away or ends its contract",
    );
    // The secret rules live once, in _Where a secret goes_, and no other bullet repeats them.
    expect(files["AGENTS.md"]).toContain("**Where a secret goes.**");
    expect(files["AGENTS.md"]).not.toContain("- **Secrets** live only in encrypted secret files");
  });

  test("a provider has its own folder, apart from the people behind it, and a place to visit goes to the maps app (#934)", () => {
    const files = vaultTemplateFiles(answers);
    const map = files["AGENTS.md"] ?? "";
    const providers = files["Life/Providers/AGENTS.md"] ?? "";
    expect(map).toContain("| Provider | `Life/Providers/Example Garage/` | `Provider.md` |");
    expect(map).toContain("About a business or a self-employed person that serves them → `Life/Providers/`.");
    expect(map).toContain("| A place to visit some day, such as a restaurant to try or a city to see | The maps app |");
    expect(map).toContain("| The maps app | not set |");
    expect(providers).toContain("Provider.md");
    expect(providers).toContain("status: current # current or former");
    expect(providers).toContain("`Life/Providers/Joan Example - Plumber/`");
    // A provider needs no more than a name and a contact, unlike a person.
    expect(providers).toContain("even with only a name and a contact");
    expect(files["Life/People/AGENTS.md"]).toContain("hairdresser at Life/Providers/Example Salon");
    expect(files["Life/People/AGENTS.md"]).toContain("`Life/Providers/`");
    expect(files["Life/Inventory/AGENTS.md"]).toContain("names the provider by its path");
    // The first yes wins, so the provider comes before the person, and a bank stays in the item.
    expect(map).toContain(
      "6. About a business or a self-employed person that serves them → `Life/Providers/`. A self-employed person also gets a folder in `Life/People/`. A company that the person deals with only through a contract, such as a bank or a streaming service, is not a provider. An employer is not one either. About another person",
    );
    expect(files["Life/People/AGENTS.md"]).toContain("A self-employed provider always gets one");
    expect(map).not.toContain("such as a company, stays as plain text");
  });

  test("a new vault has no Life/Habits/: the Habits widget creates its own folder and names it in the prompt (#1028)", () => {
    const files = vaultTemplateFiles(answers);
    const map = files["AGENTS.md"] ?? "";
    expect(Object.keys(files).filter((path) => path.startsWith("Life/Habits/"))).toEqual([]);
    expect(map).not.toContain("Life/Habits");
    expect(map).toContain("8. About body or mind → `Life/Health/`.\n");
    expect(files["Life/Health/AGENTS.md"]).not.toContain("Life/Habits");
  });

  test("everything the person has or uses is an item in Life/Inventory/, with one question to decide (#940)", () => {
    const files = vaultTemplateFiles(answers);
    const map = files["AGENTS.md"] ?? "";
    const inventory = files["Life/Inventory/AGENTS.md"] ?? "";
    expect(
      Object.keys(files).some((path) => path.startsWith("Life/Objects/") || path.startsWith("Life/Finances/")),
    ).toBe(false);
    expect(Object.values(files).join("\n")).not.toMatch(/Life\/Objects|Life\/Finances|Object\.md/);
    expect(map).toContain("| Item | `Life/Inventory/Car - Example Model - 1234ABC/` | `Item.md` |");
    expect(map).toContain("5. About something the person has or uses");
    expect(inventory).toContain('"do I have it or use it?"');
    // One key says how the person has it, and one recurring cost lets Eva total the spending.
    expect(inventory).toContain("kind: thing # ");
    for (const kind of [
      "licence",
      "subscription",
      "membership",
      "line",
      "account",
      "card",
      "investment",
      "loan",
      "insurance",
    ])
      expect(inventory).toContain(`\`${kind}\``);
    expect(inventory).toContain("cost: { amount: 9.99, currency: EUR, every: month }");
    expect(inventory).toContain("cost: [{ for: rent, amount: 850");
    expect(inventory).toContain("`Licence.txt.eva-secret`");
    expect(inventory).toContain("installer");
    // A plan with steps is a case, and the product it leaves is an item.
    expect(inventory).toContain("an investment plan to carry out → `Life/Cases/`");
    // The business stays a provider, and the person's contract with it is an item.
    expect(files["Life/Providers/AGENTS.md"]).toContain("`Life/Inventory/Gym - Example Gym - 2025/Item.md`");
    expect(files["Life/Health/AGENTS.md"]).toContain("Health insurance → `Life/Inventory/`.");
  });

  test("files stay whole by group, small files stay, and a spreadsheet keeps its formulas as text (#949)", () => {
    const files = vaultTemplateFiles(answers);
    const map = files["AGENTS.md"] ?? "";
    // A group with one big file goes to the cloud drive whole, so no set ends up split in two places.
    expect(map).toContain("Decide by group, not by file");
    expect(map).toContain("the whole group goes to the cloud drive");
    expect(map).toContain("A big file, or a group of files that holds one, such as");
    // A file that the web also has can disappear from it, so the vault keeps it.
    expect(map).toContain("Keep a small file, even when the web has a copy.");
    expect(map).toContain("Fonts always stay with their design.");
    // A spreadsheet keeps its logic searchable, and its open export beside it.
    expect(map).toContain("one section for each tab");
    expect(map).toContain("ISO/IEC 29500");
    expect(map).toContain("`__xludf.DUMMYFUNCTION`");
  });

  test("a source is judged for rigor before it is filed as a fact, with the highest bar for Health (#1031)", () => {
    const files = vaultTemplateFiles(answers);
    const map = files["AGENTS.md"] ?? "";
    // One rule that agents apply with judgment, not a table of bars per folder.
    expect(map).toContain("**Judge the rigor of a source before you file it as a fact.**");
    // A score from a test is checked, but the person's own word about their life needs no other source.
    expect(map).toContain("The person's own word about their life");
    expect(map).toContain('such as "I have ADHD", still needs one');
    expect(map).toContain("a validated test, each used as designed");
    // A weak source stays as a dated record, so a later chat never repeats it as a fact.
    expect(map).toContain("an online IQ quiz goes to the diary");
    // The table sends a weak result away from Health too, for an agent that stops at the first yes.
    expect(map).toContain("A result with a weak source, such as an online quiz → `Life/Diary/`. |");
    // An agent that reads only the folder rules still finds the rule.
    expect(files["Life/Health/AGENTS.md"]).toContain("Judge the rigor of a source");
    expect(files["Life/Diary/AGENTS.md"]).toContain("Judge the rigor of a source");
  });

  test("a file needed away from Eva or shared with others goes to the cloud drive, and quick data has one text document (#1065)", () => {
    const files = vaultTemplateFiles(answers);
    const map = files["AGENTS.md"] ?? "";
    // Eva is not reachable from every device, so a card needed in a hurry must open without her.
    expect(map).toContain("A scan of a document or a card needed in a hurry on a device without Eva, such as an ID");
    // Quick data keeps one place: the cloud drive document, linked from the vault note.
    expect(map).toContain("Quick data that is not secret, needed on a device without Eva, such as an IBAN");
    expect(map).toContain("never copies the data");
    // Eva's notes cannot be shared, so a shared file lives where others can open it.
    expect(map).toContain("| A file that other people open or edit in a shared place");
    // A copy only sent to someone stays with its record, such as a contract beside `Item.md`.
    expect(map).toContain("A copy that the person only sent to someone");
    expect(map).toContain("**Some files go to the cloud drive at any size,**");
    // An agent that reads only the Inventory rules still finds where a passport scan goes.
    expect(files["Life/Inventory/AGENTS.md"]).toContain("needed in a hurry");
    // A PIN is needed in a hurry too, but it never goes in the cloud drive.
    expect(files["Life/Inventory/AGENTS.md"]).toContain(
      "A key, a PIN or a full card number still goes where _Where a secret goes_ says.",
    );
  });

  test("three questions in order say where each secret goes (#1095)", () => {
    const files = vaultTemplateFiles(answers);
    const map = files["AGENTS.md"] ?? "";
    const inventory = files["Life/Inventory/AGENTS.md"] ?? "";
    expect(map).toContain("**Where a secret goes.**");
    // A recovery kit inside its own manager is lost with the master password.
    expect(map).toContain("1. Does it open or recover the password manager itself?");
    expect(map).toContain("It never goes inside the manager");
    // Eva cannot read a secret file, so what the person needs away from Eva goes to the manager.
    expect(map).toContain("2. Does the person use it to log in, to pay, or in a hurry away from Eva?");
    expect(map).toContain("the recovery codes of an account");
    expect(map).toContain("3. Otherwise, it goes in a secret file beside its item or project");
    // The note still leads to everything about its subject.
    expect(map).toContain("The note of the item or the project says where its secret is");
    // Eva keeps a plain `.env` plain, so a key that code reads goes in `.env.local`.
    expect(map).toContain("never in a plain `.env`");
    expect(map).toContain("| A secret used to log in, to pay, or in a hurry away from Eva");
    expect(map).not.toContain("or the master password");
    // The vault password opens every secret file, so a secret file cannot hold it.
    expect(map).toContain("Eva's vault password opens every secret file, so it never goes in one.");
    // With no password manager, "never store it in the vault" must not block a secret.
    expect(map).toContain("A secret is the exception: _Where a secret goes_ says where it goes.");
    expect(inventory).toContain("When the person has no password manager, they go in a `.eva-secret` file");
    expect(inventory).toContain("_Where a secret goes_ in the root `AGENTS.md`");
    expect(inventory).toContain("`Recovery kit.txt.eva-secret`");
    expect(inventory).toContain("`Item.md` says where the paper copy is.");
    expect(inventory).not.toContain("`Wi-Fi.secrets`");
  });

  test("a project links its list in the task app, and the task app picks what to do now (#1093)", () => {
    const files = vaultTemplateFiles(answers);
    const map = files["AGENTS.md"] ?? "";
    const projects = files["Projects/AGENTS.md"] ?? "";
    // The key names the role, not the kind of item: a list can hold habits or ideas too.
    // The key names the list, not the app: `task-app` alone read as "which app" (#1143).
    expect(projects).toContain("task-app-list: https://example.com/lists/example-app # optional");
    expect(projects).toContain("- **`task-app-list`** is the web link to the project's own list in the task app");
    expect(projects).toContain("go to its list in the task app when `task-app-list` names one.");
    for (const text of [map, projects]) expect(text).not.toMatch(/task-app(?!-list)/);
    expect(projects).toContain("**Things still to do for a project,**");
    // A repository keeps its own place for code work, such as its GitHub issues.
    expect(projects).toContain("The work on a repository's code goes where that repository's own `AGENTS.md` says");
    expect(map).toContain("**When the person asks what to do now,**");
  });

  test("the person says who chooses what to do, and the task app's choice is never ranked again (#1147)", () => {
    const map = vaultTemplateFiles(answers)["AGENTS.md"] ?? "";
    // The person knows their app: a picking app, a plain list, or none.
    expect(map).toContain("| What chooses the next thing to do | not set |");
    // One goal for every app: the thing that fits best now, with the tools at hand.
    expect(map).toContain("find the one thing that fits best right now, with the tools at hand");
    // Few apps can pick a thing for a stretch of time, so Eva uses that only when the app has it.
    expect(map).toContain("When _Personal rules_ says that the task app chooses, and the app has its own way to pick");
    expect(map).toContain("Never rank its answer, and never replace it, by your own judgement.");
    // Without a picking app, the steps of a case live only in the case file, so Eva reads them there.
    expect(map).toContain("read the things of those lists and the current step of each open case");
    expect(map).toContain("then the things of `active` projects before the things of `paused` ones.");
    // The context of the moment decides which lists count, such as a project's list when the chat is about it.
    expect(map).toContain("Look only in the lists of the task app that fit the moment");
    expect(map).toContain("fits when the chat or the calendar is about that project");
  });

  test("a reminder is a fixed moment, and a task keeps its start day and its due day in the task app (#1404)", () => {
    const files = vaultTemplateFiles(answers);
    const map = files["AGENTS.md"] ?? "";
    expect(map).toContain("| A reminder at a fixed moment | The reminder app |");
    expect(map).toContain("| The reminder app | not set |");
    // "From Thursday on" filled the reminder app with tasks that were not reminders.
    expect(map).toContain("**A reminder** is something that must happen at one fixed moment");
    expect(map).toContain('"From Thursday on" is the start day of a task, never a reminder.');
    expect(map).toContain("**A start day and a due day go in the task app's own fields.**");
    expect(map).toContain("Never put a start day in the reminder app.");
    expect(map).toContain("Leave out a task whose start day has not come.");
    // What Eva must read or react to is hers: a task app or a reminder cannot read the inbox.
    expect(map).toContain(
      "| Something that Eva must read or react to later, such as whether a reply came | An Eva schedule, with the `schedule` skill |",
    );
    // Some tools keep only the day of a reminder, so a time goes to the calendar.
    expect(map).toContain("**A reminder at a set time keeps its time.**");
    expect(map).toContain("create a calendar event at that time instead, with an alert at its start");
    expect(map).toContain("For a part of the day, such as the morning, use its start");
    // A task app that holds due days needs no copy of each one in the reminder app.
    expect(map).not.toContain("**A thing to do with a due day**");
    expect(map).toContain("**A near due day reaches the person without the task app.**");
    expect(map).toContain("A `due-soon` schedule, on or off, means that the person already chose");
    // A plain list app keeps its warning.
    expect(map).toContain("**A reminder before a due day** is the fallback.");
    expect(map).toContain("When the person refuses it, write that choice in _Personal rules_.");
    expect(map).toContain(
      "One task with nothing else to keep → the task app. One reminder at a fixed moment → the reminder app.",
    );
    expect(files["Projects/AGENTS.md"]).toContain("Eva's `due-soon` schedule warns of it");
    expect(files["Projects/AGENTS.md"]).toContain("A reminder at a fixed moment always goes to the reminder app.");
    expect(files["Life/Inventory/AGENTS.md"]).toContain(
      "- A single payment to make → a task with its due day in the task app.",
    );
  });

  test("each step of an open case that is for the person has a mirror task when the task app chooses (#1147, #1404)", () => {
    const cases = vaultTemplateFiles(answers)["Life/Cases/AGENTS.md"] ?? "";
    expect(cases).toContain(
      "**When the task app chooses what to do,** each step without `done-on` and without `waiting-for` has a mirror task in it.",
    );
    // A title can change, and two steps can have similar titles, so the step keeps the task's reference (#1147).
    expect(cases).toContain("  - `task` is the reference of the step's mirror task in the task app");
    expect(cases).toContain("Write `task` in the same change that creates the task.");
    expect(cases).toContain("Find the task by its `task` reference");
    expect(cases).not.toContain("holds no link to a task");
    // A step written before the person answers would never get its task.
    expect(cases).toContain('When it says "not set", ask the person before you write a step.');
    expect(cases).toContain("When the person changes the answer to the task app, create the tasks of each open case.");
    // With a plain list app or none, nothing changes for the steps.
    expect(cases).toContain("Otherwise, the steps live only in the case file.");
    expect(cases).toContain("The title names the case and the step");
    expect(cases).toContain(
      "The description holds only the step, plus at most one line about the case and the path of the case.",
    );
    // The app proposes a step only when it is ready, also after a step that has a watch and no task.
    expect(cases).toContain("The task depends on the task of each earlier step that it needs");
    expect(cases).toContain(
      "Create the task of a step only when each earlier step that it needs is done or has a task.",
    );
    expect(cases).toContain("`due-by` is the deadline of the task.");
    expect(cases).toContain("The case file is the source of truth.");
    expect(cases).toContain("Complete the task when the step gets `done-on`.");
    expect(cases).toContain("When the case closes, complete or delete each task that is still open.");
    // The old rules forbade a task for a step (#1093 kept them).
    expect(cases).not.toContain("A step never does.");
    expect(cases).not.toContain("or the task app.");
    expect(cases).toContain("Never copy a step into the calendar as an event.");
  });

  test("a case's due days reach the person through due-soon, and a step that waits for someone gets a watch (#1404)", () => {
    const cases = vaultTemplateFiles(answers)["Life/Cases/AGENTS.md"] ?? "";
    expect(cases).not.toContain("**A due day gets a dated reminder:**");
    expect(cases).toContain("**A due day reaches the person through Eva's `due-soon` schedule:**");
    expect(cases).toContain("Never put a due day of a case in the reminder app. There are two exceptions:");
    expect(cases).toContain("**A step with `waiting-for` gets a watch, not a task or a reminder.**");
    // The step keeps the id of its watch, as it keeps the reference of its task.
    expect(cases).toContain("watch: bumper-claim-insurer }");
    expect(cases).toContain("A step can have five more keys:");
    expect(cases).toContain("  - `watch` is the id of the schedule that watches a step with `waiting-for`");
    // A daily watch costs one model turn: a far chase day gets a weekly one.
    expect(cases).toContain("the watch looks for the reply once a day, and stays quiet.");
    expect(cases).toContain(
      "When `due-by` is more than 30 days away, such as for a blocked step, the watch looks once a week.",
    );
    // A reply that Eva cannot read gets one free message, and a moved chase day moves the watch.
    expect(cases).toContain("the watch is one message on the `due-by` day. It asks the person");
    expect(cases).toContain("When `due-by` moves, change the watch: its last day and the day in its prompt.");
    expect(cases).toContain(
      "When the step gets `done-on`, loses `waiting-for`, or the case closes, turn its watch off.",
    );
    // After the wait, the next step for the person gets its mirror task.
    expect(cases).toContain("When such a step becomes the current step, create its watch");
    expect(cases).toContain("or its watch when it has `waiting-for`.");
    expect(cases).toContain(
      "When the schedule cannot be written, put a reminder on the `due-by` day in the reminder app instead",
    );
  });

  test("a period files its records by topic and keeps the work of a short job (#949)", () => {
    const periods = vaultTemplateFiles(answers)["Life/Periods/AGENTS.md"] ?? "";
    expect(periods).toContain("`Documents/<topic>/`");
    expect(periods).toContain("`Documents/Payslips/`");
    expect(periods).toContain("`2025-01-15 Employment Contract.pdf`");
    expect(periods).toContain("Never put an ID number in a file name.");
    expect(periods).toContain("`Work/`");
    expect(periods).toContain("`## Documents` and `## Work files`");
  });

  test("every vault migration leaves each file of a new vault as the template wrote it (#772)", () => {
    const files = vaultTemplateFiles(answers);
    const vault = join(folder, "migrated");
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(vault, path)), { recursive: true });
      writeFileSync(join(vault, path), text);
    }
    const run = runMigrations({
      store: "vault",
      migrations,
      paths: homePaths(join(folder, "home")),
      vaultPath: vault,
      version: "1.0.0",
      now: () => new Date("2026-11-03T08:00:00.000Z"),
    });
    expect(run.kind).toBe("done");
    for (const [path, text] of Object.entries(files)) {
      // The runner writes its own record.
      if (path === ".eva/migrations.json") continue;
      expect([path, readFileSync(join(vault, path), "utf-8")]).toEqual([path, text]);
    }
  });

  test("a new vault records the newest structure version (#772)", () => {
    expect(JSON.parse(vaultTemplateFiles(answers)[".eva/vault-structure.json"] ?? "")).toEqual({
      version: newestStructureVersion,
    });
  });

  test("the agent map names the language that the person chose for notes", () => {
    const map = vaultTemplateFiles(answers)["AGENTS.md"] ?? "";
    expect(map).toContain("**Write all notes in Spanish,**");
    expect(map).not.toContain("{{");
  });

  test("each folder that setup describes is in the agent map and in the new vault", () => {
    const files = vaultTemplateFiles(answers);
    const map = files["AGENTS.md"] ?? "";
    for (const { path, purpose } of vaultFolders) {
      expect(map).toContain(`\`${path}/`);
      expect(purpose).not.toBe("");
      expect(Object.keys(files).some((file) => file.startsWith(`${path}/`))).toBe(true);
    }
  });

  test("a new vault is a git repository with one commit, even with no git identity", async () => {
    const vault = join(folder, "vault");
    await createVaultFromTemplate({
      folder: vault,
      answers,
      key: await testKey(),
      runner: systemProcessRunner,
      environment,
    });
    expect(readFileSync(join(vault, "Life", "About me.md"), "utf8")).toContain("Alex");
    expect(git(vault, "log", "--format=%an %s")).toBe("Eva Start the vault from Eva's template");
    expect(git(vault, "status", "--porcelain")).toBe("");
    expect(git(vault, "branch", "--show-current")).toBe("main");
  });

  test("a folder that already holds files is refused", async () => {
    mkdirSync(join(folder, "used"));
    writeFileSync(join(folder, "used", "note.md"), "mine");
    let caught: unknown;
    try {
      await createVaultFromTemplate({
        folder: join(folder, "used"),
        answers,
        key: await testKey(),
        runner: systemProcessRunner,
        environment,
      });
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "vault_not_found")).toBe(true);
  });

  test("a failed git step is an error that names the step", async () => {
    const failing: ProcessRunner = { run: () => Promise.resolve({ exitCode: 128, stdout: "", stderr: "no git here" }) };
    const failure = await createVaultFromTemplate({
      folder: join(folder, "other"),
      answers,
      key: await testKey(),
      runner: failing,
      environment,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(String(failure)).toContain("git init -q -b main failed: no git here");
  });
});
