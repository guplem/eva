import { describe, expect, test } from "bun:test";
import {
  contractColours,
  frameAddress,
  frameRefreshMs,
  framePolicy,
  noticeReconnect,
  onReconnect,
  pageScheme,
  refreshDue,
} from "../../../../../../src/frontends/web/client/widgets/widget-frames.ts";

describe("the grid's tokens", () => {
  test("send the person's mode, or else the system's", () => {
    expect(pageScheme("dark", false)).toBe("dark");
    expect(pageScheme("light", true)).toBe("light");
    expect(pageScheme(null, true)).toBe("dark");
    expect(pageScheme(null, false)).toBe("light");
  });

  test("send the contract colours that the page has", () => {
    const page: Record<string, string> = { "--bg": " oklch(0.97 0.008 245) ", "--ink": "#111111", "--h": "245" };
    expect(contractColours((name) => page[name] ?? "")).toEqual({
      "--bg": "oklch(0.97 0.008 245)",
      "--ink": "#111111",
    });
  });

  test("send a colour made of variables without the empty comments that the browser puts between them", () => {
    // Chromium computes `oklch(var(--l) var(--c) var(--h))` as this text, which the core refuses.
    const page: Record<string, string> = { "--accent": "oklch(0.707/**/0.164/**/245.1)" };
    expect(contractColours((name) => page[name] ?? "")).toEqual({ "--accent": "oklch(0.707 0.164 245.1)" });
  });

  test("give the size in the address, and ask again each minute, so an installed update shows soon", () => {
    expect(frameRefreshMs).toBe(60_000);
    expect(frameAddress("/widgets/abc/index.html", "full")).toBe("/widgets/abc/index.html?size=full");
    expect(refreshDue(null, 0)).toBe(true);
    expect(refreshDue(1_000, 1_000 + frameRefreshMs - 1)).toBe(false);
    expect(refreshDue(1_000, 1_000 + frameRefreshMs)).toBe(true);
  });

  test("narrow the page's frames to the widget paths and to the PDFs that the page holds (#1064)", () => {
    expect(framePolicy("http://127.0.0.1:7420")).toBe("frame-src http://127.0.0.1:7420/widgets/ blob:");
  });

  test("tell each grid of a reconnect, until it stops listening", () => {
    let heard = 0;
    const stop = onReconnect(() => {
      heard += 1;
    });
    noticeReconnect();
    stop();
    noticeReconnect();
    expect(heard).toBe(1);
  });
});
