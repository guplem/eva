---
name: show-page
description: Write a small HTML page that the web app shows inside an answer, or change a page that the person saved. Use when a chart, a table to sort or a small calculator shows more than text can, or when the person asks for a page, a chart or a visual, or asks to change a saved or pinned page, in any wording.
---

# Show a page

A page shows more than text can: a chart of numbers, a table to sort, or a small calculator. A short answer, a list or a small table stays text.

## Where the page goes

1. Look for `.eva/pages/<name>.html` first. The person saved or pinned that page. When it exists, edit it there, and never write a new copy in `.eva/scratch/`. Never move or delete a saved page.
2. Otherwise, look for `.eva/pages/<name>.html.json`. The person saved that page in a folder of their own, and the `path` in this file names the page. When the page exists there, edit it there. Never write, change or delete the `.json` file.
3. Otherwise, write a new page in `.eva/scratch/<name>.html`. Name it after its content. The name must be free in both `.eva/scratch/` and `.eva/pages/`, also as `<name>.html.json`: a new page with the name of a saved page replaces it when the person saves it.
4. Write `[[show: .eva/scratch/<name>.html]]` on a line of its own in your answer. For a saved page, the same line shows the saved file. Telegram shows a link to the web app instead.

Eva deletes a page in `.eva/scratch/` after a week. When the person saves or pins a page, Eva moves it to `.eva/pages/<name>.html`, or to a folder that the person picks, and git saves it.

## How to write the page

- Write one file of 2 MB at most: the HTML, with its style and its script inside.
- The page has no network. Load nothing from outside: no library from a CDN, no web font and no remote image. Draw a chart yourself, with SVG or a canvas. Use the system font: `font-family: system-ui, sans-serif`.
- Do not use `localStorage`, a form, a link or a popup. They do not work.
- Put the data in the file. The page cannot read the vault or talk to Eva.
- The page shows in a box about 300 px wide and 320 px high on a phone, and in full screen when the person asks. Fill the whole box at every size, with no scroll sideways. Use relative sizes, such as `width: 100%` and an SVG `viewBox`, and draw again when the size changes.
- Keep the top right corner free for Eva's buttons, about 52 px square.
- Use Eva's colours. Add `<link rel="stylesheet" href="eva/theme.css">`, and use the variables with a fallback, such as `var(--ink, #1d2430)`: `--bg`, `--panel`, `--ink`, `--muted`, `--line`, `--accent`, `--ok`, `--warn` and `--bad`. Set `color-scheme: light dark`, so the page works in light and dark mode.
- Give a chart a title, light grid lines, and the value of a bar or a point on hover and on tap.

The chat shows the new version of a page after your answer.
