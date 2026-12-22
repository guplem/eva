import { EvaError } from "../../shared/errors.ts";
import type { AlertProblem } from "../alerts/alert-center.ts";
import type { GithubRequest } from "../projects/repository-facts.ts";
import { widgetAddress, type WidgetAddress } from "./widget-address.ts";
import { matches, type WidgetApproval, type WidgetApprovals } from "./widget-approvals.ts";
import type { WidgetCatalog } from "./widget-catalog.ts";
import type { WidgetGrant } from "./widget-changes.ts";
import type { WidgetManifest } from "./widget-contract.ts";
import type { WidgetCopies } from "./widget-copies.ts";
import { schemasAt, writeConflict } from "./widget-format-conflicts.ts";
import type { WidgetFormats } from "./widget-formats.ts";
import type { WidgetInstalls } from "./widget-installs.ts";
import { readWidgetList, type WidgetEntry } from "./widget-list.ts";
import { releaseNotes } from "./widget-notes.ts";
import { oneLine } from "./widget-prompt.ts";
import type { WidgetReviews } from "./widget-reviews.ts";
import type { WaitingUpdate, WidgetUpdates } from "./widget-updates.ts";
import { checkValues } from "./widget-values.ts";

/** What the checks for updates need from Eva. */
export interface WidgetUpdateSeams {
  readonly state: WidgetUpdates;
  /** Minutes between two checks of the person's own widgets: a setting that applies at once. */
  readonly ownMinutes: () => number;
  /** Opens, renews or closes the notice of an update that waits. */
  readonly report: (key: string, problem: AlertProblem | null) => void;
  /** Closes a notice with no "resolved" line, such as the notice of a refused update. */
  readonly dismiss: (key: string) => void;
  /** Reads the release notes. Without it, a notice has no notes. */
  readonly github?: GithubRequest;
  readonly log: (reason: string) => void;
}

/** An update that waits for the person: its commit, and why it did not install by itself. */
export interface WidgetUpdateView {
  readonly commit: string;
  readonly permissions: readonly string[];
  readonly reasons: readonly string[];
  readonly notes: readonly string[];
}

/** A widget that the person did not make is checked once a day. */
const dayMs = 24 * 60 * 60_000;

/**
 * The own hosts of a check in the background. A host that the record lacks is a new permission
 * anyway, and the review of that update checks each host with the page's own hosts.
 */
const defaultOwnHosts: readonly string[] = ["127.0.0.1", "localhost"];

/** The notice of one waiting commit: a newer commit is news, so it gets a notice of its own. */
function updateKey(id: string, commit: string): string {
  return `widget_update:${id}:${commit.slice(0, 12)}`;
}

export interface WidgetUpdateChecksOptions {
  readonly vaultPath: string;
  readonly approvals: WidgetApprovals;
  readonly copies: Pick<WidgetCopies, "newestCommit" | "fetchNewest" | "readAt" | "install">;
  readonly catalog: WidgetCatalog;
  readonly reviews: WidgetReviews;
  readonly installs: WidgetInstalls;
  readonly formats: WidgetFormats;
  /** Without it, this Eva checks no update. */
  readonly updates?: WidgetUpdateSeams | undefined;
  readonly redact: (text: string) => string;
  readonly now: () => Date;
  /** Ends the tokens of a widget. */
  readonly revoke: (id: string) => void;
  readonly syncFormats: () => Promise<void>;
  /** Drops what the person approved for the preview of a clone that is gone. */
  readonly prunePreviews: () => void;
}

/** Checks the approved widgets for updates (#693), installs the ones that ask for nothing new, and asks about the others. */
export class WidgetUpdateChecks {
  private readonly options: WidgetUpdateChecksOptions;
  private readonly catalog: WidgetCatalog;
  private readonly reviews: WidgetReviews;
  private readonly installs: WidgetInstalls;
  private readonly formats: WidgetFormats;
  private checking: Promise<void> | null;
  /** The widgets whose last update check failed: since when, and why. */
  private readonly failures: Map<string, { readonly since: number; readonly reason: string }>;

  constructor(options: WidgetUpdateChecksOptions) {
    this.options = options;
    this.catalog = options.catalog;
    this.reviews = options.reviews;
    this.installs = options.installs;
    this.formats = options.formats;
    this.checking = null;
    this.failures = new Map();
  }

  /** Why the last check of a widget failed, or null. */
  failureOf(id: string): string | null {
    return this.failures.get(id)?.reason ?? null;
  }

  /**
   * Checks each approved widget for a new commit of its default branch (#693). The person's own
   * widgets are due after the set minutes, every other widget after a day; `force` checks every
   * widget now. An update with no new permission installs by itself. Any other update waits,
   * and the person gets one notice for each waiting commit. A failed check waits for the next.
   */
  async checkUpdates(force = false, ownHosts: readonly string[] = defaultOwnHosts): Promise<void> {
    // Each tick of a minute starts a check: one that runs already is enough.
    if (this.checking !== null && !force) return;
    const run = (this.checking ?? Promise.resolve()).then(() => this.checkAll(force, ownHosts));
    this.checking = run;
    try {
      await run;
    } finally {
      if (this.checking === run) this.checking = null;
    }
  }

  private async checkAll(force: boolean, ownHosts: readonly string[]): Promise<void> {
    // What the person approved for a preview goes with its clone.
    this.options.prunePreviews();
    const updates = this.options.updates;
    if (updates === undefined) return;
    const own = new Set(this.catalog.projectAddresses().map((address) => address.id));
    const now = this.options.now().getTime();
    const entries = readWidgetList(this.options.vaultPath);
    const checked = (entry: WidgetEntry): boolean => {
      const record = this.options.approvals.get(entry.id);
      return entry.enabled && matches(record, entry);
    };
    // A widget that is off, gone from the list, or with no fitting approval here has no update:
    // its next approval reads the newest commit. Its notice goes, so no notice stays with no answer.
    for (const { id } of updates.state.waiting()) {
      const entry = entries.find((each) => each.id === id);
      if (entry === undefined || !checked(entry)) this.clearWaiting(id, true);
    }
    // A widget with no check has no failed check either.
    for (const id of [...this.failures.keys()]) {
      const entry = entries.find((each) => each.id === id);
      if (entry === undefined || !checked(entry)) this.checkFailed(id, null);
    }
    await Promise.all(
      entries.map(async (entry) => {
        const record = this.options.approvals.get(entry.id);
        const address = record === null ? null : widgetAddress(record.repository);
        if (record === null || address === null || !checked(entry)) return;
        const checkedAt = updates.state.get(entry.id)?.checkedAt ?? null;
        const everyMs = own.has(entry.id) ? updates.ownMinutes() * 60_000 : dayMs;
        if (!force && checkedAt !== null && now - Date.parse(checkedAt) < everyMs) return;
        try {
          await this.checkOne(address, record, entry, ownHosts);
          this.checkFailed(entry.id, null);
        } catch (error) {
          const reason = this.options.redact(error instanceof Error ? error.message : String(error));
          updates.log(reason);
          this.checkFailed(entry.id, reason);
        }
        // A widget that the person removed during the check keeps no state.
        if (this.options.approvals.get(entry.id) !== null)
          updates.state.set(entry.id, address.url, { checkedAt: new Date(now).toISOString() });
      }),
    );
    // Each tick renews the notices: a restart, or a reminder, sends them again.
    for (const { id, repository, waiting } of updates.state.waiting())
      updates.report(updateKey(id, waiting.commit), this.updateProblem(repository, waiting));
  }

  private async checkOne(
    address: WidgetAddress,
    record: WidgetApproval,
    entry: WidgetEntry,
    ownHosts: readonly string[],
  ): Promise<void> {
    const updates = this.options.updates;
    if (updates === undefined) return;
    const id = address.id;
    const newest = await this.options.copies.newestCommit(address);
    const state = updates.state.get(id);
    if (newest === record.commit) {
      // The branch went back to the approved commit: nothing waits any more.
      this.clearWaiting(id, true);
      return;
    }
    if (newest === state?.waiting?.commit || newest === state?.refused) return;
    const commit = await this.options.copies.fetchNewest(address);
    const { review, change } = await this.reviews.inspect(address, commit, ownHosts);
    this.reviews.keep(id, review);
    const reasons = [...review.problems];
    if (review.manifest !== null && change !== null) {
      const manifest = review.manifest;
      try {
        checkValues(this.options.vaultPath, manifest.inputs, entry.inputs);
      } catch (error) {
        reasons.push(error instanceof Error ? error.message : String(error));
      }
      const schemas = await schemasAt(this.options.copies, address, commit, change.grant.paths);
      const conflict = writeConflict(this.formats, id, manifest, change.grant.paths, schemas);
      if (conflict !== null) reasons.push(conflict);
      if (change.added.length === 0 && reasons.length === 0) {
        await this.installUpdate(address, record, manifest, change.grant, commit);
        return;
      }
    }
    const notes = await this.notesOf(address, record.commit, commit);
    // An approval or a removal during the check answered this commit already.
    if (!this.unchanged(record)) return;
    const old = state?.waiting ?? null;
    if (old !== null) updates.dismiss(updateKey(id, old.commit));
    const waiting: WaitingUpdate = {
      commit,
      permissions: (change?.added ?? []).map((line) => this.options.redact(line)),
      reasons: reasons.map((line) => this.options.redact(line)),
      notes,
      foundAt: this.options.now().toISOString(),
    };
    // The renewal at the end of the check sends the notice.
    updates.state.set(id, address.url, { waiting });
  }

  /**
   * True while the approval and the vault entry are the ones that a check read. A check takes a
   * while: the person may approve again, or remove the widget, meanwhile, and the person wins.
   */
  private unchanged(record: WidgetApproval): boolean {
    const id = widgetAddress(record.repository)?.id ?? "";
    const now = this.options.approvals.get(id);
    const entry = readWidgetList(this.options.vaultPath).find((each) => each.id === id);
    return (
      now?.commit === record.commit &&
      now.approvedAt === record.approvedAt &&
      entry !== undefined &&
      matches(now, entry)
    );
  }

  /**
   * Installs an update that asks for nothing new. The copy switches whole, and the record gets the
   * new commit only after the files are in place. The tokens of the old commit stop, so the grid
   * loads the new version at its next ask.
   */
  private async installUpdate(
    address: WidgetAddress,
    record: WidgetApproval,
    manifest: WidgetManifest,
    grant: WidgetGrant,
    commit: string,
  ): Promise<void> {
    if (!this.unchanged(record)) return;
    const installed = await this.installs.installCopy(address, commit, async () => {
      if (this.unchanged(record)) return true;
      // The person's own approval wins: the copy goes back to its commit.
      const now = this.options.approvals.get(address.id);
      if (now !== null) await this.options.copies.install(address, now.commit);
      return false;
    });
    if (!installed) return;
    this.options.approvals.save(address.id, {
      ...record,
      ...grant,
      commit,
      name: manifest.name,
      size: manifest.size,
      entry: manifest.entry,
    });
    this.options.revoke(address.id);
    this.clearWaiting(address.id, true);
    void this.options.syncFormats();
  }

  /**
   * Remembers a failed check, or forgets it after a check that works. A check that fails for a day
   * opens a problem, so the phone hears that the updates stopped. A short network loss does not.
   */
  checkFailed(id: string, reason: string | null): void {
    const updates = this.options.updates;
    if (updates === undefined) return;
    const key = `widget_check:${id}`;
    if (reason === null) {
      if (this.failures.delete(id)) updates.report(key, null);
      return;
    }
    const now = this.options.now().getTime();
    const since = this.failures.get(id)?.since ?? now;
    this.failures.set(id, { since, reason });
    if (now - since < dayMs) return;
    const name = this.options.redact(this.options.approvals.get(id)?.name ?? id);
    updates.report(key, {
      level: "warn",
      message: oneLine(
        `Eva cannot check the widget ${name} for updates since yesterday: ${reason} The installed version keeps running.`,
      ),
      resolvedMessage: `Eva checks the widget ${name} for updates again.`,
    });
  }

  /** Keeps the installed version, and asks again only for a newer commit than the waiting one. */
  refuseUpdate(id: string): void {
    const address = this.catalog.known(id);
    const waiting = this.options.updates?.state.get(id)?.waiting ?? null;
    if (waiting === null) throw new EvaError("widget_invalid", "No update of this widget waits.");
    this.options.updates?.state.set(id, address.url, { waiting: null, refused: waiting.commit });
    this.options.updates?.dismiss(updateKey(id, waiting.commit));
  }

  /** Ends the wait of an update: it installed, or nothing waits any more. `quiet` sends no "resolved" line. */
  clearWaiting(id: string, quiet: boolean): void {
    const updates = this.options.updates;
    const state = updates?.state.get(id) ?? null;
    const waiting = state?.waiting ?? null;
    if (updates === undefined || state === null || waiting === null) return;
    const key = updateKey(id, waiting.commit);
    updates.state.set(id, state.repository, { waiting: null });
    if (quiet) updates.dismiss(key);
    else updates.report(key, null);
  }

  waitingOf(id: string): WidgetUpdateView | null {
    const waiting = this.options.updates?.state.get(id)?.waiting ?? null;
    if (waiting === null) return null;
    const { commit, permissions, reasons, notes } = waiting;
    return { commit, permissions, reasons, notes };
  }

  /** The release notes since the approved commit, or else the commit subjects. A failure gives none. */
  private async notesOf(address: WidgetAddress, from: string, to: string): Promise<string[]> {
    const github = this.options.updates?.github;
    if (github === undefined) return [];
    try {
      return (await releaseNotes(github, `${address.owner}/${address.name}`, from, to)).map((line) =>
        this.options.redact(line),
      );
    } catch (error) {
      this.options.updates?.log(this.options.redact(error instanceof Error ? error.message : String(error)));
      return [];
    }
  }

  /** The notice of a waiting update: the new permissions or the reasons, then the notes, and where to answer. */
  private updateProblem(repository: string, waiting: WaitingUpdate): AlertProblem {
    const name = this.options.redact(
      this.options.approvals.get(widgetAddress(repository)?.id ?? "")?.name ?? repository,
    );
    const lines = [
      waiting.permissions.length > 0
        ? `An update of the widget ${name} asks for new permissions: ${waiting.permissions.join(" ")}`
        : `An update of the widget ${name} waits: ${waiting.reasons.join(" ")}`,
      ...(waiting.permissions.length > 0 && waiting.reasons.length > 0 ? [waiting.reasons.join(" ")] : []),
      ...(waiting.notes.length > 0 ? [`What changed: ${waiting.notes.join("; ")}.`] : []),
      "The old version keeps running. Open Settings, Personalize, Widgets to approve or keep the old version.",
    ];
    return {
      level: "warn",
      message: oneLine(lines.join(" ")),
      // True for an approval and for a refusal: the hub sees only that the notice went.
      resolvedMessage: `The update of the widget ${name} no longer waits.`,
    };
  }
}
