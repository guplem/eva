/**
 * The chat's side of the pages of an answer (#1129): which pages an answer shows, their names, and
 * the note of a page that Eva cannot show. `PageFrame.tsx` draws them.
 */
import type { PageFrame, PageKept } from "../../../../core/pages/chat-pages.ts";
import type { PagePlaces } from "../../../../core/pages/page-places.ts";
import { extractFileMarkers } from "../../../../shared/file-markers.ts";
import { viewAddressOf } from "../text/file-paths.ts";

/** The pages that the markers of a whole answer name, each once. */
export function answerPages(answer: string): readonly string[] {
  return extractFileMarkers(answer).show;
}

/** The name of a page for a screen reader: its file name, without the extension. */
export function pageName(path: string): string {
  const file =
    path
      .split(/[/\\]/)
      .filter((part) => part !== "")
      .at(-1) ?? path;
  return file.replace(/\.html?$/i, "");
}

/** The accessible name of a page frame, which says that it is a page. */
export function pageLabel(path: string): string {
  return `Page: ${pageName(path)}`;
}

/** A frame asks for a token at most this many times before it gives up. */
export const maxPageTries = 3;

export const pageFailedNote = "Eva could not load this page. Reload the chat to try again.";

/**
 * What a frame does after its load. `served` comes from Eva: a frame loads after a 404 too, and
 * stays blank then. `tries` counts the tokens that the frame asked for.
 */
export function afterLoad(served: boolean, tries: number): "ready" | "retry" | "failed" {
  if (served) return "ready";
  return tries < maxPageTries ? "retry" : "failed";
}

/** How a page stays, in words beside its shape, or null for a page that goes after 7 days. */
export function keptWords(kept: PageKept): string | null {
  if (kept === "saved") return "Saved to files";
  return kept === "note" ? "In your notes" : null;
}

/** The toast after Save: it names the folder, so the person knows where to find the page (#1235). */
export function savedNotice(savedPath: string): string {
  const folder = savedPath.split("/").slice(0, -1).join("/");
  return `Eva saved ${pageName(savedPath)} in your files, in ${folder}.`;
}

/**
 * The link of Copy link (#1394): the address that opens the file of the page alone in a browser
 * tab, behind the login, as "Copy URL" on the Files page does (#1371). `base` is the address of
 * the web app now.
 */
export function pageLinkOf(path: string, base: string): string {
  return new URL(viewAddressOf(path), base).href;
}

/** Eva's own folder for saved pages. Save starts there for a page with no older version. */
export const evaPagesFolder = ".eva/pages";

/** One folder in the chooser of Save (#1379). */
export interface PlaceChoice {
  /** The folder, from the vault root. */
  readonly path: string;
  /** A short name: the title of a project, or the last part of the path. */
  readonly name: string;
  /** Why the chooser shows the folder. */
  readonly hint: string;
}

function lastPart(path: string): string {
  return path.split("/").at(-1) ?? path;
}

/**
 * The folders that the chooser of Save shows, in order: Eva's own folder, the folder of the older
 * version, the project of the chat, the folders of the last saves, and the favorites. A folder
 * shows once, with its first reason. Windows and macOS ignore the case of a path.
 */
export function placeChoices(places: PagePlaces): PlaceChoice[] {
  const candidates: PlaceChoice[] = [
    { path: evaPagesFolder, name: "Eva's pages", hint: "Eva keeps it for you" },
    ...(places.current === null
      ? []
      : [{ path: places.current, name: lastPart(places.current), hint: "The older version is here" }]),
    ...(places.project === null
      ? []
      : [
          {
            path: places.project.path,
            name: places.project.title ?? lastPart(places.project.path),
            hint: "The project of this chat",
          },
        ]),
    ...places.recent.map((path) => ({ path, name: lastPart(path), hint: "Used before" })),
    ...places.favorites.map((favorite) => ({
      path: favorite.path,
      name: favorite.title ?? lastPart(favorite.path),
      hint: "Favorite",
    })),
  ];
  const seen = new Set<string>();
  return candidates.filter((choice) => {
    const key = choice.path.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The folder that the chooser starts with: where the older version is, or else Eva's own folder. */
export function startPlace(places: PagePlaces): string {
  return places.current ?? evaPagesFolder;
}

/** The choices with the folder that the person browsed to, when no choice names it yet. */
export function withPickedPlace(choices: readonly PlaceChoice[], picked: string | null): readonly PlaceChoice[] {
  if (picked === null || choices.some((choice) => choice.path.toLowerCase() === picked.toLowerCase())) return choices;
  return [...choices, { path: picked, name: lastPart(picked), hint: "You picked it" }];
}

/**
 * The text that "Tell Eva" puts in the message box after a save (#1379). It names the whole path:
 * a Project chat has no skill of Eva, so the text alone must lead its agent to the file.
 */
export function tellEvaText(savedPath: string): string {
  return `I saved the page ${pageName(savedPath)} in my files. It is now ${savedPath}. From now on, when I ask for a change to this page, edit that file.`;
}

/** The pinned column keeps the 300 px of a page that the prompt promises, with the frame's border and padding. */
export const pinnedMinWidth = 320;
/** The width of a new column: a chart reads well, and a 1280 px window keeps a chat of more than 480 px. */
export const pinnedDefaultWidth = 400;
/** Below this width the chat is hard to read, so the pinned page becomes the bar of the phone. */
export const chatMinWidth = 480;
/**
 * The chat width that three columns must leave: the pinned page and the details sit side by side
 * only on a very wide window. Below it, the details cover the page while the person reads them.
 */
export const chatComfortWidth = 640;
/** The width of the chat details inspector. Keep it in step with `styles/sessions-details.css`. */
export const inspectorWidth = 300;

export interface PinnedLayout {
  /** `column` at the right of the chat, or `bar` above the message box, as on a phone. */
  readonly place: "column" | "bar";
  /** The width of the column, inside its limits. */
  readonly width: number;
  /** The inspector sits `beside` the column, or `over` it when both would leave the chat too narrow. */
  readonly inspector: "beside" | "over";
}

/**
 * Where a pinned page shows (#1130). `layout` is the width of the page area right of the nav rail,
 * `list` the width of the chat list, `column` the width that the person chose, and `inspector`
 * whether the chat details show.
 */
export function pinnedLayout(sizes: {
  readonly layout: number;
  readonly list: number;
  readonly column: number;
  readonly inspector: boolean;
}): PinnedLayout {
  const room = sizes.layout - sizes.list - chatMinWidth;
  const wanted = Math.max(pinnedMinWidth, sizes.column);
  if (room < pinnedMinWidth) return { place: "bar", width: wanted, inspector: "beside" };
  const width = Math.min(wanted, room);
  return {
    place: "column",
    width,
    inspector:
      sizes.inspector && sizes.layout - sizes.list - width - inspectorWidth < chatComfortWidth ? "over" : "beside",
  };
}

/** The short note that takes the place of a page that Eva cannot show. */
export function pageNote(frame: Exclude<PageFrame, { readonly state: "ready" }>): string {
  if (frame.state === "gone") return "This page is gone. Eva deletes a page that nobody saved after 7 days.";
  if (frame.state === "too-large") return "This page is larger than 2 MB, so Eva does not show it.";
  return frame.reason;
}

/**
 * The note over the code of an HTML file that the Files page does not show as a page (#1381).
 * Null stands for a frame that gave up. The file is open, so "gone" means that it just went.
 */
export function fileNote(frame: Exclude<PageFrame, { readonly state: "ready" }> | null): string {
  const shown = "Its code shows below.";
  if (frame === null || frame.state === "gone") return `Eva could not load this page. ${shown}`;
  if (frame.state === "too-large") return `This page is larger than 2 MB, so Eva does not show it. ${shown}`;
  return `${frame.reason} ${shown}`;
}

/** Why Copy link asks before it copies the link of a temporary page (#1394). Save moves the page, so its old link breaks too. */
export const temporaryLinkWarning =
  "This page is temporary. Its link stops working when Eva deletes the page after 7 days, or when you save it. Save it first to keep the link for good.";
