import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveGitHubAccount } from "../../../../src/core/instance/commit-identity.ts";
import { TrustStore } from "../../../../src/core/projects/clones.ts";
import { TrustedRepositories } from "../../../../src/core/projects/trusted-repositories.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { LiveSettings } from "../../../../src/core/settings/live-settings.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-trust-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

test("Eva trusts the owners of the settings and her own account, from the moment of each change", () => {
  const paths = homePaths(home);
  const live = new LiveSettings({
    paths,
    config: defaultConfig,
    secrets: {},
    redactor: new Redactor(),
    readVaultRemote: () => Promise.resolve(null),
    engines: [],
  });
  const trust = new TrustedRepositories({ store: new TrustStore(paths.trust), paths, live });
  expect(trust.owners()).toEqual([]);
  live.update({ trust: { trustedRepositoryOwners: ["example-org"] } });
  expect(trust.owners()).toEqual(["example-org"]);
  saveGitHubAccount(paths, { id: 1, login: "example-user", name: null });
  expect(trust.owners()).toEqual(["example-org", "example-user"]);
  // The page shows the account on its own, not among the owners that the person typed.
  expect(trust.overview()).toEqual({
    githubAccount: "example-user",
    githubLoggedIn: false,
    owners: ["example-org"],
    answers: [],
  });
});
