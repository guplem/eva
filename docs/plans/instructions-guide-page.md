# Plan: a guide page that shows every text Eva reads (#1185)

## Goal

Settings > Guide gets a page "What Eva reads". It shows, as a tree, each text that Eva reads and when it loads, with the full text. The page is built at build time from the real files, so it never drifts.

## Approach

- A new client module, `src/frontends/web/client/instructions-page.ts`, imports each instruction file `with { type: "text" }`, as `guide.ts` imports the docs. It composes one Markdown text and exports it.
- `guide.ts` adds one more `GuideSource`, with id `instructions`, after "How Eva works inside". The page reuses the guide's rendering, its "On this page" list and its search.
- Tree, by heading level:
  - `##` the load moment: every Assistant chat, when Eva reads a folder, when a skill is used.
  - `###` one text, such as "The vault map", with its path, when it loads, and a GitHub link.
  - The text's own headings move down by three levels, to `####` and deeper (at most `######`). So the "On this page" list shows only the tree.
- A skill's front matter becomes one line: "Used when: <description>".
- Placeholders stay as written, such as `{{notesLanguage}}`, with one sentence that says setup fills them. `{{evaRepository}}` is replaced, as in `eva-core.ts`.
- A unit test compares the page's files with `vaultTemplateFiles` (each `AGENTS.md` and `.eva/assistant.md`) and with `evaCoreSkillNames`. A new rule file or skill that is not on the page fails the test.
- `docs/guide/how-eva-works.md` gets one paragraph that points to the page. `docs/guide/reference.md` lists the guide pages if it lists them.

## Gaps

1. **Headings inside a fence.** Moving headings down must skip fenced code, or an example breaks.
2. **Client imports.** The web client cannot import `eva-core.ts` or `vault-template.ts`: they use `node:fs`. Decide where the file list lives and how the test keeps it complete.
3. **Bundle size.** The texts add about 110 KB to the web bundle, before compression. The docs already add about 190 KB.
4. **The "See it on GitHub" button** links to `page.path`. The page has no single file.
5. **Search and section ids.** Each text's headings move to level 4 and deeper. The search indexes only levels 2 and 3, so each text's words fall in its own `###` section. Check that this is what a person needs.

## Decisions

1. **Headings inside a fence:** `lowerHeadings` skips fenced code with `closesFence` and `openingFencePattern`, and strips a list marker first, as `prepared()` in `guide.ts` does. `listMarkerPattern` moves to `markdown-fence.ts`, so both share it.
2. **Client imports:** `instructions-page.ts` imports each file as text, the form the core uses. A Bun test compares its list with `vaultTemplateFiles` and `evaCoreSkillNames`.
3. **Bundle size:** accepted. The texts add about 36 KB after gzip. The server gzips the bundle, and no check sets a budget.
4. **GitHub button:** `path` is `instructions-page.ts`, the file that lists the texts. Each text also has its own link.
5. **Search:** kept. A word of a text falls in that text's `###` part.

Facts that the review added:

- With pi, the base prompt is appended to pi's own prompt. The page says "the chat's main instructions", which is true for both engines.
- Claude Code loads a folder's `AGENTS.md` when Eva reads a file there. pi does not. Both follow the prompt's rule to read it before a change.
- A chat in a clone gets one line in `repos/AGENTS.md`. The page says so.
- Only `{{notesLanguage}}` in the vault map is a setup placeholder.
- The `vault-upgrade` side files (`CHANGELOG.md`, the shipped texts) stay off the page, on purpose.
- The chat details already show what one chat read. The page points to them.
