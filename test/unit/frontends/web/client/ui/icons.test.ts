import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Icon, iconNames, type IconName } from "../../../../../../src/frontends/web/client/ui/icons.tsx";

// The icons of the EVE design reference: the ones that issue 164 asks for, and the ones added after.
const designIcons: readonly IconName[] = [
  "chat",
  "folder",
  "briefcase",
  "clock",
  "gear",
  "plus",
  "search",
  "send",
  "clip",
  "camera",
  "image",
  "check",
  "x",
  "file",
  "pen",
  "term",
  "fork",
  "branch",
  "sync",
  "more",
  "menu",
  "back",
  "bolt",
  "shield",
  "phone",
  "laptop",
  "alert",
  "wifi-off",
  "ban",
  "download",
  "copy",
  "sun",
  "moon",
  "bell",
  "globe",
  "key",
  "calendar",
  "chart",
  "tiles",
  "move",
  "resize",
  "down",
  "up",
  "restart",
  "palette",
  "trash",
  "info",
  "book",
  "help",
  "lock",
  "eye",
  "external",
  "link",
  "forward",
  "play",
  "stop",
  "pause",
  "speaker",
  "user",
  "home",
  "mic",
  "expand",
  "shrink",
  "wrap",
  "formatted",
  "form",
  "code",
  "panel",
  "star",
  "bookmark",
  "pin",
  "command",
  "wand",
  "clipboard",
  "todo",
  "archive",
  "case",
  "people",
  "box",
  "paw",
  "timeline",
  "bubbles",
  "orbit",
  "panes",
  "kalimba",
  "halo",
  "aurora",
  "gem",
  "pulse",
  "cube",
  "eve",
];

function render(name: IconName, label?: string): string {
  return renderToStaticMarkup(createElement(Icon, label === undefined ? { name } : { name, label }));
}

describe("Icon", () => {
  test("the set has each icon of the design, and no other", () => {
    expect([...iconNames].sort()).toEqual([...designIcons].sort());
  });

  test("each icon is a line drawing on a 24 px grid in the colour of the text", () => {
    // One `<svg>` wraps every drawing, so its attributes need one check.
    const svg = render("chat");
    expect(svg).toStartWith('<svg class="icon"');
    expect(svg).toContain('viewBox="0 0 24 24"');
    expect(svg).toContain('fill="none"');
    expect(svg).toContain('stroke="currentColor"');
    expect(svg).toContain('stroke-width="1.8"');
    expect(svg).toContain('stroke-linecap="round"');
    expect(svg).toContain('stroke-linejoin="round"');
    for (const name of designIcons) expect(render(name), name).toMatch(/<(path|circle|rect) /);
  });

  test("the gear is a cog with teeth, so it does not look like the sun", () => {
    const gear = render("gear");
    expect(gear).not.toEqual(render("sun"));
    expect(gear).toMatch(/<path d="M[^"]+z"/);
  });

  test("send is a line arrow that points up, of the same family as the other line icons", () => {
    const send = render("send");
    expect(send).toContain('<path d="M12 19V5.5M6 11l6-6 6 6"');
    expect(send).not.toContain('fill="currentColor"');
    expect(send).not.toContain("rotate(");
  });

  test("eve is EVE's black visor with two glowing eyes, so it reads as Eva at 14 px", () => {
    const eve = render("eve");
    expect(eve).toMatch(/<path d="M12 3A10 9.9[^"]+z" style="fill:var\(--visor2\)[^"]*"/);
    expect(eve.match(/<ellipse [^>]*style="fill:var\(--eye\)[^"]*"/g)).toHaveLength(2);
  });

  test("the icons of the Life pages each look different from the icons that they could be taken for", () => {
    expect(render("people")).not.toEqual(render("user"));
    expect(render("box")).not.toEqual(render("archive"));
    expect(render("box")).not.toEqual(render("cube"));
    expect(render("case")).not.toEqual(render("clipboard"));
    expect(render("timeline")).not.toEqual(render("calendar"));
  });

  test("a box with a check says things to do, apart from the clipboard of the prompts and the steps of a case (#1569)", () => {
    const todo = render("todo");
    expect(todo.match(/<path /g)).toHaveLength(2);
    for (const other of ["clipboard", "case", "check", "command"] as const) expect(todo).not.toEqual(render(other));
  });

  test("an icon without a name is hidden from a screen reader", () => {
    const svg = render("menu");
    expect(svg).toContain('aria-hidden="true"');
    expect(svg).not.toContain("role=");
  });

  test("an icon with a name is an image with that name", () => {
    const svg = render("check", "Passed");
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-label="Passed"');
    expect(svg).not.toContain("aria-hidden");
  });
});
