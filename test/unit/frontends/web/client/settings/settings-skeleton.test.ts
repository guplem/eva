import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsSkeleton } from "../../../../../../src/frontends/web/client/settings/SettingsSkeleton.tsx";

test("the skeleton of the settings is busy, and has no status without a label", () => {
  const markup = renderToStaticMarkup(createElement(SettingsSkeleton, {}));
  expect(markup).toContain('aria-busy="true"');
  expect(markup).not.toContain('role="status"');
});
