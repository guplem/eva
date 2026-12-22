import { afterEach, beforeEach, expect, test } from "bun:test";
import { WidgetInstalls } from "../../../../src/core/widgets/widget-installs.ts";
import { habitsApproval, habitsId, widgetParts, type WidgetParts } from "../../../support/widget-parts.ts";

const newer = "b".repeat(40);
let parts: WidgetParts;
let installed: string[];

beforeEach(() => {
  parts = widgetParts();
  installed = [];
});
afterEach(() => {
  parts.dispose();
});

function create(fails: (commit: string) => boolean = () => false): WidgetInstalls {
  const install = (_address: unknown, commit: string): Promise<void> => {
    installed.push(commit);
    return fails(commit) ? Promise.reject(new Error("no checkout")) : Promise.resolve();
  };
  return new WidgetInstalls({ approvals: parts.approvals, copies: { install } });
}

test("the widget counts as installing until the step after the checkout ends", async () => {
  const installs = create();
  const seen: boolean[] = [];
  const result = await installs.installCopy(parts.catalog.known(habitsId), newer, () => {
    seen.push(installs.isInstalling(habitsId));
    return Promise.resolve(false);
  });
  expect(result).toBe(false);
  expect(seen).toEqual([true]);
  expect(installs.isInstalling(habitsId)).toBe(false);
});

test("one of two installs that ends leaves the widget installing", async () => {
  const installs = create();
  const address = parts.catalog.known(habitsId);
  let end = (): void => undefined;
  const slow = installs.installCopy(
    address,
    newer,
    () =>
      new Promise((resolve) => {
        end = () => {
          resolve(true);
        };
      }),
  );
  await installs.installCopy(address, newer);
  expect(installs.isInstalling(habitsId)).toBe(true);
  end();
  await slow;
  expect(installs.isInstalling(habitsId)).toBe(false);
});

test("a failed checkout goes back to the approved commit, and still fails", async () => {
  const installs = create((commit) => commit === newer);
  const failed = await installs.installCopy(parts.catalog.known(habitsId), newer).catch((error: unknown) => error);
  expect(failed).toEqual(new Error("no checkout"));
  expect(installed).toEqual([newer, habitsApproval.commit]);
  expect(installs.isInstalling(habitsId)).toBe(false);
});

test("a way back that fails too still gives the first error", async () => {
  const failed = await create(() => true)
    .installCopy(parts.catalog.known(habitsId), newer)
    .catch((error: unknown) => error);
  expect(failed).toEqual(new Error("no checkout"));
  expect(installed).toHaveLength(2);
});
