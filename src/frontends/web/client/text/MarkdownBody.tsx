/**
 * The HTML of `toWebHtml`, with a Copy button on each code block and quote. The HTML is a string, so it cannot
 * hold a React button: a portal puts one in each empty bar that `toWebHtml` leaves in the block.
 * A vault link has a menu with its path, on a right click or a long press. A phone shows no tooltip on a
 * hover, and the phone's own menu of a link often has no "Open in a new tab" (#1205).
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { api } from "../api/api.ts";
import { CopyButton, useCopyToast } from "../ui/CopyButton.tsx";
import { useContextMenu, type MenuItem } from "../ui/Menu.tsx";
import { openInBrowserTab } from "../ui/new-tab.ts";
import { goTo } from "../ui/back-layers.ts";
import { filePathOf } from "../files/file-paths.ts";
import { missingPathsChecker } from "./vault-link-check.ts";

interface CodeBar {
  readonly bar: HTMLElement;
  readonly code: string | (() => string);
  readonly name: string;
}

/** The text that the Copy button of a bar copies: the exact code, or a quote as the person sees it. */
function barOf(bar: HTMLElement): CodeBar {
  const box = bar.parentElement;
  if (box instanceof HTMLQuoteElement) {
    // innerText keeps the line breaks and the blank line between paragraphs, which textContent drops.
    // It needs the quote on screen, as at the tap: a folded step hides it at render.
    return { bar, code: () => box.innerText.trim(), name: "Copy the quote" };
  }
  return { bar, code: box?.querySelector("code")?.textContent ?? "", name: "Copy the code" };
}

/** One check for the whole page, so each path costs one request. */
const missingPaths = missingPathsChecker(api.existingFiles);

interface FilesLink {
  readonly link: HTMLAnchorElement;
  readonly path: string;
}

/** Each vault link to the Files page. A link to a Life page names an entity that exists. */
function filesLinks(root: HTMLElement | null): FilesLink[] {
  if (root === null) return [];
  return [...root.querySelectorAll<HTMLAnchorElement>("a.vault-link")].flatMap((link) => {
    const path = filePathOf(link.getAttribute("href") ?? "");
    return path === null ? [] : [{ link, path }];
  });
}

/** The path that a vault link names, from its tooltip. */
function linkPath(link: HTMLElement): string {
  return link.getAttribute("data-tooltip") ?? link.textContent;
}

/** The items of a vault link's menu. The path is the heading, so a phone shows it too. */
function vaultLinkItems(link: HTMLElement, copy: (text: string) => void): readonly MenuItem[] {
  const path = linkPath(link);
  const address = link.getAttribute("href") ?? "";
  // A Life page, such as `#/people/Sam Example`, is an entity, not a file. A folder shows its `/`.
  const icon = filePathOf(address) === null ? "link" : link.textContent.endsWith("/") ? "folder" : "file";
  const group = { group: path, groupIcon: icon } as const;
  return [
    {
      ...group,
      label: "Open",
      icon: "forward",
      onChoose: () => goTo(address),
    },
    { ...group, label: "Open in a new tab", icon: "external", onChoose: () => openInBrowserTab(address) },
    { ...group, label: "Copy the path", icon: "copy", onChoose: () => copy(path) },
  ];
}

/** Keeps the text of each link to a missing path, such as its code span, and drops the link. */
function unlink(links: readonly FilesLink[], missing: ReadonlySet<string>): void {
  for (const { link, path } of links) if (missing.has(path) && link.isConnected) link.replaceWith(...link.childNodes);
}

export function MarkdownBody({
  html,
  className,
  copy = true,
  live = false,
  hidden = false,
}: {
  /** HTML from `toWebHtml`, which escapes all text and adds only its own tags, so it is safe. */
  readonly html: string;
  readonly className: string;
  /** False for a live answer: each token replaces every block, so a tap could miss or copy half a block. */
  readonly copy?: boolean;
  /**
   * True while the answer streams. Each token replaces every link, so a menu would close as soon as
   * it opens: a link keeps the browser's menu until the answer ends.
   */
  readonly live?: boolean;
  /**
   * True while the message shows its raw text in place of this one (#1393). The body stays on the page, so read aloud
   * still reads and marks its words.
   */
  readonly hidden?: boolean;
}): ReactElement {
  const body = useRef<HTMLDivElement>(null);
  const [bars, setBars] = useState<readonly CodeBar[]>([]);
  const copyToast = useCopyToast();
  const linkMenu = useContextMenu(
    (link) => vaultLinkItems(link, copyToast.copy),
    (link) => `Actions of “${linkPath(link)}”`,
    { only: "a.vault-link" },
  );
  // React sets the HTML again only when the string changes. A layout effect finds the new bars
  // before the browser paints, so the buttons do not flicker.
  useLayoutEffect(() => {
    const root = body.current;
    if (root === null || !copy) {
      // A live answer comes here on each token: keep the same empty list, so React renders no more.
      setBars((old) => (old.length === 0 ? old : []));
      return;
    }
    const found = [...root.querySelectorAll<HTMLElement>(".code-box-bar")];
    setBars(found.map(barOf));
  }, [html, copy]);
  // A live answer sets new HTML on each token, and each link comes back. A path known as missing
  // loses its link before the browser paints, so it does not flash.
  useLayoutEffect(() => {
    const links = filesLinks(body.current);
    unlink(links, missingPaths.knownMissing(links.map(({ path }) => path)));
  }, [html]);
  useEffect(() => {
    const links = filesLinks(body.current).filter(({ link }) => link.isConnected);
    if (links.length === 0) return;
    let current = true;
    void missingPaths.missing(links.map(({ path }) => path)).then((missing) => {
      // A new HTML string replaced these links, and its own effect checks the new ones.
      if (current) unlink(links, missing);
    });
    return () => {
      current = false;
    };
  }, [html]);
  return (
    <>
      <div
        ref={body}
        className={className}
        hidden={hidden}
        dangerouslySetInnerHTML={{ __html: html }}
        {...(live ? {} : linkMenu.props)}
      />
      {linkMenu.menu}
      {copyToast.toast}
      {bars.map(({ bar, code, name }, index) =>
        createPortal(<CopyButton text={code} name={name} iconOnly />, bar, String(index)),
      )}
    </>
  );
}
