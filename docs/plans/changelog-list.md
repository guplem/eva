# Plan: the changelog lists every pull request (#1214)

## Goal

Settings > Changelog shows every change of each release as a list, with no folded block. Each line drops its commit type and ends with its pull request number as a link.

## Changes

1. `src/core/updates/release-policy.ts`: `ChangelogEntry` gets `sections`, a list of `{ title, changes }`. Each change is `{ text, pullRequest }`. The text has no commit type and starts with a capital letter. `pullRequest` is the number from the trailing `(#N)`, or null. The entry drops `headline` and `changes`, which only the changelog dialog reads.
2. `src/frontends/web/client/update-words.ts`: add `pullRequestPage(number)`, next to `releasePage`.
3. `src/frontends/web/client/ChangelogDialog.tsx`: remove the headline and the `<details>` block. Show each section title and a bulleted list. End each line with a link `#N` that opens the pull request in a new tab. A release with no change says "No listed changes."
4. `src/frontends/web/updates.css`: the pull request links sit above the row link, like the old toggle, so a tap on them opens the pull request.
5. Tests: the unit test of `changelogEntries` and the e2e test "the changelog lists each release with its own changes".
6. Docs: `docs/guide/reference.md` does not describe the changelog, so it needs no change.

## Gaps and decisions

- **Drop the commit type:** yes. `releaseHeadline` already does this for a known type only, so a hand-written line keeps its first word. Reuse that rule. Source: the code.
- **Keep the sections:** yes. A breaking change must stand out (`releaseSummary` lists breaking changes first). Source: the code.
- **Headline in the changelog:** remove it. The list shows the first change already. The "Update to a version" dialog keeps its headline. Source: the issue.
- **Old field names in the API:** the web client and the core ship in one executable, so no old client reads the new answer. These fields are not in the schema list of `AGENTS.md`. Source: `AGENTS.md`.
