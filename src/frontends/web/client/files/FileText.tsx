import { useMemo, useState, type ReactElement } from "react";
import { viewOf } from "../text/code-view.ts";
import { splitFrontMatter } from "../text/file-paths.ts";
import { MarkdownBody } from "../text/MarkdownBody.tsx";
import { PageFrame } from "../pages/PageFrame.tsx";
import { RawText } from "../text/RawText.tsx";
import { ThingView, type AskFirst } from "../things/ThingView.tsx";
import type { SegmentedChoice } from "../ui/Segmented.tsx";
import type { Table } from "./table-view.ts";
import { TableView } from "./TableView.tsx";
import type { TreeNode } from "./tree-view.ts";
import { TreeView } from "./TreeView.tsx";
import { toWebHtml } from "../text/web-format.ts";

export const fileViews: readonly SegmentedChoice<"formatted" | "raw">[] = [
  { value: "formatted", label: "Formatted", icon: "formatted" },
  { value: "raw", label: "Raw", icon: "code" },
];

export function FileText({
  path,
  text,
  version,
  table,
  tree,
  page,
  thing,
  raw,
  wrap,
  onThingChanged,
  onThingGuard,
}: {
  readonly path: string;
  readonly text: string;
  /** The version of the text, which a save changes. */
  readonly version: string;
  /** The table of a CSV file, or null for any other file. */
  readonly table: Table | null;
  /** The tree of a JSON or XML file, or null for any other file. */
  readonly tree: readonly TreeNode[] | null;
  /** True for an HTML file that shows as a page. */
  readonly page: boolean;
  /** True for the file of a Thing, which shows in the Thing view (#1412). */
  readonly thing: boolean;
  readonly onThingChanged: (path: string) => void;
  readonly onThingGuard: (ask: AskFirst | null) => void;
  /** True for the source with the colours of its syntax, in place of the formatted view. */
  readonly raw: boolean;
  readonly wrap: boolean;
}): ReactElement {
  const view = viewOf(path);
  // The source of every file shows in the pretty raw view (#1393). A file with no grammar shows plain text.
  const source = <RawText path={path} text={text} className="files-text" wrap={wrap} foldLinks={true} />;
  if (raw) return source;
  if (thing) return <ThingView path={path} version={version} onChanged={onThingChanged} onGuard={onThingGuard} />;
  // A new text is a new table: a filter of the old one could name a column that is gone.
  if (table !== null) return <TableView key={text} table={table} wrap={wrap} />;
  if (view === "image") return <SvgImage key={text} path={path} text={text} />;
  // A new text is a new tree: the folds of the old one name nodes that moved.
  if (tree !== null) return <TreeView key={text} nodes={tree} wrap={wrap} />;
  // The frame runs the scripts of the file with no origin and no network (#1129). A save gives a
  // new version, so the frame loads the new text.
  if (page) return <PageFrame key={version} path={path} place="file" fallback={source} />;
  if (view === "markdown") {
    const { frontMatter, body } = splitFrontMatter(text);
    return (
      <>
        {frontMatter !== null && (
          <pre className={wrap ? "files-text files-front-matter wrap" : "files-text files-front-matter"}>
            {frontMatter}
          </pre>
        )}
        <MarkdownBody
          html={toWebHtml(body)}
          className={wrap ? "answer-body files-markdown wrap" : "answer-body files-markdown"}
        />
      </>
    );
  }
  return source;
}

/**
 * An SVG file drawn from the text that the page holds (#1064). An `<img>` runs no script of the
 * SVG, so a file of the vault cannot run code in Eva's page.
 */
function SvgImage({ path, text }: { readonly path: string; readonly text: string }): ReactElement {
  const [broken, setBroken] = useState(false);
  const address = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`, [text]);
  const name = path.split("/").pop() ?? path;
  if (broken)
    return (
      <div role="status" className="callout warning files-problem">
        The browser cannot draw this SVG. Choose Raw to read its text.
      </div>
    );
  return (
    <div className="files-media">
      <img src={address} alt={name} onError={() => setBroken(true)} />
    </div>
  );
}
