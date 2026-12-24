import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ModelAlias } from "../../../../src/shared/engine-port.ts";
import { scheduledRunNote } from "../../../../src/shared/scheduled-prompt.ts";
import {
  EvaWorkRunner,
  type EvaWorkEvent,
  type EvaWorkRunnerOptions,
} from "../../../../src/core/things/eva-work-runner.ts";
import { ThingsService } from "../../../../src/core/things/things-service.ts";

let vault: string;
let now: Date;
let chats: { name: string; model: ModelAlias | undefined; prompt: string; deliver: boolean | null }[];
/** The answer and the failure of each run, by the name of its Thing. */
let answers: Map<string, { text?: string; failure?: string | null; personWrote?: boolean; worked?: boolean }>;
let reports: { thingId: string; name: string; failure: string | null }[];
let events: EvaWorkEvent[];
let calendarPasses: number;
/** How many writes went through the lock seam. */
let lockedWrites: number;
let enabled: boolean;
let hub: boolean;
let intervalMinutes: number;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-work-runner-"));
  now = new Date("2026-12-20T09:00:00Z");
  chats = [];
  answers = new Map();
  reports = [];
  events = [];
  calendarPasses = 0;
  lockedWrites = 0;
  enabled = true;
  hub = true;
  intervalMinutes = 10;
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function put(path: string, text: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), text);
}

const evaThing = (name: string, header: string, body = `Do ${name}.`): void =>
  put(`.eva/Things/${name}.thing.md`, `---\n${header}\n---\n\n${body}\n`);

function things(): ThingsService {
  return new ThingsService({ vaultPath: vault, owner: "eva", clock: { now: () => now }, timeZone: () => "UTC" });
}

function runnerOptions(): EvaWorkRunnerOptions {
  return {
    things: things(),
    clock: { now: () => now },
    write: (work) => {
      lockedWrites++;
      return Promise.resolve(work());
    },
    isHub: () => hub,
    enabled: () => enabled,
    closeOldAlerts: () => undefined,
    intervalMinutes: () => intervalMinutes,
    calendarPass: () => {
      calendarPasses++;
      return Promise.resolve();
    },
    report: (thingId, name, failure) => reports.push({ thingId, name, failure }),
    chats: {
      createChat: (name, model) => {
        chats.push({ name, model, prompt: "", deliver: null });
        return `session-${String(chats.length)}`;
      },
      send: (sessionId, prompt) => {
        const chat = chatOf(sessionId);
        chat.prompt = prompt;
        return Promise.resolve(answers.get(chat.name)?.failure ?? null);
      },
      answerOf: (sessionId) => {
        const answer = answers.get(chatOf(sessionId).name);
        return {
          text: answer?.text ?? "All done.",
          personWrote: answer?.personWrote ?? false,
          worked: answer?.worked ?? true,
        };
      },
      endRun: (sessionId, deliver) => {
        chatOf(sessionId).deliver = deliver;
      },
    },
  };
}

function chatOf(sessionId: string): (typeof chats)[number] {
  const chat = chats[Number(sessionId.slice("session-".length)) - 1];
  if (chat === undefined) throw new Error(`No chat ${sessionId}`);
  return chat;
}

const ran = (): string[] => chats.map(({ name }) => name);
const later = (minutes: number): void => {
  now = new Date(now.getTime() + minutes * 60_000);
};

describe("a round", () => {
  test("it runs each ready Thing of Eva in the engine's order, and completes it", async () => {
    evaThing("Low", "id: low\nimportance: desirable");
    evaThing("High", "id: high\nimportance: critical");
    evaThing("Middle", "id: middle\nimportance: mandatory");
    evaThing("Tomorrow", "id: tomorrow\nstartDate: 2026-12-21T09:00:00Z");
    put("Life/Things/Person.thing.md", "---\nid: person\nimportance: critical\n---\n");

    await runner().tick();

    expect(ran()).toEqual(["High", "Middle", "Low"]);
    expect(chats[0]?.prompt).toBe(`Do High.\n\n${scheduledRunNote}`);
    expect(chats.map(({ deliver }) => deliver)).toEqual([true, true, true]);
    expect(
      things()
        .list()
        .things.map(({ thing }) => thing.id),
    ).toEqual(["tomorrow"]);
    expect(calendarPasses).toBe(1);
  });

  test("it runs nothing when no Thing is ready", async () => {
    evaThing("Tomorrow", "id: tomorrow\nstartDate: 2026-12-21T09:00:00Z");
    await runner().tick();
    expect(ran()).toEqual([]);
    expect(reports).toEqual([]);
  });

  test("a Thing that stays ready after its completion runs once in a round", async () => {
    evaThing("Always", "id: always\nrepetitions: 1\nrepetitionsUnit: anyTime");
    const work = runner();
    await work.tick();
    expect(ran()).toEqual(["Always"]);
    later(10);
    await work.tick();
    expect(ran()).toEqual(["Always", "Always"]);
  });

  test("the model of the Thing picks the model of its chat", async () => {
    evaThing("Strong", "id: strong\nimportance: critical\nmodel: opus");
    evaThing("Unknown", "id: unknown\nmodel: bigger");
    await runner().tick();
    expect(chats.map(({ model }) => model)).toEqual(["opus", undefined]);
  });
});

describe("a standard prompt", () => {
  test("the body is the whole prompt, and the key standard only marks where the text came from (#1442)", async () => {
    evaThing("Briefing", "id: morning\nimportance: critical\nstandard: morning-briefing", "My own briefing.");
    evaThing("Empty", "id: empty\nstandard: morning-briefing", "");
    await runner().tick();
    expect(chats.map(({ prompt }) => prompt)).toEqual([`My own briefing.\n\n${scheduledRunNote}`]);
    expect(reports).toContainEqual({
      thingId: "empty",
      name: "Empty",
      failure: "Its file has no prompt, no text and no file to send.",
    });
  });
});

describe("the interval", () => {
  test("a round runs once in each interval, and the interval is read at each tick", async () => {
    const work = runner();
    await work.tick();
    later(9);
    await work.tick();
    expect(calendarPasses).toBe(1);
    later(1);
    await work.tick();
    expect(calendarPasses).toBe(2);
    intervalMinutes = 30;
    later(10);
    await work.tick();
    expect(calendarPasses).toBe(2);
  });

  test("a tick that comes a little early still runs the round of a 1-minute interval", async () => {
    intervalMinutes = 1;
    const work = runner();
    await work.tick();
    now = new Date(now.getTime() + 59_990);
    await work.tick();
    expect(calendarPasses).toBe(2);
  });

  test("a clock that moves back does not stop the rounds", async () => {
    const work = runner();
    await work.tick();
    later(-60);
    await work.tick();
    expect(calendarPasses).toBe(2);
  });

  test("a Thing with a wait of 2 hours runs again only after 2 hours", async () => {
    evaThing("Check", "id: check\nrepetitions: 1\nrepetitionsUnit: anyTime\nwait: 2\nwaitUnit: hour");
    const work = runner();
    await work.tick();
    for (let minutes = 10; minutes < 120; minutes += 10) {
      later(10);
      await work.tick();
    }
    expect(ran()).toEqual(["Check"]);
    later(10);
    await work.tick();
    expect(ran()).toEqual(["Check", "Check"]);
  });
});

describe("a failed Thing", () => {
  test("it sends an alert, is not completed, and runs again in the next round", async () => {
    evaThing("Broken", "id: broken\nimportance: critical");
    evaThing("Fine", "id: fine");
    answers.set("Broken", { failure: "The engine stopped." });
    const work = runner();

    await work.tick();
    expect(ran()).toEqual(["Broken", "Fine"]);
    expect(reports).toEqual([
      { thingId: "broken", name: "Broken", failure: "The engine stopped." },
      { thingId: "fine", name: "Fine", failure: null },
    ]);
    expect(chats[0]?.deliver).toBe(true);
    expect(
      things()
        .list()
        .things.map(({ thing }) => thing.id),
    ).toEqual(["broken"]);

    answers.delete("Broken");
    later(10);
    await work.tick();
    expect(ran()).toEqual(["Broken", "Fine", "Broken"]);
    expect(reports.at(-1)).toEqual({ thingId: "broken", name: "Broken", failure: null });
    expect(things().list().things).toEqual([]);
  });

  test("a run that fails before it does anything leaves no chat at any try, and only its alert tells (#1551)", async () => {
    evaThing("Briefing", "id: briefing");
    answers.set("Briefing", { text: "", failure: "The login expired.", worked: false });
    const work = runner();
    await work.tick();
    later(10);
    await work.tick();
    expect(chats.map(({ deliver }) => deliver)).toEqual([false, false]);
    expect(events.map(({ kind }) => kind)).toEqual(["eva_work_fired", "eva_work_fired"]);
    expect(reports.map(({ failure }) => failure)).toEqual(["The login expired.", "The login expired."]);

    answers.delete("Briefing");
    later(10);
    await work.tick();
    expect(chats.at(-1)?.deliver).toBe(true);
    expect(events.at(-1)).toMatchObject({ kind: "eva_work_answered", text: "All done.", failure: null });
    expect(reports.at(-1)?.failure).toBeNull();
  });

  test("a new try does not send the fixed text and the file again, and the next run does (#1551)", async () => {
    evaThing(
      "Mail",
      "id: mail\ntext: The check starts.\nfile: Notes/plan.md\nrepetitions: 1\nrepetitionsUnit: anyTime\nwait: 1\nwaitUnit: hour",
    );
    answers.set("Mail", { text: "", failure: "The login expired.", worked: false });
    const work = runner();
    await work.tick();
    later(10);
    await work.tick();
    answers.delete("Mail");
    later(10);
    await work.tick();
    later(60);
    await work.tick();
    const fired = events.flatMap((event) => (event.kind === "eva_work_fired" ? [[event.text, event.file]] : []));
    expect(fired).toEqual([
      ["The check starts.", "Notes/plan.md"],
      [null, null],
      [null, null],
      ["The check starts.", "Notes/plan.md"],
    ]);
  });

  test("a new try sends a changed text at once, and the same text again after 12 hours (#1551)", async () => {
    evaThing("Mail", "id: mail\ntext: Old.");
    answers.set("Mail", { text: "", failure: "The login expired.", worked: false });
    const work = runner();
    await work.tick();
    evaThing("Mail", "id: mail\ntext: New.");
    later(10);
    await work.tick();
    later(11 * 60);
    await work.tick();
    later(60);
    await work.tick();
    expect(events.map((event) => event.text)).toEqual(["Old.", "New.", null, "New."]);
  });

  test("a failed run keeps its chat when the person wrote in it (#1551)", async () => {
    evaThing("Briefing", "id: briefing");
    answers.set("Briefing", { text: "", failure: "The login expired.", worked: false, personWrote: true });
    await runner().tick();
    expect(chats.map(({ deliver }) => deliver)).toEqual([true]);
    expect(events.at(-1)).toMatchObject({ kind: "eva_work_answered", failure: "The login expired." });
  });

  test("a Thing with no prompt fails with no chat", async () => {
    evaThing("Empty", "id: empty", "");
    await runner().tick();
    expect(ran()).toEqual([]);
    expect(reports).toEqual([
      { thingId: "empty", name: "Empty", failure: "Its file has no prompt, no text and no file to send." },
    ]);
    expect(things().get("empty").thing.completionDates).toEqual([]);
  });

  test("a chat that cannot start is a failure", async () => {
    evaThing("Thing", "id: thing");
    const work = new EvaWorkRunner({
      ...runnerOptions(),
      chats: {
        createChat: () => {
          throw new Error("No engine.");
        },
        send: () => Promise.resolve(null),
        answerOf: () => ({ text: "", personWrote: false, worked: false }),
        endRun: () => undefined,
      },
    });
    await work.tick();
    expect(reports).toEqual([{ thingId: "thing", name: "Thing", failure: "No engine." }]);
  });
});

describe("the answer", () => {
  test("[[quiet]] reaches nobody, and a person who wrote during the run gets the answer", async () => {
    evaThing("Quiet", "id: quiet\nimportance: critical");
    evaThing("Asked", "id: asked");
    answers.set("Quiet", { text: "Nothing new.\n[[quiet]]" });
    answers.set("Asked", { text: "Nothing new.\n[[quiet]]", personWrote: true });
    await runner().tick();
    expect(chats.map(({ deliver }) => deliver)).toEqual([false, true]);
  });

  test("[[done]] completes a Thing that repeats for good", async () => {
    evaThing("Watch", "id: watch\nrepetitions: 1\nrepetitionsUnit: day");
    answers.set("Watch", { text: "The answer came.\n[[done]]" });
    const work = runner();
    await work.tick();
    later(60 * 24 * 3);
    await work.tick();
    expect(ran()).toEqual(["Watch"]);
    expect(readFileSync(join(vault, ".eva/Things/Watch.thing.md"), "utf-8")).toContain("finishDate: ");
  });
});

describe("when the runner does not work", () => {
  test("turned off, a round still runs the calendar pass and runs no Thing", async () => {
    evaThing("Thing", "id: thing");
    enabled = false;
    await runner().tick();
    expect(calendarPasses).toBe(1);
    expect(ran()).toEqual([]);
  });

  test("on a satellite, it runs no Thing", async () => {
    evaThing("Thing", "id: thing");
    hub = false;
    await runner().tick();
    expect(ran()).toEqual([]);
  });

  test("a calendar pass that throws does not stop the Things", async () => {
    evaThing("Thing", "id: thing");
    const work = runner({ calendarPass: () => Promise.reject(new Error("Offline.")) });
    await work.tick();
    expect(ran()).toEqual(["Thing"]);
  });

  test("a tick during a round does nothing", async () => {
    let release = (): void => undefined;
    const work = new EvaWorkRunner({
      ...runnerOptions(),
      calendarPass: () => {
        calendarPasses++;
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    });
    const first = work.tick();
    later(20);
    await work.tick();
    release();
    await first;
    expect(calendarPasses).toBe(1);
  });
});

function runner(changes: Partial<EvaWorkRunnerOptions> = {}): EvaWorkRunner {
  const work = new EvaWorkRunner({ ...runnerOptions(), ...changes });
  work.subscribe((event) => {
    events.push(event);
  });
  return work;
}

describe("errors in a round", () => {
  test("a vault that Eva cannot read ends the round, and the next round tries again", async () => {
    evaThing("Thing", "id: thing");
    const service = things();
    let broken = true;
    const work = runner({
      things: Object.assign(Object.create(service) as ThingsService, {
        nextReady: (options?: { avoid?: readonly string[] }) => {
          if (broken) throw new Error("The disk is gone.");
          return service.nextReady(options);
        },
      }),
    });
    await work.tick();
    expect(ran()).toEqual([]);
    broken = false;
    later(10);
    await work.tick();
    expect(ran()).toEqual(["Thing"]);
  });

  test("a Thing whose start Eva cannot record does not run, sends an alert, and the round goes on", async () => {
    evaThing("First", "id: first\nimportance: critical");
    evaThing("Second", "id: second");
    const service = things();
    const work = runner({
      things: Object.assign(Object.create(service) as ThingsService, {
        complete: (reference: string, at?: Parameters<ThingsService["complete"]>[1]) => {
          if (reference === "first") throw new Error("The file is locked.");
          return service.complete(reference, at);
        },
      }),
    });
    await work.tick();
    expect(ran()).toEqual(["Second"]);
    expect(reports).toEqual([
      { thingId: "first", name: "First", failure: "Eva could not record its start: The file is locked." },
      { thingId: "second", name: "Second", failure: null },
    ]);
  });

  test("a chat that is gone after its run is a failure, and the round goes on", async () => {
    evaThing("First", "id: first\nimportance: critical");
    evaThing("Second", "id: second");
    const base = runnerOptions().chats;
    const work = runner({
      chats: {
        ...base,
        answerOf: (sessionId) => {
          if (chatOf(sessionId).name === "First") throw new Error("No session first.");
          return base.answerOf(sessionId);
        },
      },
    });
    await work.tick();
    expect(ran()).toEqual(["First", "Second"]);
    expect(chats.map(({ deliver }) => deliver)).toEqual([true, true]);
    expect(reports).toEqual([
      { thingId: "first", name: "First", failure: "Eva could not read the answer of its chat: No session first." },
      { thingId: "second", name: "Second", failure: null },
    ]);
    expect(things().get("first").thing.completionDates).toEqual([]);
  });

  test("an end of the run that throws is a failure, and the round goes on", async () => {
    evaThing("First", "id: first\nimportance: critical");
    evaThing("Second", "id: second");
    const base = runnerOptions().chats;
    const work = runner({
      chats: {
        ...base,
        endRun: (sessionId, deliver) => {
          if (chatOf(sessionId).name === "First") throw new Error("No session first.");
          base.endRun(sessionId, deliver);
        },
      },
    });
    await work.tick();
    expect(ran()).toEqual(["First", "Second"]);
    expect(reports.map(({ thingId, failure }) => [thingId, failure])).toEqual([
      ["first", "Its run stopped: No session first."],
      ["second", null],
    ]);
  });

  test("a report that throws does not stop the round", async () => {
    evaThing("First", "id: first\nimportance: critical");
    evaThing("Second", "id: second");
    const work = runner({
      report: () => {
        throw new Error("No alerts.");
      },
    });
    await work.tick();
    expect(ran()).toEqual(["First", "Second"]);
  });
});

describe("the writes of a round", () => {
  test("the id and the completion of a Thing go through the vault lock", async () => {
    evaThing("No id", "importance: critical");
    await runner().tick();
    expect(ran()).toEqual(["No id"]);
    // One write for the real id, one for the completion.
    expect(lockedWrites).toBe(2);
    expect(things().list({ includeFinished: true }).things[0]?.storedId).toBe(true);
  });

  test("a run that deletes its own Thing leaves no alert, and the round goes on", async () => {
    evaThing("Gone", "id: gone\nimportance: critical");
    evaThing("Next", "id: next");
    const work = runner({
      chats: {
        ...runnerOptions().chats,
        send: (sessionId, prompt) => {
          rmSync(join(vault, ".eva/Things/Gone.thing.md"), { force: true });
          return runnerOptions().chats.send(sessionId, prompt);
        },
      },
    });
    await work.tick();
    expect(reports.map(({ thingId, failure }) => [thingId, failure])).toEqual([
      ["gone", null],
      ["next", null],
    ]);
  });

  test("a Thing whose file Eva cannot prepare sends an alert, and the next Thing still runs", async () => {
    evaThing("Locked", "importance: critical");
    evaThing("Next", "id: next");
    const work = runner({
      write: (work) => {
        lockedWrites++;
        // The first write is the id of the Thing with no id.
        return lockedWrites === 1 ? Promise.reject(new Error("The vault is read-only.")) : Promise.resolve(work());
      },
    });
    await work.tick();
    expect(ran()).toEqual(["Next"]);
    expect(reports).toEqual([
      {
        thingId: "path:.eva/Things/Locked.thing.md",
        name: "Locked",
        failure: "Eva could not prepare its file: The vault is read-only.",
      },
      { thingId: "next", name: "Next", failure: null },
    ]);
  });
});

describe("the checks of each Thing", () => {
  test("a runner turned off during a round runs no more Things", async () => {
    evaThing("First", "id: first\nimportance: critical");
    evaThing("Second", "id: second");
    const work = runner({
      chats: {
        ...runnerOptions().chats,
        send: (sessionId, prompt) => {
          enabled = false;
          return runnerOptions().chats.send(sessionId, prompt);
        },
      },
    });
    await work.tick();
    expect(ran()).toEqual(["First"]);
  });

  test("the alert of a Thing with no id yet clears when it runs later with its real id", async () => {
    evaThing("Locked", "");
    let locked = true;
    const work = runner({
      write: (work) =>
        locked && lockedWrites++ === 0 ? Promise.reject(new Error("The vault is busy.")) : Promise.resolve(work()),
    });
    await work.tick();
    locked = false;
    later(10);
    await work.tick();
    const pathKey = "path:.eva/Things/Locked.thing.md";
    expect(reports.filter(({ thingId }) => thingId === pathKey).map(({ failure }) => failure)).toEqual([
      "Eva could not prepare its file: The vault is busy.",
      null,
    ]);
  });
});

describe("a Thing that is turned off (#1417)", () => {
  test("it never runs, and the next ready Thing still runs", async () => {
    evaThing("Off", "id: off\nimportance: critical\nenabled: false");
    evaThing("On", "id: on");
    evaThing("Said on", "id: said-on\nenabled: true");
    await runner().tick();
    expect(ran()).toEqual(["On", "Said on"]);
    expect(reports.map(({ thingId }) => thingId)).toEqual(["on", "said-on"]);
    expect(things().get("off").thing.completionDates).toEqual([]);
  });
});

describe("the fixed steps of a Thing (#1417)", () => {
  test("a Thing with a text and a file but no body sends them with no chat, and is completed", async () => {
    evaThing("Reminder", "id: reminder\ntext: Drink water.\nfile: Notes/plan.md", "");
    await runner().tick();
    expect(ran()).toEqual([]);
    expect(events).toEqual([
      {
        kind: "eva_work_fired",
        thingId: "reminder",
        name: "Reminder",
        text: "Drink water.",
        file: "Notes/plan.md",
        sessionId: null,
      },
    ]);
    expect(reports).toEqual([{ thingId: "reminder", name: "Reminder", failure: null }]);
    expect(things().get("reminder").thing.completionDates.length).toBe(1);
  });

  test("a Thing with a text and a body sends the text, then runs the body in its chat", async () => {
    evaThing("Mail", "id: mail\ntext: The mail check starts.");
    answers.set("Mail", { text: "Two new mails." });
    await runner().tick();
    expect(ran()).toEqual(["Mail"]);
    expect(events).toEqual([
      {
        kind: "eva_work_fired",
        thingId: "mail",
        name: "Mail",
        text: "The mail check starts.",
        file: null,
        sessionId: "session-1",
      },
      {
        kind: "eva_work_answered",
        thingId: "mail",
        name: "Mail",
        sessionId: "session-1",
        text: "Two new mails.",
        failure: null,
      },
    ]);
  });

  test("a text or a file that is no text counts as none", async () => {
    evaThing("Odd", "id: odd\ntext: 5\nfile: [a, b]", "");
    await runner().tick();
    expect(reports).toEqual([
      { thingId: "odd", name: "Odd", failure: "Its file has no prompt, no text and no file to send." },
    ]);
  });
});

describe("the events of a run (#1417)", () => {
  test("the fired event comes before the prompt, and a front end can wait for it", async () => {
    evaThing("Mail", "id: mail");
    const order: string[] = [];
    const base = runnerOptions().chats;
    const withOrder = runner({
      chats: {
        ...base,
        send: (sessionId, prompt) => {
          order.push("send");
          return base.send(sessionId, prompt);
        },
      },
    });
    withOrder.subscribe(async (event) => {
      await Promise.resolve();
      order.push(event.kind);
    });
    await withOrder.tick();
    expect(order).toEqual(["eva_work_fired", "send", "eva_work_answered"]);
  });

  test("a quiet run tells nobody, and a failed run always tells", async () => {
    evaThing("Quiet", "id: quiet\nimportance: critical");
    evaThing("Broken", "id: broken");
    answers.set("Quiet", { text: "Nothing new.\n[[quiet]]" });
    answers.set("Broken", { text: "Half an answer.", failure: "The engine stopped." });
    await runner().tick();
    expect(events.map((event) => [event.kind, event.thingId])).toEqual([
      ["eva_work_fired", "quiet"],
      ["eva_work_fired", "broken"],
      ["eva_work_answered", "broken"],
    ]);
    expect(events.at(-1)).toMatchObject({ text: "Half an answer.", failure: "The engine stopped." });
  });

  test("a listener that throws stops no other, and no run", async () => {
    evaThing("Mail", "id: mail");
    const work = runner();
    work.subscribe(() => {
      throw new Error("Telegram is down.");
    });
    const heard: string[] = [];
    work.subscribe((event) => {
      heard.push(event.kind);
    });
    await work.tick();
    expect(heard).toEqual(["eva_work_fired", "eva_work_answered"]);
    expect(reports).toEqual([{ thingId: "mail", name: "Mail", failure: null }]);
  });

  test("a listener that unsubscribes hears no more", async () => {
    evaThing("Mail", "id: mail");
    const work = runner();
    const heard: string[] = [];
    const stop = work.subscribe((event) => {
      heard.push(event.kind);
    });
    stop();
    await work.tick();
    expect(heard).toEqual([]);
  });
});

describe("the completion of a run (#1417)", () => {
  test("it is the moment the run started, so a long run does not move the next one", async () => {
    evaThing("Hourly", "id: hourly\nrepetitions: 1\nrepetitionsUnit: anyTime\nwait: 55\nwaitUnit: minute");
    const started = now;
    const base = runnerOptions().chats;
    await runner({
      chats: {
        ...base,
        send: (sessionId, prompt) => {
          later(20);
          return base.send(sessionId, prompt);
        },
      },
    }).tick();
    expect(
      things()
        .get("hourly")
        .thing.completionDates.map((date) => date.microsecondsSinceEpoch / 1000),
    ).toEqual([started.getTime()]);
  });

  test("it is written before the run, so Eva that stops during a run does not run it twice", async () => {
    evaThing("Daily", "id: daily\nrepetitions: 1\nrepetitionsUnit: anyTime\nwait: 22\nwaitUnit: hour");
    const started = now;
    const base = runnerOptions().chats;
    const seen = await new Promise<number[]>((resolve) => {
      void runner({
        chats: {
          ...base,
          send: () => {
            resolve(
              things()
                .get("daily")
                .thing.completionDates.map((date) => date.microsecondsSinceEpoch / 1000),
            );
            // Eva stops here: the run never ends.
            return new Promise<string | null>(() => undefined);
          },
        },
      }).tick();
    });
    expect(seen).toEqual([started.getTime()]);
    // Eva starts again: a fresh runner finds nothing to do.
    later(10);
    await runner().tick();
    expect(ran()).toEqual(["Daily"]);
  });

  test("a failed run takes its completion back", async () => {
    evaThing("Broken", "id: broken\nrepetitions: 1\nrepetitionsUnit: anyTime\nwait: 22\nwaitUnit: hour");
    answers.set("Broken", { failure: "The engine stopped." });
    // A zone other than UTC: the file holds the completion in it.
    const zoned = new ThingsService({
      vaultPath: vault,
      owner: "eva",
      clock: { now: () => now },
      timeZone: () => "Europe/Madrid",
    });
    await runner({ things: zoned }).tick();
    expect(things().get("broken").thing.completionDates).toEqual([]);
    expect(reports).toEqual([{ thingId: "broken", name: "Broken", failure: "The engine stopped." }]);
  });

  test("a failed run takes its completion back also when the time zone changes during the run", async () => {
    evaThing("Broken", "id: broken\nrepetitions: 1\nrepetitionsUnit: anyTime\nwait: 22\nwaitUnit: hour");
    let zone = "UTC";
    const zoned = new ThingsService({
      vaultPath: vault,
      owner: "eva",
      clock: { now: () => now },
      timeZone: () => zone,
    });
    const options = runnerOptions();
    await new EvaWorkRunner({
      ...options,
      things: zoned,
      chats: {
        ...options.chats,
        send: () => {
          // The person picks another zone in Settings while the run goes on.
          zone = "Europe/Madrid";
          return Promise.resolve("The engine stopped.");
        },
      },
    }).tick();
    expect(things().get("broken").thing.completionDates).toEqual([]);
    expect(reports).toEqual([{ thingId: "broken", name: "Broken", failure: "The engine stopped." }]);
  });

  test("a [[done]] run counts once in the completions", async () => {
    evaThing("Watch", "id: watch\nrepetitions: 1\nrepetitionsUnit: day");
    answers.set("Watch", { text: "The answer came.\n[[done]]" });
    await runner().tick();
    expect(things().get("watch").thing.completionDates).toHaveLength(1);
  });

  test("a failed run whose completion Eva cannot take back says so in its alert", async () => {
    evaThing("Broken", "id: broken");
    answers.set("Broken", { failure: "The engine stopped." });
    const service = things();
    await runner({
      things: Object.assign(Object.create(service) as ThingsService, {
        removeCompletion: () => {
          throw new Error("The file is locked.");
        },
      }),
    }).tick();
    expect(reports).toEqual([
      {
        thingId: "broken",
        name: "Broken",
        failure:
          "The engine stopped. Eva could not take back its completion, so it waits for its next time: The file is locked.",
      },
    ]);
  });

  test("a failed run that deleted its own Thing says only its failure", async () => {
    evaThing("Gone", "id: gone");
    answers.set("Gone", { failure: "The engine stopped." });
    const base = runnerOptions().chats;
    await runner({
      chats: {
        ...base,
        send: (sessionId, prompt) => {
          rmSync(join(vault, ".eva/Things/Gone.thing.md"), { force: true });
          return base.send(sessionId, prompt);
        },
      },
    }).tick();
    expect(reports).toEqual([{ thingId: "gone", name: "Gone", failure: "The engine stopped." }]);
  });

  test("while a Thing runs, the runner says so", async () => {
    evaThing("Mail", "id: mail");
    const seen: boolean[] = [];
    const base = runnerOptions().chats;
    const work: EvaWorkRunner = runner({
      chats: {
        ...base,
        createChat: (name, model) => {
          seen.push(work.isRunningThing());
          return base.createChat(name, model);
        },
      },
    });
    seen.push(work.isRunningThing());
    await work.tick();
    seen.push(work.isRunningThing());
    expect(seen).toEqual([false, true, false]);
  });
});
