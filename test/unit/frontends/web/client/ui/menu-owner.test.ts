import { describe, expect, test } from "bun:test";
import { menuOwnerOf } from "../../../../../../src/frontends/web/client/ui/menu-owner.ts";

/** A small element: a tag, its attributes and its parent. The selectors here are a tag or `[attribute]`. */
class FakeElement {
  constructor(
    readonly tag: string,
    readonly parentElement: FakeElement | null,
    private readonly attributes: Record<string, string> = {},
  ) {}

  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }

  matches(selector: string): boolean {
    const attribute = /^\[(.+)\]$/.exec(selector)?.[1];
    return attribute === undefined ? this.tag === selector : attribute in this.attributes;
  }

  closest(selector: string): FakeElement | null {
    return this.matches(selector) ? this : (this.parentElement?.closest(selector) ?? null);
  }

  contains(other: FakeElement): boolean {
    for (let node: FakeElement | null = other; node !== null; node = node.parentElement) if (node === this) return true;
    return false;
  }
}

const ownerOf = (target: FakeElement): FakeElement | null =>
  menuOwnerOf(target as unknown as Element) as unknown as FakeElement | null;

describe("menuOwnerOf", () => {
  const page = new FakeElement("main", null, { "data-context-menu": "true" });
  const answer = new FakeElement("div", page, { "data-context-menu": "a" });
  const link = new FakeElement("a", answer);
  const code = new FakeElement("code", link);
  const text = new FakeElement("p", answer);

  test("a part that matches the selector belongs to the element with that selector", () => {
    expect(ownerOf(link)).toBe(answer);
    expect(ownerOf(code)).toBe(answer);
  });

  test("another part goes to the menu further out", () => {
    expect(ownerOf(text)).toBe(page);
    expect(ownerOf(new FakeElement("p", new FakeElement("div", null, { "data-context-menu": "a" })))).toBeNull();
  });

  test("a link outside the element does not count", () => {
    const outerLink = new FakeElement("a", page);
    const inner = new FakeElement("div", outerLink, { "data-context-menu": "a" });
    expect(ownerOf(new FakeElement("span", inner))).toBe(page);
  });
});
