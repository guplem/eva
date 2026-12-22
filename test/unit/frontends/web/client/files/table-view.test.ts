import { describe, expect, test } from "bun:test";
import {
  columnKinds,
  parseTable,
  shownRows,
  type Table,
} from "../../../../../../src/frontends/web/client/files/table-view.ts";

const tableOf = (text: string, path = "data.csv"): Table => {
  const table = parseTable(text, path);
  if (table === null) throw new Error("The text is no table.");
  return table;
};

describe("parseTable: the header and the rows of a CSV file (#1210)", () => {
  test("the first row is the header, and each other row is a row of cells", () => {
    expect(tableOf("name,amount\nMilk,1.20\nBread,2\n")).toEqual({
      header: ["name", "amount"],
      rows: [
        ["Milk", "1.20"],
        ["Bread", "2"],
      ],
    });
  });

  test("a quoted cell keeps its comma, its line break and its doubled quote", () => {
    expect(tableOf('name,note\n"Corner bakery, north","line one\nline two"\n"say ""hi""",x').rows).toEqual([
      ["Corner bakery, north", "line one\nline two"],
      ['say "hi"', "x"],
    ]);
  });

  test("a file with semicolons or tabs shows its columns apart", () => {
    expect(tableOf("date;amount\n01/02/2025;1,50\n").rows).toEqual([["01/02/2025", "1,50"]]);
    expect(tableOf("date\tamount\n2025-01-02\t3\n").rows).toEqual([["2025-01-02", "3"]]);
  });

  test("the decimal commas of a file with semicolons do not choose the separator", () => {
    expect(tableOf("price;qty\n1,50;2,5\n3,5;4,5\n")).toEqual({
      header: ["price", "qty"],
      rows: [
        ["1,50", "2,5"],
        ["3,5", "4,5"],
      ],
    });
    expect(tableOf("a;b;c\n1,5;2,5;3,5\n1,5;2,5;3,5\n").header).toEqual(["a", "b", "c"]);
  });

  test("a title line before the header does not choose the separator", () => {
    expect(tableOf("Statement; July\ndate,amount\n2025-07-01,5\n2025-07-02,6\n").rows).toEqual([
      ["date", "amount"],
      ["2025-07-01", "5"],
      ["2025-07-02", "6"],
    ]);
  });

  test("a quote in the middle of a cell is a letter, also for the choice of the separator", () => {
    expect(tableOf('Width 5";Height;Depth\n1;2;3\n')).toEqual({
      header: ['Width 5"', "Height", "Depth"],
      rows: [["1", "2", "3"]],
    });
  });

  test("a lone carriage return ends a line, as in an old Mac export", () => {
    expect(tableOf("a,b\r1,2\r3,4")).toEqual({
      header: ["a", "b"],
      rows: [
        ["1", "2"],
        ["3", "4"],
      ],
    });
  });

  test("a separator inside a quoted header does not count", () => {
    expect(tableOf('"a;b;c;d",x,y\n1,2,3\n').header).toEqual(["a;b;c;d", "x", "y"]);
  });

  test("a .tsv file uses the tab, so a comma stays in its cell", () => {
    expect(tableOf("name\tnote\nMilk\tfresh, cold\n", "list.TSV").rows).toEqual([["Milk", "fresh, cold"]]);
  });

  test("Windows line ends and a byte order mark leave no trace", () => {
    expect(tableOf("﻿name,amount\r\nMilk,1\r\n")).toEqual({ header: ["name", "amount"], rows: [["Milk", "1"]] });
  });

  test("an empty line is no row", () => {
    expect(tableOf("a,b\n\n1,2\n\n").rows).toEqual([["1", "2"]]);
  });

  test("a short row gets empty cells, and a column with no name gets its number", () => {
    expect(tableOf("a,,c\n1\n1,2,3,4\n")).toEqual({
      header: ["a", "Column 2", "c", "Column 4"],
      rows: [
        ["1", "", "", ""],
        ["1", "2", "3", "4"],
      ],
    });
  });

  test("an empty file, and a quote that never closes, are no table", () => {
    expect(parseTable("", "data.csv")).toBeNull();
    expect(parseTable("  \n\n", "data.csv")).toBeNull();
    expect(parseTable('a,b\n"open,2\n3,4\n', "data.csv")).toBeNull();
  });

  test("a header with no row is a table", () => {
    expect(tableOf("a,b\n")).toEqual({ header: ["a", "b"], rows: [] });
  });
});

describe("columnKinds: how each column sorts", () => {
  test("numbers, dates and text each get their kind", () => {
    const table = tableOf("when,amount,what\n2025-01-02T10:00,-6.50,Milk\n2025-01-03,474.00,Bread\n");
    expect(columnKinds(table).map((kind) => kind.kind)).toEqual(["date", "number", "text"]);
  });

  test("an empty cell does not change the kind, and a column of empty cells is text", () => {
    const table = tableOf("amount,empty\n1,\n,\n3,\n");
    expect(columnKinds(table).map((kind) => kind.kind)).toEqual(["number", "text"]);
  });

  test("versions, addresses and identifiers are text, so their sort does not read them as amounts", () => {
    const kindOf = (text: string): string | undefined => columnKinds(tableOf(text))[0]?.kind;
    expect(kindOf("version\n1.2.3\n1.10.0\n")).toBe("text");
    expect(kindOf("address\n192.168.1.10\n10.0.0.1\n")).toBe("text");
    // A leading zero is part of an identifier, and a float cannot hold more than 15 digits.
    expect(kindOf("code\n0012\n12\n")).toBe("text");
    expect(kindOf("account\n12345678901234567890\n12345678901234567889\n")).toBe("text");
    expect(kindOf("phone\n555 1234\n555 0199\n")).toBe("text");
  });

  test("groups of thousands, a space between them and a long fraction are numbers", () => {
    const kindOf = (text: string): string | undefined => columnKinds(tableOf(text))[0]?.kind;
    expect(kindOf("amount\n1.234.567\n0,5\n-0,25\n")).toBe("number");
    expect(kindOf("value\n0.30000000000000004\n10\n-6.5\n")).toBe("number");
    expect(sorted("amount;x\n1 234,50 €;a\n- 20;b\n999;c\n", "up")).toEqual(["- 20", "999", "1 234,50 €"]);
  });

  test("one cell that is no number makes the column text", () => {
    expect(columnKinds(tableOf("amount\n1\nn/a\n"))[0]?.kind).toBe("text");
  });
});

/** The cells of one column after a sort. */
const sorted = (text: string, direction: "up" | "down", column = 0): string[] => {
  const table = tableOf(text);
  return shownRows(table, columnKinds(table), { column, direction }, []).map((row) => row[column] ?? "");
};

describe("shownRows: the sort", () => {
  test("a column of amounts sorts by value, not by letters", () => {
    expect(sorted("amount\n474.00\n-6.50\n10\n9\n", "up")).toEqual(["-6.50", "9", "10", "474.00"]);
    expect(sorted("amount\n474.00\n-6.50\n10\n9\n", "down")).toEqual(["474.00", "10", "9", "-6.50"]);
  });

  test("a comma can be the decimal mark, and a point can group thousands", () => {
    expect(sorted("amount;x\n1.234,56;a\n20,5;b\n-3;c\n", "up")).toEqual(["-3", "20,5", "1.234,56"]);
    expect(sorted('amount,x\n"1,234.56",a\n20.5,b\n', "up")).toEqual(["20.5", "1,234.56"]);
  });

  test("a comma with another count of digits than 3 is a decimal mark for the whole column", () => {
    expect(sorted("amount;x\n1,500;a\n1,25;b\n2;c\n", "up")).toEqual(["1,25", "1,500", "2"]);
  });

  test("when each number fits both readings, the comma groups thousands", () => {
    expect(sorted('amount,x\n"1,234",a\n5,b\n', "up")).toEqual(["5", "1,234"]);
  });

  test("a currency sign and a percent sign stay out of the value", () => {
    expect(sorted("amount\n€ 10\n9 €\n$100\n-5%\n", "up")).toEqual(["-5%", "9 €", "€ 10", "$100"]);
  });

  test("a date with the day first sorts by time", () => {
    expect(sorted("when\n01/03/2025\n15/01/2025\n31.12.2024 23:59\n", "up")).toEqual([
      "31.12.2024 23:59",
      "15/01/2025",
      "01/03/2025",
    ]);
  });

  test("a column with a date that cannot be day first reads the month first", () => {
    expect(sorted("when\n02/01/2025\n01/31/2025\n", "up")).toEqual(["01/31/2025", "02/01/2025"]);
  });

  test("a date that no calendar has makes the column text", () => {
    expect(columnKinds(tableOf("when\n31/31/2025\n"))[0]?.kind).toBe("text");
  });

  test("a time that no clock has makes the column text", () => {
    expect(columnKinds(tableOf("when\n2025-01-01 10:99\n2025-01-01 11:00\n"))[0]?.kind).toBe("text");
  });

  test("the time zone of a date counts", () => {
    expect(sorted("when\n2025-01-02T00:00+10:00\n2025-01-01T23:00-10:00\n2025-01-01T12:00Z\n", "up")).toEqual([
      "2025-01-01T12:00Z",
      "2025-01-02T00:00+10:00",
      "2025-01-01T23:00-10:00",
    ]);
  });

  test("the time of a date counts", () => {
    expect(sorted("when\n2025-01-02T10:00\n2025-01-02 09:30:10\n2025-01-01\n", "down")).toEqual([
      "2025-01-02T10:00",
      "2025-01-02 09:30:10",
      "2025-01-01",
    ]);
  });

  test("text sorts in any letter case, and a number inside it counts as a number", () => {
    expect(sorted("name\nfile10\nBeta\nfile2\nalpha\n", "up")).toEqual(["alpha", "Beta", "file2", "file10"]);
  });

  test("an empty cell comes last in both directions", () => {
    const table = tableOf("amount,name\n2,b\n,a\n1,c\n");
    const kinds = columnKinds(table);
    expect(shownRows(table, kinds, { column: 0, direction: "up" }, []).map((row) => row[1])).toEqual(["c", "b", "a"]);
    expect(shownRows(table, kinds, { column: 0, direction: "down" }, []).map((row) => row[1])).toEqual(["b", "c", "a"]);
  });

  test("equal cells keep the order of the file, and the table itself never changes", () => {
    const table = tableOf("kind,name\nb,1\na,2\nb,3\na,4\n");
    const rows = shownRows(table, columnKinds(table), { column: 0, direction: "up" }, []);
    expect(rows.map((row) => row[1])).toEqual(["2", "4", "1", "3"]);
    expect(table.rows.map((row) => row[1])).toEqual(["1", "2", "3", "4"]);
  });

  test("with no sort, the rows keep the order of the file", () => {
    const table = tableOf("n\n3\n1\n2\n");
    expect(shownRows(table, columnKinds(table), null, [])).toEqual(table.rows);
  });
});

describe("shownRows: the filters", () => {
  const table = tableOf("type,place\nCard Payment,Example Market\nTransfer,Example Rail\nCard Payment,Example Rail\n");
  const kinds = columnKinds(table);

  test("a filter keeps the rows whose cell holds the text, in any letter case", () => {
    expect(shownRows(table, kinds, null, ["card"])).toEqual([
      ["Card Payment", "Example Market"],
      ["Card Payment", "Example Rail"],
    ]);
  });

  test("two filters keep only the rows that match both", () => {
    expect(shownRows(table, kinds, null, [" CARD ", "rail"])).toEqual([["Card Payment", "Example Rail"]]);
  });

  test("an empty filter keeps each row, and a filter can leave no row", () => {
    expect(shownRows(table, kinds, null, ["", "  "])).toEqual(table.rows);
    expect(shownRows(table, kinds, null, ["", "lidl"])).toEqual([]);
  });

  test("the filters and the sort work together", () => {
    expect(shownRows(table, kinds, { column: 1, direction: "up" }, ["card"]).map((row) => row[1])).toEqual([
      "Example Market",
      "Example Rail",
    ]);
  });
});
