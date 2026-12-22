import type { WidgetAddress } from "./widget-address.ts";
import type { WidgetApprovals } from "./widget-approvals.ts";
import type { WidgetCopies } from "./widget-copies.ts";

export interface WidgetInstallsOptions {
  readonly approvals: WidgetApprovals;
  readonly copies: Pick<WidgetCopies, "install">;
}

/** Switches the copy of a widget to another commit, and knows which copies switch now. */
export class WidgetInstalls {
  private readonly options: WidgetInstallsOptions;
  /** The widgets whose copy switches to a new commit now: their files wait. */
  private readonly installing: Map<string, number>;

  constructor(options: WidgetInstallsOptions) {
    this.options = options;
    this.installing = new Map();
  }

  /** True while the copy of the widget switches: its files can then be a mix of two commits, so none of them may be served. */
  isInstalling(id: string): boolean {
    return this.installing.has(id);
  }

  /**
   * Checks out a commit while the widget's files wait. `after` runs before the files answer again,
   * and says whether the install stands. A failed checkout goes back to the approved commit, so a
   * widget never runs from a mix of two commits.
   */
  async installCopy(
    address: WidgetAddress,
    commit: string,
    after: () => Promise<boolean> = () => Promise.resolve(true),
  ): Promise<boolean> {
    // A count, not a flag: an approval and an update of one widget can both wait for the copy.
    this.installing.set(address.id, (this.installing.get(address.id) ?? 0) + 1);
    try {
      try {
        await this.options.copies.install(address, commit);
      } catch (error) {
        const approved = this.options.approvals.get(address.id)?.commit;
        if (approved !== undefined && approved !== commit)
          await this.options.copies.install(address, approved).catch(() => undefined);
        throw error;
      }
      return await after();
    } finally {
      const left = (this.installing.get(address.id) ?? 1) - 1;
      if (left === 0) this.installing.delete(address.id);
      else this.installing.set(address.id, left);
    }
  }
}
