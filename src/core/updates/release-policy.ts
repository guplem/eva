/**
 * The person's update policy: which releases Eva installs by herself. Each release is labelled by
 * its version numbers only, as the release workflow raises the major number for every break.
 */
import type { EvaConfig } from "../settings/home.ts";
import { isNewerVersion } from "./version-order.ts";
import {
  detailsEnd,
  detailsStart,
  isConventionalSubject,
  noChangeNotes,
  releaseNoteSections,
} from "./release-version.ts";

/** The largest step that Eva installs by herself. */
export type UpdatePolicy = EvaConfig["updates"]["install"];

export type ReleaseLevel = "major" | "minor" | "patch";

export interface ReleaseInfo {
  /** Without a `v`, such as `1.4.2`. */
  readonly version: string;
  /** The release notes, as the release workflow writes them. */
  readonly notes: string;
  /** When GitHub published the release, as an ISO time. A source checkout has none. */
  readonly publishedAt?: string | null;
}

export interface NewerRelease extends ReleaseInfo {
  /** The step from the current version to this one. */
  readonly level: ReleaseLevel;
  /** What the jump from the current version to this one brings, breaking changes first. */
  readonly summary: string;
  /** The first change of this release alone, as one sentence, or null when it lists none. */
  readonly headline: string | null;
  readonly publishedAt: string | null;
}

export interface UpdatePick {
  /** The releases newer than the current version, newest first. */
  readonly newer: readonly NewerRelease[];
  /** The newest release that the policy installs, or null. */
  readonly install: string | null;
  /** The newest release, when the policy does not install it. */
  readonly heldBack: string | null;
}

const levelRank: Readonly<Record<ReleaseLevel, number>> = { patch: 0, minor: 1, major: 2 };

function numbers(version: string): number[] {
  return (version.replace(/^v/, "").split("-")[0] ?? "").split(".").map((part) => Number(part) || 0);
}

/** The step from one version to a newer one: the first number that changes. */
export function releaseLevel(from: string, to: string): ReleaseLevel {
  const [fromMajor = 0, fromMinor = 0] = numbers(from);
  const [toMajor = 0, toMinor = 0] = numbers(to);
  if (toMajor !== fromMajor) return "major";
  return toMinor === fromMinor ? "patch" : "minor";
}

/**
 * The release to install. `required` is the version that a vault from a newer Eva needs, or
 * "newest" when its record does not say: Eva installs at least that, whatever the policy says,
 * because she writes no vault file until she knows the vault's format (#119).
 */
export function pickUpdate(
  current: string,
  releases: readonly ReleaseInfo[],
  policy: UpdatePolicy,
  required?: string,
): UpdatePick {
  const sorted = releases
    .filter((release) => isNewerVersion(release.version, current))
    .map((release) => ({ ...release, level: releaseLevel(current, release.version) }))
    .sort((left, right) => (isNewerVersion(left.version, right.version) ? -1 : 1));
  // Sorted newest first, so the releases up to one are that one and all after it.
  const newer = sorted.map((release, index) => ({
    ...release,
    summary: releaseSummary(sorted.slice(index)),
    headline: releaseHeadline(release),
    publishedAt: release.publishedAt ?? null,
  }));
  const allowed = newer.find((release) => levelRank[release.level] <= levelRank[policy])?.version ?? null;
  const newest = newer[0]?.version ?? null;
  const install = required === undefined ? allowed : atLeast(newer, allowed, required);
  return { newer, install, heldBack: newest === install ? null : newest };
}

/** The oldest release at the required version or later, unless the policy already picks a newer one. */
function atLeast(newer: readonly NewerRelease[], allowed: string | null, required: string): string | null {
  const oldestFirst = [...newer].reverse();
  const fits =
    required === "newest"
      ? newer[0]
      : (oldestFirst.find((release) => !isNewerVersion(required, release.version)) ?? newer[0]);
  if (fits === undefined) return allowed;
  return allowed !== null && !isNewerVersion(fits.version, allowed) ? allowed : fits.version;
}

const otherTitle = releaseNoteSections.at(-1)?.title ?? "";
const openingDetails = new RegExp(`^${detailsStart.slice(0, -1)}[\\s>]`);

/** The change lines of one release's notes, by section title, without their bullet. */
function noteLines(notes: string): Map<string, string[]> {
  const lines = new Map<string, string[]>(releaseNoteSections.map(({ title }) => [title, []]));
  let title = otherTitle;
  let inDetails = false;
  for (const raw of notes.split(/\r?\n/)) {
    const line = raw.trim();
    // The commit list repeats the pull requests, too long for a phone message. A person can open it on
    // GitHub as `<details open>`, and it still repeats them.
    if (openingDetails.test(line)) inDetails = true;
    if (inDetails) {
      if (line.endsWith(detailsEnd)) inDetails = false;
      continue;
    }
    const heading = /^#+\s*(.+)$/.exec(line)?.[1];
    if (heading !== undefined) {
      title = lines.has(heading) ? heading : otherTitle;
      continue;
    }
    // Release notes edited by hand on GitHub still show, under the other changes.
    const text = line.replace(/^[-*]\s+/, "");
    if (text === "" || text === noChangeNotes) continue;
    lines.get(title)?.push(text);
  }
  return lines;
}

/**
 * One summary for a jump of several releases: every breaking change first, so that none hides
 * among the fixes. Each line names its release.
 */
export function releaseSummary(releases: readonly ReleaseInfo[]): string {
  const lines = new Map<string, string[]>(releaseNoteSections.map(({ title }) => [title, []]));
  const oldestFirst = [...releases].sort((left, right) => (isNewerVersion(left.version, right.version) ? 1 : -1));
  for (const { version, notes } of oldestFirst) {
    for (const [title, texts] of noteLines(notes)) {
      lines.get(title)?.push(...texts.map((text) => `• ${text} (${version})`));
    }
  }
  const parts = [...lines]
    .filter(([, entries]) => entries.length > 0)
    .map(([title, entries]) => [`${title}:`, ...entries].join("\n"));
  return parts.length === 0 ? "No listed changes." : parts.join("\n\n");
}

/** One change in the changelog: one pull request, or a commit or a line that came with none. */
export interface ChangelogChange {
  /** The change as a person reads it: no commit type, and a capital first letter. */
  readonly text: string;
  /** The number of the pull request that brought it, or null. */
  readonly pullRequest: number | null;
}

/** One release in the changelog. */
export interface ChangelogEntry {
  readonly version: string;
  readonly publishedAt: string | null;
  /** The sections that list a change, breaking changes first. Empty when the release lists none. */
  readonly sections: readonly { readonly title: string; readonly changes: readonly ChangelogChange[] }[];
  /** True for the version that runs now. */
  readonly installed: boolean;
}

/** The changelog: each release with its own changes, in the order given. */
export function changelogEntries(releases: readonly ReleaseInfo[], current: string): ChangelogEntry[] {
  return releases.map((release) => ({
    version: release.version,
    publishedAt: release.publishedAt ?? null,
    sections: [...noteLines(release.notes)]
      .filter(([, texts]) => texts.length > 0)
      .map(([title, texts]) => ({ title, changes: texts.map(changelogChange) })),
    installed: release.version === current,
  }));
}

function changelogChange(line: string): ChangelogChange {
  const number = / \(#(\d+)\)$/.exec(line)?.[1];
  return {
    text: readableChange(number === undefined ? line : line.slice(0, -` (#${number})`.length)),
    pullRequest: number === undefined ? null : Number(number),
  };
}

/** A change line as a person reads it. Only a known commit type goes: a hand-written line keeps its first word. */
function readableChange(change: string): string {
  const text = (isConventionalSubject(change) ? change.replace(/^\w+(\([^)]*\))?!?:\s*/, "") : change).trim();
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/**
 * The first change of one release as a sentence for a list row, breaking changes first. A row
 * has room for one line. Drop the commit type and the pull request number.
 */
function releaseHeadline(release: ReleaseInfo): string | null {
  const first = [...noteLines(release.notes).values()].flat()[0];
  if (first === undefined) return null;
  const sentence = readableChange(first.replace(/ \(#\d+\)$/, ""));
  if (sentence === "") return null;
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}
