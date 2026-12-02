# Plan: a CSV file shows as a table (#1210)

## Goal

The Files page shows a `.csv` or `.tsv` file as a table. The person sorts it by a column and filters it by each column. Eva adds no dependency.

## Parts

1. `src/frontends/web/client/table-view.ts`: pure code, with unit tests.
   - `parseTable(text, path)`: the header and the rows, or null for a file that is no table.
   - `columnKinds(table)`: number, date or text for each column.
   - `shownRows(table, kinds, sort, filters)`: the rows after the filters and the sort.
2. `src/frontends/web/client/TableView.tsx`: the table, the header buttons, the filter boxes, the row count and the "Show more rows" button.
3. `viewOf` in `code-view.ts` answers `"table"` for `.csv` and `.tsv`. `FileText` and the view items of `FilesView.tsx` use it.
4. Styles in `src/frontends/web/styles.css`, with the EVE tokens.
5. A demo CSV file in `test/e2e/serve-demo.ts`, and a browser test in `test/e2e/web-ui.spec.ts`.
6. `docs/guide/reference.md`.

## Gaps and decisions

The issue lists each decision. Two reviewers of the issue found the gaps, and each one has an answer there. No gap is open.

- **The parser.** Own code, as `code-view.ts` does for JSON and code. It follows RFC 4180: a quoted cell can hold the separator, a line break and a doubled quote.
- **The separator.** `.tsv` uses a tab. A `.csv` file takes the comma, the semicolon or the tab that the first line holds most often outside quotes.
- **Number and date columns.** The issue gives the forms. Eva decides for the whole column, so one column never mixes two readings.
- **Wrap long lines.** It wraps the cells.
- **Not a table.** An empty file or a quote that never closes shows as plain text, with no "Show plain text" item.
- **Size.** A text file is 1 MB at most. The parse reads each letter once. The page draws 200 rows, and 200 more at each press.
