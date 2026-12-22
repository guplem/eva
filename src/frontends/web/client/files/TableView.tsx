/**
 * A CSV or TSV file as a table on the Files page (#1210). A press on a column name sorts the rows,
 * and the box under it filters them. The sort and the filters change only the view, never the file.
 */
import { useMemo, useRef, useState, type ReactElement } from "react";
import { Icon } from "../ui/icons.tsx";
import { columnKinds, shownRows, type Table, type TableSort } from "./table-view.ts";

/** A browser draws each cell: more rows at once slow a phone. The button adds this count again. */
export const tableRowStep = 200;

/**
 * With "Wrap long lines", a cell or a column name of more than 40 letters breaks into lines.
 * Keep it in step with `.files-table.wrap .long` in `styles/files.css`.
 */
const longCell = 40;

/** The classes of a cell: a number lines up at the right, and a long cell can wrap. */
function cellClass(number: boolean, cell: string): string | undefined {
  if (number) return "number";
  return cell.length > longCell ? "long" : undefined;
}

/** Up, then down, then the order of the file. */
function nextSort(sort: TableSort | null, column: number): TableSort | null {
  if (sort?.column !== column) return { column, direction: "up" };
  return sort.direction === "up" ? { column, direction: "down" } : null;
}

const sortWords = { up: "ascending", down: "descending" } as const;

export function TableView({ table, wrap }: { readonly table: Table; readonly wrap: boolean }): ReactElement {
  const [sort, setSort] = useState<TableSort | null>(null);
  const [filters, setFilters] = useState<readonly string[]>([]);
  const [limit, setLimit] = useState(tableRowStep);
  const kinds = useMemo(() => columnKinds(table), [table]);
  const rows = useMemo(() => shownRows(table, kinds, sort, filters), [table, kinds, sort, filters]);
  const filtered = filters.some((filter) => filter.trim() !== "");
  const total = table.rows.length;
  const drawn = rows.slice(0, limit);

  const box = useRef<HTMLDivElement>(null);
  const clearFilters = (): void => {
    setFilters([]);
    // The button goes away with the filters, so the focus moves to the first filter box.
    box.current?.querySelector("input")?.focus();
  };
  const more = Math.min(tableRowStep, rows.length - limit);

  const setFilter = (column: number, text: string): void => {
    const next = table.header.map((_, index) => (index === column ? text : (filters[index] ?? "")));
    setFilters(next);
    // The first rows of the new answer show, not row 400 of a list that now has 12.
    setLimit(tableRowStep);
  };

  return (
    <div className="files-table-view">
      <div className="files-table-status">
        <span role="status" className="files-size">
          {filtered ? `${rows.length} of ${total} rows` : total === 1 ? "1 row" : `${total} rows`}
        </span>
        {filtered && (
          <button className="ghost" onClick={clearFilters}>
            <Icon name="x" />
            Clear the filters
          </button>
        )}
      </div>
      <div className="files-table-scroll" ref={box}>
        <table className={wrap ? "files-table wrap" : "files-table"}>
          <thead>
            <tr>
              {table.header.map((name, column) => {
                const direction = sort?.column === column ? sort.direction : null;
                return (
                  <th
                    key={column}
                    scope="col"
                    aria-sort={direction === null ? "none" : sortWords[direction]}
                    className={cellClass(kinds[column]?.kind === "number", name)}
                  >
                    <button className="files-table-sort" onClick={() => setSort(nextSort(sort, column))}>
                      <span>{name}</span>
                      {/* The arrow keeps its room with no sort, so a press does not move the columns. */}
                      <Icon name={direction === "down" ? "down" : "up"} className={direction === null ? "idle" : ""} />
                    </button>
                    <input
                      type="search"
                      className="files-table-filter"
                      aria-label={`Filter ${name}`}
                      placeholder="Filter"
                      value={filters[column] ?? ""}
                      onChange={(event) => setFilter(column, event.target.value)}
                    />
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {drawn.map((row, index) => (
              <tr key={index}>
                {row.map((cell, column) => (
                  <td key={column} className={cellClass(kinds[column]?.kind === "number", cell)}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && (
        <p role="status" className="files-table-empty">
          {total === 0 ? "This table has no rows." : "No row matches the filters."}
        </p>
      )}
      {rows.length > limit && (
        <div className="files-table-more">
          <button onClick={() => setLimit(limit + tableRowStep)}>
            {more === 1 ? "Show 1 more row" : `Show ${more} more rows`}
          </button>
          <span className="files-size">
            {limit} of {rows.length} rows show
          </span>
        </div>
      )}
    </div>
  );
}
