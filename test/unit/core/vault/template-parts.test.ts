import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertCenter } from "../../../../src/core/alerts/alert-center.ts";
import type { PartState, TemplatePart } from "../../../../src/core/vault/template-alignment.ts";
import { TemplateParts, type TemplatePartsOptions } from "../../../../src/core/vault/template-parts.ts";

let vault: string;
let hub: boolean;
let state: PartState;
let calls: string[];

const parts = (): TemplatePart[] => [
  { path: ".eva/a.md", kind: "guide", name: "a", state, updatedAt: null, newText: null },
];

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-template-parts-"));
  hub = true;
  state = "differs";
  calls = [];
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function make(change: Partial<TemplatePartsOptions> = {}): { open: () => string[]; service: TemplateParts } {
  const alerts = new AlertCenter({ now: () => new Date("2026-10-17T10:00:00Z") });
  const answer = (call: string): TemplatePart[] => {
    calls.push(call);
    return parts();
  };
  const service = new TemplateParts({
    alignment: {
      list: parts,
      align: () => answer("align"),
      useNew: (path) => answer(`new ${path}`),
      keepMine: (path) => answer(`mine ${path}`),
    },
    vaultPath: vault,
    isHub: () => hub,
    alerts,
    logger: { log: (level, message) => calls.push(`${level}: ${message}`) },
    ...change,
  });
  return { open: () => alerts.openAlerts().map((alert) => alert.key), service };
}

describe("TemplateParts", () => {
  test("with no vault there are no parts and no choice", () => {
    const { open, service } = make({ alignment: null, vaultPath: null });
    expect(service.list()).toBeNull();
    expect(() => service.choose("a", "new")).toThrow("No vault");
    service.align();
    service.notice();
    expect(open()).toEqual([]);
  });

  test("a choice on the hub ends the alert, and a satellite may not choose", () => {
    const { open, service } = make();
    service.notice();
    expect(open()).toEqual(["template_alignment"]);
    state = "current";
    service.choose("a", "new");
    expect(open()).toEqual([]);
    service.choose("b", "mine");
    expect(calls).toEqual(["new a", "mine b"]);
    hub = false;
    expect(service.list()?.canChoose).toBe(false);
    expect(() => service.choose("a", "new")).toThrow("Only the hub");
  });

  test("only the hub aligns, and never on the branch of a vault upgrade", () => {
    const { open, service } = make();
    hub = false;
    service.align();
    hub = true;
    mkdirSync(join(vault, ".git"));
    writeFileSync(join(vault, ".git", "HEAD"), "ref: refs/heads/upgrade-v3\n");
    service.align();
    expect(calls).toEqual([]);
    writeFileSync(join(vault, ".git", "HEAD"), "ref: refs/heads/main\n");
    service.align();
    expect(calls).toEqual(["align"]);
    expect(open()).toEqual(["template_alignment"]);
  });

  test("a refused alignment goes to the log", () => {
    const refuse = (): never => {
      throw new Error("ahead");
    };
    const { open, service } = make({ alignment: { list: parts, align: refuse, useNew: refuse, keepMine: refuse } });
    service.align();
    expect(calls).toEqual(["warn: The template alignment did not run."]);
    expect(open()).toEqual([]);
  });

  test("the alert goes when this machine is no longer the hub", () => {
    const { open, service } = make();
    service.notice();
    service.clearProblem();
    expect(open()).toEqual([]);
    service.notice();
    hub = false;
    service.notice();
    expect(open()).toEqual([]);
  });
});
