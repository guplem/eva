import type { WidgetAddress } from "./widget-address.ts";
import type { WidgetApproval, WidgetApprovals } from "./widget-approvals.ts";
import type { WidgetCatalog } from "./widget-catalog.ts";
import { grantChange, readOnlyFallbacks, type GrantChange } from "./widget-changes.ts";
import { checkManifest, manifestPath, type WidgetManifest } from "./widget-contract.ts";
import type { WidgetCopies } from "./widget-copies.ts";
import { readWidgetList, type WidgetInputValue } from "./widget-list.ts";
import { inspectFiles } from "./widget-values.ts";

/** What the activation shows: the inputs to fill and the permissions to approve, at one commit. */
export interface WidgetReview {
  readonly id: string;
  readonly repository: string;
  readonly owner: string;
  readonly commit: string;
  /** Null when the manifest fails: `problems` says why. */
  readonly manifest: WidgetManifest | null;
  readonly problems: readonly string[];
  /** The values that the vault holds now, so a second computer fills the form. */
  readonly values: Readonly<Record<string, WidgetInputValue>>;
  /** The approved commit on this computer, or null for a widget with no approval. */
  readonly installed: string | null;
  /** The permissions beyond the approval, one sentence each. Null with no approval or no valid manifest. */
  readonly added: readonly string[] | null;
  /** True when the widget follows a contract that this Eva does not know yet. */
  readonly newerContract?: true;
}

/** A review reads the network, so the list reuses one for a while. */
const reviewKeepMs = 10 * 60_000;

export interface WidgetReviewsOptions {
  readonly vaultPath: string;
  readonly approvals: WidgetApprovals;
  readonly copies: Pick<WidgetCopies, "fetchNewest" | "readAt">;
  readonly catalog: WidgetCatalog;
  readonly redact: (text: string) => string;
  readonly now: () => Date;
}

/** Reads what a widget asks for at a commit, and keeps the last review of each widget. */
export class WidgetReviews {
  private readonly options: WidgetReviewsOptions;
  private readonly catalog: WidgetCatalog;
  private readonly reviews: Map<string, { readonly review: WidgetReview; readonly at: number }>;

  constructor(options: WidgetReviewsOptions) {
    this.options = options;
    this.catalog = options.catalog;
    this.reviews = new Map();
  }

  /** The last review of a widget, or undefined. */
  get(id: string): WidgetReview | undefined {
    return this.reviews.get(id)?.review;
  }

  /** Keeps a review as the last one. */
  keep(id: string, review: WidgetReview): void {
    this.reviews.set(id, { review, at: this.options.now().getTime() });
  }

  forget(id: string): void {
    this.reviews.delete(id);
  }

  /** Reads the manifest at the newest commit, and checks it, its schemas and its hosts. */
  async review(id: string, ownHosts: readonly string[]): Promise<WidgetReview> {
    const address = this.catalog.known(id);
    const commit = await this.options.copies.fetchNewest(address);
    const { review } = await this.inspect(address, commit, ownHosts);
    this.keep(id, review);
    return review;
  }

  /**
   * Checks the manifest, its schemas and its hosts at a fetched commit, and compares it with the
   * approval. `change` is null with no approval or no valid manifest.
   */
  async inspect(
    address: WidgetAddress,
    commit: string,
    ownHosts: readonly string[],
  ): Promise<{ readonly review: WidgetReview; readonly change: GrantChange | null }> {
    const id = address.id;
    const check = await inspectFiles((path) => this.options.copies.readAt(address, commit, path), ownHosts);
    const { manifest, problems } = check;
    const entry = readWidgetList(this.options.vaultPath).find((candidate) => candidate.id === id);
    const record = this.options.approvals.get(id);
    const shown = problems.length === 0 ? manifest : null;
    const change =
      record === null || shown === null
        ? null
        : await this.changeOf(address, record, shown, commit, entry?.inputs ?? {});
    const review: WidgetReview = {
      id: address.id,
      repository: address.url,
      owner: address.owner,
      commit,
      manifest: shown,
      problems: problems.map((problem) => this.options.redact(problem)),
      values: entry?.inputs ?? {},
      installed: record?.commit ?? null,
      added: change === null ? null : change.added.map((line) => this.options.redact(line)),
      ...(check.newerContract === true ? { newerContract: true } : {}),
    };
    return { review, change };
  }

  /**
   * What the manifest at `commit` asks for beyond the approval. Each written schema compares by
   * its text at the two commits: the record keeps its path only. Both commits are in the copy.
   */
  private async changeOf(
    address: WidgetAddress,
    record: WidgetApproval,
    manifest: WidgetManifest,
    commit: string,
    values: Readonly<Record<string, WidgetInputValue>>,
  ): Promise<GrantChange> {
    const copies = this.options.copies;
    const approvedText = await copies.readAt(address, record.commit, manifestPath);
    const approvedManifest = approvedText === null ? null : checkManifest(approvedText).manifest;
    const readOnly = readOnlyFallbacks(record, approvedManifest);
    const changedSchemas = new Set<string>();
    for (const input of manifest.inputs) {
      const old = record.paths.find((approved) => approved.input === input.id)?.schema ?? null;
      if (input.access !== "write" || input.schema === undefined || old === null) continue;
      const [before, after] = await Promise.all([
        copies.readAt(address, record.commit, old),
        copies.readAt(address, commit, input.schema),
      ]);
      if (before !== after) changedSchemas.add(input.id);
    }
    return grantChange(record, manifest, values, changedSchemas, readOnly);
  }

  /** Reviews each widget whose last review is old, so the list shows each manifest problem. A failure is a problem too. */
  async reviewAll(list: () => readonly { readonly id: string }[], ownHosts: readonly string[]): Promise<void> {
    const now = this.options.now().getTime();
    const due = list().filter((item) => {
      const kept = this.reviews.get(item.id);
      return kept === undefined || now - kept.at > reviewKeepMs;
    });
    await Promise.all(
      due.map(async (item) => {
        try {
          await this.review(item.id, ownHosts);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          const address = this.catalog.known(item.id);
          this.reviews.set(item.id, {
            review: {
              id: item.id,
              repository: address.url,
              owner: address.owner,
              commit: "",
              manifest: null,
              problems: [reason],
              values: {},
              installed: this.options.approvals.get(item.id)?.commit ?? null,
              added: null,
            },
            at: now,
          });
        }
      }),
    );
  }
}
