import { describe, expect, test } from "bun:test";
import { treeFormatOf } from "../../../../../../src/frontends/web/client/text/code-view.ts";
import {
  countNodes,
  isOpen,
  itemsLabel,
  parseTree,
  startFolds,
  toggled,
  type TreeNode,
} from "../../../../../../src/frontends/web/client/files/tree-view.ts";

/** The lines of a tree with every node open: an indent of two spaces for each level. */
function lines(nodes: readonly TreeNode[] | null, depth = 0): string[] {
  if (nodes === null) return ["null"];
  const indent = "  ".repeat(depth);
  const textOf = (tokens: TreeNode["head"]): string => tokens.map((token) => token.text).join("");
  return nodes.flatMap((node) =>
    node.children === null
      ? [indent + textOf(node.head)]
      : [indent + textOf(node.head), ...lines(node.children, depth + 1), indent + textOf(node.tail)],
  );
}

describe("treeFormatOf: the files that show as a tree (#1381)", () => {
  test("the JSON family, the files of JSON lines and the XML family", () => {
    for (const name of ["a.json", "A.JSON", "map.geojson", "app.webmanifest", "notes.ipynb", "trace.har"])
      expect(treeFormatOf(name)).toBe("json");
    expect(treeFormatOf("log.jsonl")).toBe("jsonLines");
    expect(treeFormatOf("log.ndjson")).toBe("jsonLines");
    for (const name of ["a.xml", "feed.rss", "feed.atom", "s.xsd", "s.xsl", "s.xslt", "Info.plist", "o.opml"])
      expect(treeFormatOf(name)).toBe("xml");
    expect(treeFormatOf("Trips/walk.GPX")).toBe("xml");
    expect(treeFormatOf("place.kml")).toBe("xml");
  });

  test("any other file is no tree", () => {
    for (const name of ["a.yaml", "a.jsonc", "page.html", "logo.svg", "json", ".xml", "notes.txt"])
      expect(treeFormatOf(name)).toBeNull();
  });
});

describe("parseTree: JSON", () => {
  test("each object and list is a node with children, and each value is a leaf", () => {
    expect(lines(parseTree('{"a":[1,2],"b":{"c":null},"d":"x"}', "a.json"))).toEqual([
      "{",
      '  "a": [',
      "    1",
      "    2",
      "  ]",
      '  "b": {',
      '    "c": null',
      "  }",
      '  "d": "x"',
      "}",
    ]);
  });

  test("each token has its kind, so the tree takes the colours of code", () => {
    const [root] = parseTree('{"a":"x","b":1.5,"c":true}', "a.json") ?? [];
    expect(root?.children?.map((node) => node.head)).toEqual([
      [
        { kind: "key", text: '"a"' },
        { kind: "plain", text: ": " },
        { kind: "string", text: '"x"' },
      ],
      [
        { kind: "key", text: '"b"' },
        { kind: "plain", text: ": " },
        { kind: "number", text: "1.5" },
      ],
      [
        { kind: "key", text: '"c"' },
        { kind: "plain", text: ": " },
        { kind: "keyword", text: "true" },
      ],
    ]);
  });

  test("each value and key stays as written, so the view never changes the data", () => {
    expect(lines(parseTree('{"2":12345678901234567890,"1":1.50,"1":"a, b: [c]"}', "a.json"))).toEqual([
      "{",
      '  "2": 12345678901234567890',
      '  "1": 1.50',
      '  "1": "a, b: [c]"',
      "}",
    ]);
  });

  test("an empty object or list is a leaf, and a string in a list is no key", () => {
    expect(lines(parseTree('{ "a" : { }, "b": [ ], "c": ["k", "say \\"hi\\""] }', "a.json"))).toEqual([
      "{",
      '  "a": {}',
      '  "b": []',
      '  "c": [',
      '    "k"',
      '    "say \\"hi\\""',
      "  ]",
      "}",
    ]);
  });

  test("a file with one value alone is one leaf", () => {
    expect(lines(parseTree(' "only" ', "a.json"))).toEqual(['"only"']);
    expect(lines(parseTree("12", "a.json"))).toEqual(["12"]);
  });

  test("a byte-order mark at the start, as Windows tools write it, is no error", () => {
    expect(lines(parseTree('\uFEFF{"a":1}', "a.json"))).toEqual(["{", '  "a": 1', "}"]);
    expect(lines(parseTree('\uFEFF{"a":1}\n[2]', "a.jsonl"))).toEqual(["{", '  "a": 1', "}", "[", "  2", "]"]);
    expect(lines(parseTree("\uFEFF<a/>", "a.xml"))).toEqual(["<a/>"]);
  });

  test("a text that is no JSON gives no tree", () => {
    expect(parseTree('{"a":', "a.json")).toBeNull();
    expect(parseTree("", "a.json")).toBeNull();
    expect(parseTree("{'a': 1}", "a.json")).toBeNull();
  });

  test("a very deep file gives a tree or none, and never an error", () => {
    const deep = `${"[".repeat(200_000)}${"]".repeat(200_000)}`;
    expect(() => parseTree(deep, "a.json")).not.toThrow();
    const nested = `${"[".repeat(500)}1${"]".repeat(500)}`;
    expect(countNodes(parseTree(nested, "a.json") ?? [])).toBe(501);
  });
});

describe("parseTree: JSON lines", () => {
  test("each line is a tree of its own, and an empty line counts for nothing", () => {
    expect(lines(parseTree('{"a":1}\n\n[2]\r\n"three"\n', "log.jsonl"))).toEqual([
      "{",
      '  "a": 1',
      "}",
      "[",
      "  2",
      "]",
      '"three"',
    ]);
  });

  test("one bad line, or no line at all, gives no tree", () => {
    expect(parseTree('{"a":1}\n{"a":\n', "log.ndjson")).toBeNull();
    expect(parseTree("\n \n", "log.jsonl")).toBeNull();
  });
});

describe("parseTree: XML", () => {
  test("each element is a node, with its attributes in its first line", () => {
    const text = `<?xml version="1.0"?>
<!-- the trips -->
<trips year="2027" open='yes'>
  <trip id="1">
    <name>North coast</name>
    <days>4</days>
  </trip>
  <trip id="2"/>
  <empty></empty>
</trips>
`;
    expect(lines(parseTree(text, "trips.xml"))).toEqual([
      '<?xml version="1.0"?>',
      "<!-- the trips -->",
      `<trips year="2027" open='yes'>`,
      '  <trip id="1">',
      "    <name>North coast</name>",
      "    <days>4</days>",
      "  </trip>",
      '  <trip id="2"/>',
      "  <empty></empty>",
      "</trips>",
    ]);
  });

  test("a tag, an attribute name and its value each have their kind", () => {
    const [root] = parseTree('<a id="1">x &amp; y</a>', "a.xml") ?? [];
    expect(root).toEqual({
      head: [
        { kind: "tag", text: "<a" },
        { kind: "plain", text: " " },
        { kind: "key", text: "id" },
        { kind: "plain", text: "=" },
        { kind: "string", text: '"1"' },
        { kind: "tag", text: ">" },
        // The text stays as the file writes it: the reader expands no entity.
        { kind: "plain", text: "x &amp; y" },
        { kind: "tag", text: "</a>" },
      ],
      children: null,
      tail: [],
    });
  });

  test("text beside elements, a comment and a CDATA part are leaves", () => {
    const text = "<p>Hello <b>big</b> world<!-- note --><![CDATA[1 < 2]]></p>";
    expect(lines(parseTree(text, "a.xml"))).toEqual([
      "<p>",
      "  Hello",
      "  <b>big</b>",
      "  world",
      "  <!-- note -->",
      "  <![CDATA[1 < 2]]>",
      "</p>",
    ]);
    const [root] = parseTree(text, "a.xml") ?? [];
    expect(root?.children?.map((node) => node.head[0]?.kind)).toEqual(["plain", "tag", "plain", "comment", "string"]);
  });

  test("a document type, with or without its own rules, is one leaf", () => {
    const text = `<!DOCTYPE note [
  <!ENTITY big "a > b">
]>
<note xmlns:x="urn:example">
  <x:to>Alex</x:to>
</note>`;
    expect(lines(parseTree(text, "a.xml"))).toEqual([
      '<!DOCTYPE note [\n  <!ENTITY big "a > b">\n]>',
      '<note xmlns:x="urn:example">',
      "  <x:to>Alex</x:to>",
      "</note>",
    ]);
  });

  test("a comment inside the rules of a document type can hold a quote or a bracket", () => {
    const text = `<!DOCTYPE a [
<!-- don't ]> -->
<!ENTITY e "v">
]>
<a>&e;</a>`;
    expect(lines(parseTree(text, "a.xml")).at(-1)).toBe("<a>&e;</a>");
  });

  test("a document type that never closes its rules gives no tree at once", () => {
    // Each comment could match in two ways, so the time doubled with each one, and 22 comments froze the tab.
    const text = `<!DOCTYPE a [${"<!--a-->".repeat(40)}`;
    const start = performance.now();
    expect(parseTree(text, "a.xml")).toBeNull();
    expect(performance.now() - start).toBeLessThan(500);
  });

  test("a broken file gives no tree", () => {
    expect(parseTree("<a><b></a></b>", "a.xml")).toBeNull();
    expect(parseTree("<a>", "a.xml")).toBeNull();
    expect(parseTree("</a>", "a.xml")).toBeNull();
    expect(parseTree("<a></a><b></b>", "a.xml")).toBeNull();
    expect(parseTree("just words", "a.xml")).toBeNull();
    expect(parseTree("<a></a> words", "a.xml")).toBeNull();
    expect(parseTree('<a id="1></a>', "a.xml")).toBeNull();
    expect(parseTree("<a>1 < 2</a>", "a.xml")).toBeNull();
    expect(parseTree("<!-- only a comment -->", "a.xml")).toBeNull();
    // An "&" that starts no entity is the most common error of a file written by hand.
    expect(parseTree("<a>Tom & Jerry</a>", "a.xml")).toBeNull();
    expect(parseTree("<a>Tom &amp; Jerry &#38; &#x26; friends</a>", "a.xml")).not.toBeNull();
    expect(parseTree("", "a.xml")).toBeNull();
  });

  test("a file of another kind gives no tree", () => {
    expect(parseTree("a: 1", "a.yaml")).toBeNull();
  });
});

describe("the folds of a tree", () => {
  const small = parseTree('{"a":{"b":{"c":1}}}', "a.json") ?? [];

  test("countNodes counts each node of each level", () => {
    expect(countNodes(small)).toBe(4);
    expect(countNodes([])).toBe(0);
  });

  test("a small tree starts all open", () => {
    const folds = startFolds(countNodes(small));
    expect(isOpen(folds, "0", 0)).toBe(true);
    expect(isOpen(folds, "0.0.0", 2)).toBe(true);
  });

  test("a large tree starts with its first two levels open", () => {
    const folds = startFolds(5000);
    expect(isOpen(folds, "0", 0)).toBe(true);
    expect(isOpen(folds, "0.3", 1)).toBe(true);
    expect(isOpen(folds, "0.3.1", 2)).toBe(false);
  });

  test("a tap folds a node and a second tap opens it again, with no change to the others", () => {
    const start = startFolds(5000);
    const folded = toggled(start, "0.3", 1);
    expect(isOpen(folded, "0.3", 1)).toBe(false);
    expect(isOpen(folded, "0.4", 1)).toBe(true);
    expect(isOpen(toggled(folded, "0.3", 1), "0.3", 1)).toBe(true);
    expect(isOpen(toggled(start, "0.3.1", 2), "0.3.1", 2)).toBe(true);
  });

  test("the label of a folded node counts its items", () => {
    expect(itemsLabel(1)).toBe("1 item");
    expect(itemsLabel(12)).toBe("12 items");
  });
});
