/**
 * The tree of a JSON or XML file on the Files page (#1381): its nodes, and which of them start
 * open. Eva reads the text with two small readers of her own, so the page needs no library, and
 * each value shows as the file writes it. The tokens are plain text, so React escapes them, and no
 * file text ever becomes HTML.
 */
import { treeFormatOf, type CodeToken, type TokenKind } from "../text/code-view.ts";

export interface TreeNode {
  /** The first line: a key and a bracket, an XML tag with its attributes, or the whole of a leaf. */
  readonly head: readonly CodeToken[];
  /** Null for a leaf, which never folds. */
  readonly children: readonly TreeNode[] | null;
  /** The last line of a node with children: its closing bracket or tag. */
  readonly tail: readonly CodeToken[];
}

/** The trees of a file, or null when the text does not parse: the file then shows as code. */
export function parseTree(fileText: string, path: string): readonly TreeNode[] | null {
  const format = treeFormatOf(path);
  // Many Windows tools start a file with a byte-order mark, which is no part of its data.
  const text = fileText.replace(/^\uFEFF/, "");
  if (format === "json") {
    const node = jsonTree(text);
    return node === null ? null : [node];
  }
  if (format === "jsonLines") return jsonLinesTrees(text);
  return format === "xml" ? xmlTrees(text) : null;
}

const token = (kind: TokenKind, text: string): CodeToken => ({ kind, text });
const leaf = (head: readonly CodeToken[]): TreeNode => ({ head, children: null, tail: [] });

interface OpenNode {
  readonly head: CodeToken[];
  readonly children: TreeNode[];
  /** The name of an XML element, or the bracket that closes a JSON object or list. */
  readonly closedBy: string;
}

function jsonLinesTrees(text: string): readonly TreeNode[] | null {
  const trees: TreeNode[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const node = jsonTree(line);
    if (node === null) return null;
    trees.push(node);
  }
  return trees.length === 0 ? null : trees;
}

const jsonKeywords: ReadonlySet<string> = new Set(["true", "false", "null"]);

/**
 * `JSON.parse` only checks the text. The nodes come from the text itself: a
 * parsed value would round a large number, sort number keys and drop a twice-named key. The walk
 * keeps its own stack, so a very deep file cannot overflow the stack of the browser.
 */
function jsonTree(text: string): TreeNode | null {
  try {
    JSON.parse(text);
  } catch {
    // Also a file so deep that the browser's own reader gives up.
    return null;
  }
  const parts = text.match(/"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g) ?? [];
  const root: TreeNode[] = [];
  const open: OpenNode[] = [];
  let key: CodeToken[] = [];
  const add = (node: TreeNode): void => {
    (open.at(-1)?.children ?? root).push(node);
    key = [];
  };
  for (const [index, part] of parts.entries()) {
    if (part === "," || part === ":") continue;
    if (part === "{" || part === "[") {
      open.push({ head: [...key, token("plain", part)], children: [], closedBy: part === "{" ? "}" : "]" });
      key = [];
    } else if (part === "}" || part === "]") {
      const node = open.pop();
      if (node === undefined) return null;
      const bracket = node.head.at(-1)?.text ?? "";
      add(
        node.children.length === 0
          ? leaf([...node.head.slice(0, -1), token("plain", bracket + part)])
          : { head: node.head, children: node.children, tail: [token("plain", part)] },
      );
    } else if (part.startsWith('"') && parts[index + 1] === ":") {
      key = [token("key", part), token("plain", ": ")];
    } else {
      const kind = part.startsWith('"') ? "string" : jsonKeywords.has(part) ? "keyword" : "number";
      add(leaf([...key, token(kind, part)]));
    }
  }
  return root[0] ?? null;
}

const xmlName = String.raw`[^\s<>/=!?"']+`;
const xmlAttribute = String.raw`\s+${xmlName}\s*=\s*(?:"[^"<]*"|'[^'<]*')`;
/** Sticky: each part starts where the last one ended, so a stray `<` stops the read. */
const xmlPart = new RegExp(
  [
    String.raw`(?<comment><!--[\s\S]*?-->)`,
    String.raw`(?<cdata><!\[CDATA\[[\s\S]*?\]\]>)`,
    // A processing instruction, such as the `<?xml ?>` line.
    String.raw`(?<instruction><\?[\s\S]*?\?>)`,
    // The rules between `[` and `]` hold `>` signs of their own. A comment there matches in one way only,
    // up to its first `--`: a second way would double the time of a file with no `]` at each comment.
    String.raw`(?<doctype><!DOCTYPE(?:[^[\]>"']|"[^"]*"|'[^']*'|\[(?:<!--(?:[^-]|-(?!-))*-->|<(?!!--)|[^\]"'<]|"[^"]*"|'[^']*')*\])*>)`,
    String.raw`</(?<close>${xmlName})\s*>`,
    String.raw`<(?<open>${xmlName})(?<attributes>(?:${xmlAttribute})*)\s*(?<empty>/?)>`,
    String.raw`(?<text>[^<]+)`,
  ].join("|"),
  "y",
);
/** An `&` that starts no entity, such as in "Tom & Jerry": the file is not well formed. */
const bareAmpersand = /&(?!#\d+;|#x[\da-fA-F]+;|[^\s&;<>]+;)/;
const xmlAttributePart = new RegExp(String.raw`(\s+)(${xmlName})\s*=\s*("[^"<]*"|'[^'<]*')`, "g");

function tagHead(name: string, attributes: string, end: string): CodeToken[] {
  const head = [token("tag", `<${name}`)];
  for (const [, , attribute = "", value = ""] of attributes.matchAll(xmlAttributePart))
    head.push(token("plain", " "), token("key", attribute), token("plain", "="), token("string", value));
  head.push(token("tag", end));
  return head;
}

/**
 * The reader expands no entity, so `&amp;` shows as the file writes it, and a document type can
 * make no text grow. A file that is not well formed, such as one with a tag that never closes,
 * gives null. The page then shows it as code, where the person can find the error.
 */
function xmlTrees(text: string): readonly TreeNode[] | null {
  const root: TreeNode[] = [];
  const open: OpenNode[] = [];
  let elements = 0;
  const add = (node: TreeNode): void => {
    (open.at(-1)?.children ?? root).push(node);
  };
  const part = new RegExp(xmlPart);
  let at = 0;
  while (at < text.length) {
    part.lastIndex = at;
    const groups = part.exec(text)?.groups;
    if (groups === undefined) return null;
    at = part.lastIndex;
    if (groups["text"] !== undefined) {
      const words = groups["text"].trim();
      if (words === "") continue;
      if (bareAmpersand.test(words)) return null;
      // Words outside the one element of the file.
      if (open.length === 0) return null;
      add(leaf([token("plain", words)]));
    } else if (groups["open"] !== undefined) {
      if (open.length === 0) elements += 1;
      const empty = groups["empty"] === "/";
      const head = tagHead(groups["open"], groups["attributes"] ?? "", empty ? "/>" : ">");
      if (empty) add(leaf(head));
      else open.push({ head, children: [], closedBy: groups["open"] });
    } else if (groups["close"] !== undefined) {
      const node = open.pop();
      if (node?.closedBy !== groups["close"]) return null;
      const end = token("tag", `</${node.closedBy}>`);
      const [only] = node.children;
      // An element with text alone, such as `<name>Alex</name>`, reads best on one line.
      if (node.children.length === 0) add(leaf([...node.head, end]));
      else if (node.children.length === 1 && only?.children === null && only.head[0]?.kind === "plain")
        add(leaf([...node.head, ...only.head, end]));
      else add({ head: node.head, children: node.children, tail: [end] });
    } else if (groups["cdata"] !== undefined) add(leaf([token("string", groups["cdata"])]));
    else add(leaf([token("comment", groups["comment"] ?? groups["instruction"] ?? groups["doctype"] ?? "")]));
  }
  return open.length === 0 && elements === 1 ? root : null;
}

/** Every node of every level. */
export function countNodes(nodes: readonly TreeNode[]): number {
  let count = 0;
  const left = [...nodes];
  for (let node = left.pop(); node !== undefined; node = left.pop()) {
    count += 1;
    if (node.children !== null) left.push(...node.children);
  }
  return count;
}

/** A tree of at most this many nodes starts all open: it fits a few screens. */
const smallTree = 300;
/** A larger tree starts with this many levels open, so the person sees its shape first. */
const openLevels = 2;

export interface Folds {
  /** The levels that start open. */
  readonly levels: number;
  /** The nodes that the person opened or folded, by their place in the tree, such as "0.3.1". */
  readonly changed: ReadonlyMap<string, boolean>;
}

export function startFolds(nodes: number): Folds {
  return { levels: nodes <= smallTree ? Infinity : openLevels, changed: new Map() };
}

export function isOpen(folds: Folds, id: string, depth: number): boolean {
  return folds.changed.get(id) ?? depth < folds.levels;
}

export function toggled(folds: Folds, id: string, depth: number): Folds {
  return { levels: folds.levels, changed: new Map(folds.changed).set(id, !isOpen(folds, id, depth)) };
}

export function itemsLabel(count: number): string {
  return count === 1 ? "1 item" : `${String(count)} items`;
}
