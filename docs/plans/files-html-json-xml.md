# Plan: the Files page shows HTML as a page, and JSON and XML as trees (#1381)

## Goal

On the Files page, an HTML file of the vault shows as a rendered page. A JSON or XML file shows as a tree with parts that fold. The web app gets no new library.

## Steps

1. **Core policy.** `vaultFilePolicy` takes the origin that may frame the file. `viewResponse` gives it Eva's own origin.
2. **Page policy.** `framePolicy` also allows a frame of `/vault/`.
3. **Views.** `viewOf` answers `page` for HTML, `tree` for the JSON and XML families. The new extensions get a grammar, so a broken file shows as coloured code.
4. **Tree model.** A new module, `tree-view.ts`, turns the text of a JSON, JSON Lines or XML file into one tree of nodes: a label, a value, and children.
5. **Tree component.** `TreeView.tsx` draws the nodes. A tap folds a node. A folded node says how many items it holds.
6. **Files page.** `FileText` shows the frame for a page and the tree for a tree. **Show plain text** stays. An encrypted HTML file shows as code.
7. **Tests.** Unit tests for the policy, the views and the tree model. Browser tests for the frame, the tree and the fold.
8. **Docs.** `docs/guide/reference.md` says how these files show.

## Gaps

1. **How the frame gets the HTML file.** The choices: the frame loads `/vault/<path>` with the login cookie; the page puts the text in the frame itself (`srcdoc` or `blob:`); or a token route, as a chat page has.
2. **How the tree reads JSON.** `JSON.parse` rounds a large number and drops a key that the file names twice. The choices: `JSON.parse`, or a small reader of Eva's own that keeps each value as the file writes it.
3. **How the tree reads XML.** The choices: the browser's `DOMParser`, which no unit test in Bun can run, or a small reader of Eva's own.

## Decisions

Not yet written.
