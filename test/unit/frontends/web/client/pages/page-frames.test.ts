import { describe, expect, test } from "bun:test";
import {
  afterLoad,
  answerPages,
  fileNote,
  keptWords,
  pinnedLayout,
  placeChoices,
  pinnedMinWidth,
  maxPageTries,
  pageFailedNote,
  pageLabel,
  pageName,
  pageLinkOf,
  pageNote,
  savedNotice,
  startPlace,
  tellEvaText,
  withPickedPlace,
} from "../../../../../../src/frontends/web/client/pages/page-frames.ts";

describe("answerPages (#1129)", () => {
  test("lists each page of the whole answer once, and no file to send", () => {
    const answer =
      "A chart.\n[[show: .eva/scratch/week.html]]\n\nAgain.\n[[show: .eva/scratch/week.html]]\n[[attach: Notes/a.md]]";
    expect(answerPages(answer)).toEqual([".eva/scratch/week.html"]);
  });

  test("gives no page for a marker in a code fence", () => {
    expect(answerPages("```\n[[show: a.html]]\n```")).toEqual([]);
  });
});

describe("pageName", () => {
  test("names a page by its file, without the extension", () => {
    expect(pageName(".eva/scratch/steps-this-week.html")).toBe("steps-this-week");
    expect(pageName(".eva\\scratch\\Chart.HTM")).toBe("Chart");
    expect(pageName("page")).toBe("page");
  });
});

describe("afterLoad", () => {
  test("shows a served page, asks again for a page that its token did not serve, then gives up", () => {
    expect(afterLoad(true, 1)).toBe("ready");
    expect(afterLoad(false, 1)).toBe("retry");
    expect(afterLoad(false, maxPageTries - 1)).toBe("retry");
    expect(afterLoad(false, maxPageTries)).toBe("failed");
    expect(pageFailedNote).toBe("Eva could not load this page. Reload the chat to try again.");
  });
});

describe("pageLabel", () => {
  test("says that the frame is a page", () => {
    expect(pageLabel(".eva/scratch/sales-2026-11.html")).toBe("Page: sales-2026-11");
  });
});

describe("pageNote", () => {
  test("says why the answer shows no page", () => {
    // A removed saved page gives the same note, so it does not say that Eva deleted it (#1130).
    expect(pageNote({ state: "gone", reason: "x" })).toBe(
      "This page is gone. Eva deletes a page that nobody saved after 7 days.",
    );
    expect(pageNote({ state: "too-large", reason: "x" })).toBe(
      "This page is larger than 2 MB, so Eva does not show it.",
    );
    expect(pageNote({ state: "refused", reason: "a.html holds a secret, so Eva does not show it." })).toBe(
      "a.html holds a secret, so Eva does not show it.",
    );
  });
});

describe("pinnedLayout (#1130)", () => {
  // The Chats list is 300 px. The chat keeps 480 px, the column 320 px, and the inspector takes 300 px.
  test("shows the column while the chat keeps its width, and the bar of the phone below that", () => {
    expect(pinnedLayout({ layout: 1204, list: 300, column: 400, inspector: false })).toMatchObject({
      place: "column",
      width: 400,
    });
    expect(pinnedLayout({ layout: 1100, list: 300, column: 400, inspector: false })).toMatchObject({
      place: "column",
      width: 320,
    });
    expect(pinnedLayout({ layout: 1099, list: 300, column: 400, inspector: false }).place).toBe("bar");
    expect(pinnedLayout({ layout: 700, list: 0, column: 400, inspector: false }).place).toBe("bar");
  });

  test("keeps the inspector beside the column while the chat stays comfortable, and puts it over the column otherwise", () => {
    // A 1920 px window: the chat keeps 844 px with both columns.
    expect(pinnedLayout({ layout: 1844, list: 300, column: 400, inspector: true })).toEqual({
      place: "column",
      width: 400,
      inspector: "beside",
    });
    expect(pinnedLayout({ layout: 1640, list: 300, column: 400, inspector: true }).inspector).toBe("beside");
    // A 1600 px window: three columns would leave the chat 524 px, so the details cover the page.
    expect(pinnedLayout({ layout: 1524, list: 300, column: 400, inspector: true }).inspector).toBe("over");
    expect(pinnedLayout({ layout: 1204, list: 300, column: 400, inspector: true })).toEqual({
      place: "column",
      width: 400,
      inspector: "over",
    });
    expect(pinnedLayout({ layout: 900, list: 300, column: 400, inspector: true })).toEqual({
      place: "bar",
      width: 400,
      inspector: "beside",
    });
  });

  test("never gives the column less than its minimum or more than the chat leaves", () => {
    expect(pinnedLayout({ layout: 2000, list: 300, column: 100, inspector: false }).width).toBe(pinnedMinWidth);
    expect(pinnedLayout({ layout: 2000, list: 300, column: 5000, inspector: false }).width).toBe(2000 - 300 - 480);
  });
});

describe("keptWords (#1130)", () => {
  test("names how a page is kept, so the frame shows it in words", () => {
    expect(keptWords("temporary")).toBeNull();
    // The words match the button, so the person sees where Save put the page (#1235).
    expect(keptWords("saved")).toBe("Saved to files");
    expect(keptWords("note")).toBe("In your notes");
  });
});

describe("savedNotice (#1235)", () => {
  test("names the folder of the saved page, so the person knows where to find it", () => {
    expect(savedNotice(".eva/pages/chart.html")).toBe("Eva saved chart in your files, in .eva/pages.");
    expect(savedNotice(".eva/pages/walks/week.html")).toBe("Eva saved week in your files, in .eva/pages/walks.");
  });
});

describe("pageLinkOf (#1394)", () => {
  test("gives the whole address that opens the file of the page in a tab of its own", () => {
    expect(pageLinkOf(".eva/scratch/week.html", "https://eva.example.ts.net/#/chats/abc")).toBe(
      "https://eva.example.ts.net/vault/.eva/scratch/week.html",
    );
  });

  test("escapes each part of the path, so a name with a space or a # still opens its page", () => {
    expect(pageLinkOf("Walks/my week #2.html", "http://localhost:4000/")).toBe(
      "http://localhost:4000/vault/Walks/my%20week%20%232.html",
    );
  });
});

describe("the chooser of Save (#1379)", () => {
  const project = "Projects/2026-01-02-0304-example-app";

  test("Eva's own folder is always the first choice, and the start with no older version", () => {
    const places = { current: null, project: null, recent: [], favorites: [] };
    expect(placeChoices(places)).toEqual([{ path: ".eva/pages", name: "Eva's pages", hint: "Eva keeps it for you" }]);
    expect(startPlace(places)).toBe(".eva/pages");
  });

  test("lists the project of the chat, the recent folders and the favorites, each folder once", () => {
    const choices = placeChoices({
      current: null,
      project: { path: project, title: "Example app" },
      recent: ["Health/Charts", project, "Notes"],
      favorites: [
        { path: "Notes" },
        { path: "Projects/2026-03-04-0506-other", title: "Other" },
        { path: "health/charts" },
      ],
    });
    expect(choices).toEqual([
      { path: ".eva/pages", name: "Eva's pages", hint: "Eva keeps it for you" },
      { path: project, name: "Example app", hint: "The project of this chat" },
      { path: "Health/Charts", name: "Charts", hint: "Used before" },
      { path: "Notes", name: "Notes", hint: "Used before" },
      { path: "Projects/2026-03-04-0506-other", name: "Other", hint: "Favorite" },
    ]);
  });

  test("starts at the folder of the older version, and lists it when no other list has it", () => {
    const places = { current: "Notes/Old", project: null, recent: [], favorites: [{ path: "Notes" }] };
    expect(startPlace(places)).toBe("Notes/Old");
    expect(placeChoices(places).map((choice) => [choice.path, choice.hint])).toEqual([
      [".eva/pages", "Eva keeps it for you"],
      ["Notes/Old", "The older version is here"],
      ["Notes", "Favorite"],
    ]);
    expect(placeChoices({ ...places, recent: ["Notes/Old"] })[1]).toEqual({
      path: "Notes/Old",
      name: "Old",
      hint: "The older version is here",
    });
  });

  test("a folder that the person browsed to joins the list once, after the suggestions", () => {
    const choices = placeChoices({ current: null, project: null, recent: ["Notes"], favorites: [] });
    expect(withPickedPlace(choices, "Health/Charts").at(-1)).toEqual({
      path: "Health/Charts",
      name: "Charts",
      hint: "You picked it",
    });
    expect(withPickedPlace(choices, "notes")).toEqual(choices);
    expect(withPickedPlace(choices, null)).toEqual(choices);
  });
});

describe("tellEvaText (#1379)", () => {
  test("names the page and its whole path, and asks for each later change there", () => {
    expect(tellEvaText(`Projects/2026-01-02-0304-example-app/q3.html`)).toBe(
      "I saved the page q3 in my files. It is now Projects/2026-01-02-0304-example-app/q3.html. " +
        "From now on, when I ask for a change to this page, edit that file.",
    );
  });
});

describe("savedNotice in a chosen folder (#1379)", () => {
  test("names the folder that the person chose", () => {
    expect(savedNotice("Notes/chart.html")).toBe("Eva saved chart in your files, in Notes.");
  });
});

describe("fileNote (#1381)", () => {
  test("says why the Files page shows the code of an HTML file and not its page", () => {
    expect(fileNote(null)).toBe("Eva could not load this page. Its code shows below.");
    expect(fileNote({ state: "gone", reason: "x" })).toBe("Eva could not load this page. Its code shows below.");
    expect(fileNote({ state: "too-large", reason: "x" })).toBe(
      "This page is larger than 2 MB, so Eva does not show it. Its code shows below.",
    );
    expect(fileNote({ state: "refused", reason: "a.html holds a secret, so Eva does not show it." })).toBe(
      "a.html holds a secret, so Eva does not show it. Its code shows below.",
    );
  });
});
