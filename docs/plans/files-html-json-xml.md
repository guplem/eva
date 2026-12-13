# Plan: the Files page shows HTML as a page, and JSON and XML as trees (#1381)

## Goal

On the Files page, an HTML file of the vault shows as a rendered page. A JSON or XML file shows as a tree with parts that fold. The web app gets no new library.

## Steps

1. **Views.** `viewOf` answers `page` for HTML and `tree` for the JSON and XML families. The new extensions get a grammar, so a broken file shows as coloured code.
2. **Tree model.** A new module, `tree-view.ts`, turns the text of a JSON, JSON Lines or XML file into one tree of nodes. Each node has the tokens of its first line, its children and the tokens of its last line.
3. **Tree component.** `TreeView.tsx` draws the nodes. A tap folds a node. A folded node says how many items it holds. A long list shows its first 200 items and a button for more, as the table does.
4. **Page frame.** `PageFrame` gets the place `file`: the frame and the full-screen button, with no Save and no Pin. Under the note of a page that Eva refuses, it shows the code.
5. **Files page.** `FileText` shows the frame for a page and the tree for a tree. **Show plain text** stays. An encrypted HTML file shows as code.
6. **Tests.** Unit tests for the views and the tree model. Browser tests for the frame, the tree and the fold.
7. **Docs.** `docs/guide/reference.md` says how these files show.

## Gaps

1. **How the frame gets the HTML file.** The choices: the frame loads `/vault/<path>` with the login cookie; the page puts the text in the frame itself (`srcdoc` or `blob:`); or a token route, as a chat page has.
2. **How the tree reads JSON.** `JSON.parse` rounds a large number and drops a key that the file names twice. The choices: `JSON.parse`, or a small reader of Eva's own that keeps each value as the file writes it.
3. **How the tree reads XML.** The choices: the browser's `DOMParser`, which no unit test in Bun can run, or a small reader of Eva's own.

## Decisions

1. **The frame uses the token route of a chat page** (`ChatPages`, `/api/pages/frame`). Three sub-agents looked, and did not agree: one chose the token route, and two chose `/vault/` with the login cookie. The cookie choice needs a change to two security policies, and a doubt stays on the strict cookie in a sandboxed frame. A `srcdoc` or `blob:` frame takes the policy of Eva's page, which leaves the network open. The token route already takes any vault path, sends the policy with no network, and refuses a secret, an encrypted file and a file of a clone. So `vaultFilePolicy` and `framePolicy` stay as they are. The Files page reuses `PageFrame`, by the rule to reuse a shared component.
2. **The tree reads JSON with a small reader of Eva's own.** `JSON.parse` only checks the text. The reader uses the tokens of `prettyJson`, so each value shows as the file writes it. All three sub-agents agreed. Source: the comment on `prettyJson`.
3. **The tree reads XML with a small reader of Eva's own.** No unit test in Bun runs `DOMParser`, and the coverage rule needs a test. The reader expands no entity, so the text shows as the file writes it. A tag with no end makes the file show as code. All three sub-agents agreed. Source: `table-view.ts`, a reader of Eva's own for CSV (#1210).
4. **The tree has no size limit below the 1 MB of a text file.** It draws only the open nodes, so a large file stays fast. This replaces the assumption of the issue about 200 000 characters.
