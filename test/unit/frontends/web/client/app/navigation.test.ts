import { describe, expect, test } from "bun:test";
import {
  addressOf,
  assistantChatAddressOf,
  assistantChatIdOf,
  chatsTapAgain,
  currentNavButton,
  currentPageName,
  destinations,
  destinationOf,
  evaWorkAddressOf,
  evaWorkReferenceOf,
  evaWorkThingOf,
  thingsAddressOf,
  thingsPlaceOf,
  homeAddress,
  homePage,
  linkedChatIdOf,
  navBadges,
  newChatPageId,
  notificationCenter,
  projectAddressOf,
  chatAddressOf,
  projectRouteOf,
  type ProjectRoute,
} from "../../../../../../src/frontends/web/client/app/navigation.ts";

describe("destinationOf", () => {
  test("each destination opens from its own address", () => {
    for (const destination of destinations) expect(destinationOf(addressOf(destination.id))).toBe(destination.id);
  });

  test("the old address of the Objects page opens Inventory (#940)", () => {
    expect(destinationOf("#/objects")).toBe("inventory");
    expect(destinationOf("#/objects/Car%20-%20Example")).toBe("inventory");
  });

  test("the old address of the Schedules page opens Eva's work (#1417)", () => {
    expect(destinationOf("#/schedules")).toBe("eva-work");
    expect(destinationOf("#/schedules/morning")).toBe("eva-work");
    expect(destinationOf("#/schedules/morning/edit")).toBe("eva-work");
  });

  test("an empty or unknown address opens Chats", () => {
    expect(destinationOf("")).toBe("chats");
    expect(destinationOf("#")).toBe("chats");
    expect(destinationOf("#/nothing-here")).toBe("chats");
  });

  test("the visor's notification center has its own address (#566)", () => {
    expect(destinationOf(addressOf("notifications"))).toBe("notifications");
    expect(addressOf("notifications")).toBe("#/notifications");
  });

  test("a Settings section address opens Settings", () => {
    expect(destinationOf("#/settings/remote-access")).toBe("settings");
  });

  test("the address of one Life entity opens its page", () => {
    expect(destinationOf("#/cases/some%20id")).toBe("cases");
    expect(destinationOf("#/pets/example-cat")).toBe("pets");
  });

  test("a name that only starts like a destination does not open it", () => {
    expect(destinationOf("#/settingsx")).toBe("chats");
  });

  test("a chat link has no destination of its own: its chat decides", () => {
    expect(destinationOf("#/chat/abc")).toBeNull();
  });
});

describe("addressOf", () => {
  test("each destination has an address under #/", () => {
    expect(destinations.map((destination) => addressOf(destination.id))).toEqual([
      "#/chats",
      "#/projects",
      "#/files",
      "#/things",
      "#/eva-work",
      "#/cases",
      "#/people",
      "#/inventory",
      "#/pets",
      "#/periods",
      "#/settings",
    ]);
  });

  test("Things has the to-do icon, not the clipboard of the saved prompts (#1569)", () => {
    expect(destinations.find((destination) => destination.id === "things")?.icon).toBe("todo");
  });

  test("each Life page has a plain name and its own icon", () => {
    const life = destinations.filter((destination) =>
      ["cases", "people", "inventory", "pets", "periods"].includes(destination.id),
    );
    expect(life.map((destination) => destination.label)).toEqual(["Cases", "People", "Inventory", "Pets", "Periods"]);
    expect(new Set(destinations.map((destination) => destination.icon)).size).toBe(destinations.length);
  });
});

describe("linkedChatIdOf", () => {
  test("reads the chat id of a #/chat/<id> link", () => {
    expect(linkedChatIdOf("#/chat/abc%20def")).toBe("abc def");
  });

  test("is null for any other address", () => {
    expect(linkedChatIdOf("#/chats")).toBeNull();
    expect(linkedChatIdOf("#/chat/")).toBeNull();
    expect(linkedChatIdOf("#/chat/a/b")).toBeNull();
  });
});

describe("chatsTapAgain", () => {
  test("a phone shows the hidden chat list", () => {
    expect(chatsTapAgain(true)).toBe("show-list");
  });

  test("a computer always shows the list, so it opens a new chat", () => {
    expect(chatsTapAgain(false)).toBe("new-chat");
  });
});

describe("assistantChatIdOf and assistantChatAddressOf", () => {
  test("a chat of Chats has an address that reads back", () => {
    expect(assistantChatAddressOf("abc def")).toBe("#/chats/abc%20def");
    expect(assistantChatIdOf("#/chats/abc%20def")).toBe("abc def");
  });

  test("Chats with no chat named opens the newest chat", () => {
    expect(assistantChatAddressOf(null)).toBe("#/chats");
    expect(assistantChatIdOf("#/chats")).toBeNull();
    expect(assistantChatIdOf("#/chat/abc")).toBeNull();
  });

  test("the New chat page has an address of Chats, so Back and a reload keep it", () => {
    expect(assistantChatAddressOf(newChatPageId)).toBe("#/chats/new");
    expect(assistantChatIdOf("#/chats/new")).toBe(newChatPageId);
    expect(destinationOf("#/chats/new")).toBe("chats");
  });

  test("a chat address opens Chats", () => {
    expect(destinationOf("#/chats/abc")).toBe("chats");
  });
});

describe("projectRouteOf and projectAddressOf", () => {
  const routes: ProjectRoute[] = [
    { kind: "list" },
    { kind: "stats" },
    { kind: "project", projectId: "2025-03-02-1015-example-app" },
    { kind: "details", projectId: "2025-03-02-1015-example-app" },
    { kind: "setup", projectId: "2025-03-02-1015-example-app" },
    { kind: "chat", projectId: "2025-03-02-1015-example-app", chatId: "a b" },
  ];

  test("each page of Projects has an address that reads back", () => {
    for (const route of routes) expect(projectRouteOf(projectAddressOf(route))).toEqual(route);
  });

  test("the addresses nest, so a chat's address starts with its project's", () => {
    expect(routes.map(projectAddressOf)).toEqual([
      "#/projects",
      "#/projects/stats",
      "#/projects/2025-03-02-1015-example-app",
      "#/projects/2025-03-02-1015-example-app/details",
      "#/projects/2025-03-02-1015-example-app/setup",
      "#/projects/2025-03-02-1015-example-app/chat/a%20b",
    ]);
  });

  test("an unknown page of a project opens the list", () => {
    expect(projectRouteOf("#/projects/p/other")).toEqual({ kind: "list" });
    expect(projectRouteOf("#/chats")).toEqual({ kind: "list" });
  });

  test("each page opens Projects", () => {
    for (const route of routes) expect(destinationOf(projectAddressOf(route))).toBe("projects");
  });
});

describe("navBadges", () => {
  const none = { approvals: 0, setupMissing: 0, unreadChats: 0, unreadProjectChats: 0 };

  test("shows nothing when nothing waits", () => {
    expect(navBadges(none)).toEqual({});
  });

  test("counts the unread chats on Chats and on Projects (#614)", () => {
    expect(navBadges({ ...none, unreadChats: 2, unreadProjectChats: 1 })).toEqual({
      chats: { count: 2, words: "unread chats", tone: "news" },
      projects: { count: 1, words: "unread chat", tone: "news" },
    });
  });

  test("a waiting approval wins on Chats, and its words still name the unread chats", () => {
    expect(navBadges({ ...none, approvals: 1, unreadChats: 3, setupMissing: 2 })).toEqual({
      chats: { count: 1, words: "approval waits, 3 unread chats", tone: "warn" },
      settings: { count: 2, words: "to set up", tone: "warn" },
    });
  });
});

describe("homeAddress and currentNavButton (#761, #1037)", () => {
  test("the visor's home page has its own address, apart from the New chat page", () => {
    expect(homeAddress).toBe(addressOf(homePage));
    expect(homeAddress).toBe("#/home");
    expect(destinationOf(homeAddress)).toBe(homePage);
    expect(homeAddress).not.toBe(assistantChatAddressOf(newChatPageId));
  });

  test("on the home page, the visor is the current button", () => {
    expect(currentNavButton(homePage)).toBe("visor");
  });

  test("the New chat page belongs to Chats, not to the visor", () => {
    expect(currentNavButton("chats")).toBe("chats");
  });

  test("a page whose entry the navigation hides has no current button (#911)", () => {
    expect(currentNavButton("cases", ["chats", "projects"])).toBeNull();
    expect(currentNavButton("cases", ["chats", "cases"])).toBe("cases");
    // The home page belongs to the visor, which always shows.
    expect(currentNavButton(homePage, [])).toBe("visor");
  });

  test("another page keeps its own button current", () => {
    expect(currentNavButton("settings")).toBe("settings");
  });

  test("the notification center has no button: the bell of the home page opens it", () => {
    expect(currentNavButton(notificationCenter)).toBeNull();
  });
});

describe("evaWorkThingOf and evaWorkAddressOf (#1417)", () => {
  test("a Thing of Eva's work has its own address, so Back goes to the list", () => {
    expect(evaWorkAddressOf("morning walk")).toBe("#/eva-work/morning%20walk");
    expect(evaWorkThingOf("#/eva-work/morning%20walk")).toBe("morning walk");
    expect(evaWorkAddressOf(null)).toBe("#/eva-work");
    expect(evaWorkThingOf("#/eva-work")).toBeNull();
    expect(destinationOf(evaWorkAddressOf("morning"))).toBe("eva-work");
  });

  test("a path of a Thing goes in one part of the address", () => {
    const path = ".eva/Things/Morning walk.thing.md";
    expect(evaWorkThingOf(evaWorkAddressOf(path))).toBe(path);
  });

  test("a file with no id goes by its path, because its first change gives it a real id", () => {
    const path = ".eva/Things/Morning walk.thing.md";
    expect(evaWorkReferenceOf({ id: `path:${path}`, path })).toBe(path);
    expect(evaWorkReferenceOf({ id: "0f0e", path })).toBe("0f0e");
  });

  test("a converted schedule keeps its id, so its old page and edit page open the Thing", () => {
    expect(evaWorkThingOf("#/schedules/morning%20walk")).toBe("morning walk");
    expect(evaWorkThingOf("#/schedules/morning%20walk/edit")).toBe("morning walk");
    expect(evaWorkThingOf("#/schedules")).toBeNull();
  });

  test("any other address names no Thing", () => {
    expect(evaWorkThingOf("#/projects/morning")).toBeNull();
    expect(evaWorkThingOf("#/eva-work/morning/more")).toBeNull();
    expect(evaWorkThingOf("#/schedules/morning/more")).toBeNull();
  });
});

describe("a broken address, such as a link that a message cut", () => {
  test("opens the page above it, and never throws", () => {
    expect(linkedChatIdOf("#/chat/%E0")).toBeNull();
    expect(assistantChatIdOf("#/chats/%E0")).toBeNull();
    expect(evaWorkThingOf("#/eva-work/Projects%2")).toBeNull();
    expect(projectRouteOf("#/projects/caf%C3")).toEqual({ kind: "list" });
    expect(projectRouteOf("#/projects/caf%C3/details")).toEqual({ kind: "list" });
    expect(projectRouteOf("#/projects/example-app/chat/%E0")).toEqual({ kind: "project", projectId: "example-app" });
  });
});

describe("currentPageName", () => {
  test("gives the current name of a renamed page or Life kind, and any other name as it is", () => {
    expect(currentPageName("schedules")).toBe("eva-work");
    expect(currentPageName("objects")).toBe("inventory");
    expect(currentPageName("files")).toBe("files");
  });
});

describe("chatAddressOf (#935)", () => {
  test("an Assistant chat opens in Chats", () => {
    expect(chatAddressOf({ id: "a b", projectId: null })).toBe("#/chats/a%20b");
  });

  test("a Project chat opens in its project", () => {
    expect(projectRouteOf(chatAddressOf({ id: "c1", projectId: "2026-01-01-0000-example-app" }))).toEqual({
      kind: "chat",
      projectId: "2026-01-01-0000-example-app",
      chatId: "c1",
    });
  });
});

describe("thingsPlaceOf and thingsAddressOf (#1440)", () => {
  test("the Things page can name one folder, so a project opens it with only its Things", () => {
    const folder = "Projects/2026-01-01-1000-example-app";
    expect(thingsAddressOf(null)).toBe("#/things");
    expect(thingsPlaceOf("#/things")).toBeNull();
    expect(thingsPlaceOf(thingsAddressOf(folder))).toBe(folder);
    expect(thingsPlaceOf("#/things/%E0%A4%A")).toBeNull();
    expect(destinationOf(thingsAddressOf(folder))).toBe("things");
  });
});
