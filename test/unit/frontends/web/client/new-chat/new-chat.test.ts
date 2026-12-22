import { describe, expect, test } from "bun:test";
import {
  factQuestion,
  greeting,
  greetingView,
  setupBlock,
  suggestions,
  cleanSuggestions,
  filledText,
  defaultChatSuggestions,
} from "../../../../../../src/frontends/web/client/new-chat/new-chat.ts";
import { stateFaces } from "../../../../../../src/frontends/web/client/visor/visor-faces.ts";
import { maxChatSuggestions } from "../../../../../../src/shared/chat-suggestions.ts";

describe("greeting", () => {
  test("follows the time of day", () => {
    expect(greeting(5)).toBe("Good morning.");
    expect(greeting(11)).toBe("Good morning.");
    expect(greeting(12)).toBe("Good afternoon.");
    expect(greeting(17)).toBe("Good afternoon.");
    expect(greeting(18)).toBe("Good evening.");
    expect(greeting(23)).toBe("Good evening.");
    expect(greeting(0)).toBe("Good evening.");
    expect(greeting(4)).toBe("Good evening.");
  });
});

describe("suggestions (#1231)", () => {
  test("with no saved list, show the 5 practical defaults (#1402)", () => {
    expect(suggestions(null)).toEqual(defaultChatSuggestions);
    expect(defaultChatSuggestions).toHaveLength(maxChatSuggestions);
    expect(defaultChatSuggestions).toEqual([
      "What should I do now?",
      "What do I have today?",
      "Let me tell you about something that happened",
      "Note this down: ",
      "What's pending?",
    ]);
  });

  test("a default that the person completes keeps its space in the message box (#1402)", () => {
    expect(filledText(undefined, null, "Note this down: ")).toBe("Note this down: ");
  });

  test("a saved list replaces the defaults, even an empty one", () => {
    expect(suggestions(["Plan my day"])).toEqual(["Plan my day"]);
    expect(suggestions([])).toEqual([]);
  });

  test("show at most 5", () => {
    expect(suggestions(["a", "b", "c", "d", "e", "f"])).toEqual(["a", "b", "c", "d", "e"]);
  });
});

describe("filledText", () => {
  test("puts the suggestion after the typed text, in its own paragraph", () => {
    expect(filledText(undefined, null, "Plan my week")).toBe("Plan my week");
    expect(filledText("Hello  ", null, "Plan my week")).toBe("Hello\n\nPlan my week");
  });

  test("keeps the summary that a new chat starts with when the person typed nothing yet (issue 522)", () => {
    expect(filledText(undefined, "The summary", "Plan my week")).toBe("The summary\n\nPlan my week");
    // The typed text replaced the summary, so the summary does not come back.
    expect(filledText("", "The summary", "Plan my week")).toBe("Plan my week");
  });
});

describe("cleanSuggestions", () => {
  test("trims each text and drops the empty ones", () => {
    expect(cleanSuggestions(["  Plan my day ", "", "  ", "What is next?"])).toEqual(["Plan my day", "What is next?"]);
  });
});

describe("setupBlock", () => {
  test("names the missing engine and opens its setup step", () => {
    expect(setupBlock("engine")).toEqual({
      sentence: "Eva needs an AI engine before she can answer.",
      action: "Set up an AI engine",
      composerLine: "Set up an AI engine to send a message.",
      address: "#/settings/setup/engine",
    });
  });

  test("names the missing vault and opens its setup step", () => {
    expect(setupBlock("vault")).toMatchObject({
      sentence: "Eva needs your vault before she can answer.",
      action: "Set up your vault",
      address: "#/settings/setup/vault",
    });
  });
});

describe("setupBlock after a new login", () => {
  test("asks for a restart, and opens the Restart card", () => {
    expect(setupBlock("restart")).toEqual({
      sentence: "Eva needs a restart before she can use the new login.",
      action: "Restart Eva",
      composerLine: "Restart Eva to send a message.",
      address: "#/settings/updates/restart",
    });
  });
});

describe("factQuestion", () => {
  test("asks for the most useful missing fact first", () => {
    expect(factQuestion(["birthDate", "region"])?.title).toBe("Hey Eva! I was born on…");
    expect(factQuestion(["region"])?.answer).toBe("text");
    expect(factQuestion(["somethingNew"])).toBeNull();
    expect(factQuestion([])).toBeNull();
  });

  test("puts the answer in a message that names the note and the skill", () => {
    const message = factQuestion(["birthDate"])?.message("1990-05-14") ?? "";
    expect(message).toContain("I was born on 1990-05-14");
    expect(message).toContain("About me note");
    expect(message).toContain("about-me skill");
  });

  test("asks Eva to save the home place with its region, and no hemisphere", () => {
    const message = factQuestion(["region"])?.message("Sydney, Australia") ?? "";
    expect(message).toContain("I live in Sydney, Australia");
    expect(message).toContain("home place with its region");
    expect(message).not.toContain("hemisphere");
  });
});

describe("greetingView (#1178)", () => {
  const fullMoon = { id: "fullMoon", greeting: "Full moon tonight.", line: "A good night to look up." } as const;
  const working = { face: stateFaces.projectWork, line: "I am working on 1 chat.", link: null } as const;

  test("at rest, EVE smiles and greets for the hour", () => {
    expect(greetingView(19, null, undefined)).toEqual({
      face: stateFaces.greeting,
      festive: null,
      title: "Good evening.",
      line: "How can I help today?",
      link: null,
    });
    expect(greetingView(19, null, { face: stateFaces.idle, line: null, link: null }).face).toBe(stateFaces.greeting);
  });

  test("a special day gives its eyes, its greeting and its line", () => {
    expect(greetingView(19, fullMoon, undefined)).toEqual({
      face: stateFaces.greeting,
      festive: "fullMoon",
      title: "Full moon tonight.",
      line: "A good night to look up.",
      link: null,
    });
  });

  test("a state of Eva shows its face and says it, also on a special day", () => {
    expect(greetingView(19, fullMoon, working)).toEqual({
      face: stateFaces.projectWork,
      festive: null,
      title: "Good evening.",
      line: "I am working on 1 chat.",
      link: null,
    });
  });
});

describe("greetingView link (#1315)", () => {
  test("a line about a problem keeps the link of its state, so a tap opens the notification center", () => {
    const problem = { face: stateFaces.broken, line: "1 problem needs you.", link: "notifications" } as const;
    expect(greetingView(9, null, problem)).toEqual({
      face: stateFaces.broken,
      festive: null,
      title: "Good morning.",
      line: "1 problem needs you.",
      link: "notifications",
    });
  });
});
