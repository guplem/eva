/**
 * A JSON or XML file as a tree on the Files page (#1381). A press on the first line of a node
 * folds it, and a folded node says how many items it holds. The folds change only the view, never
 * the file.
 */
import { useMemo, useState, type ReactElement } from "react";
import type { CodeToken } from "../text/code-view.ts";
import { Icon } from "../ui/icons.tsx";
import { countNodes, isOpen, itemsLabel, startFolds, toggled, type Folds, type TreeNode } from "./tree-view.ts";

/** A browser draws each line: more items of one node at once slow a phone. The button adds this count again. */
export const treeItemStep = 200;

export function TreeView({
  nodes,
  wrap,
}: {
  readonly nodes: readonly TreeNode[];
  readonly wrap: boolean;
}): ReactElement {
  const total = useMemo(() => countNodes(nodes), [nodes]);
  const [folds, setFolds] = useState<Folds>(() => startFolds(total));
  return (
    <div className={wrap ? "files-text files-tree wrap" : "files-text files-tree"}>
      <TreeItems
        nodes={nodes}
        parent=""
        depth={0}
        folds={folds}
        onToggle={(id, depth) => setFolds(toggled(folds, id, depth))}
      />
    </div>
  );
}

interface TreeItemsProps {
  readonly nodes: readonly TreeNode[];
  /** The place of the node that holds these items, or "" for the top of the file. */
  readonly parent: string;
  readonly depth: number;
  readonly folds: Folds;
  readonly onToggle: (id: string, depth: number) => void;
}

function TreeItems({ nodes, parent, depth, folds, onToggle }: TreeItemsProps): ReactElement {
  const [limit, setLimit] = useState(treeItemStep);
  const more = Math.min(treeItemStep, nodes.length - limit);
  return (
    <ul>
      {nodes.slice(0, limit).map((node, index) => {
        const id = parent === "" ? String(index) : `${parent}.${String(index)}`;
        if (node.children === null)
          return (
            <li key={id} className="files-tree-leaf">
              <Tokens tokens={node.head} />
            </li>
          );
        const open = isOpen(folds, id, depth);
        return (
          <li key={id}>
            <button className="files-tree-fold" aria-expanded={open} onClick={() => onToggle(id, depth)}>
              <Icon name="down" />
              <span>
                <Tokens tokens={node.head} />
                {!open && (
                  <>
                    <span className="files-tree-count">{itemsLabel(node.children.length)}</span>
                    <Tokens tokens={node.tail} />
                  </>
                )}
              </span>
            </button>
            {open && (
              <>
                <TreeItems nodes={node.children} parent={id} depth={depth + 1} folds={folds} onToggle={onToggle} />
                <div className="files-tree-leaf">
                  <Tokens tokens={node.tail} />
                </div>
              </>
            )}
          </li>
        );
      })}
      {nodes.length > limit && (
        <li className="files-tree-leaf">
          <button onClick={() => setLimit(limit + treeItemStep)}>
            {more === 1 ? "Show 1 more item" : `Show ${String(more)} more items`}
          </button>
        </li>
      )}
    </ul>
  );
}

function Tokens({ tokens }: { readonly tokens: readonly CodeToken[] }): ReactElement {
  return (
    <>
      {tokens.map((token, index) =>
        token.kind === "plain" ? (
          token.text
        ) : (
          <span key={index} className={`code-${token.kind}`}>
            {token.text}
          </span>
        ),
      )}
    </>
  );
}
