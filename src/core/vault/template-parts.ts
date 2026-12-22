import { existsSync } from "node:fs";
import { EvaError } from "../../shared/errors.ts";
import type { Logger } from "../../shared/logger.ts";
import type { AlertCenter } from "../alerts/alert-center.ts";
import { alignmentProblem, type TemplateAlignment, type TemplatePart } from "./template-alignment.ts";
import { upgradeIsOpen } from "./vault-structure.ts";

export interface TemplatePartsOptions {
  /** Null with no vault. */
  readonly alignment: Pick<TemplateAlignment, "list" | "align" | "useNew" | "keepMine"> | null;
  readonly vaultPath: string | null;
  /** Read at each call: only the hub writes the parts, so two machines never race on one file. */
  readonly isHub: () => boolean;
  readonly alerts: AlertCenter;
  readonly logger?: Logger;
}

/**
 * The template parts of the vault, such as the text actions, as the front ends and Eva's background work use them.
 * `TemplateAlignment` compares and writes the files. This class adds the rule that only the hub writes, and the
 * alert of a part that differs.
 */
export class TemplateParts {
  private readonly options: TemplatePartsOptions;

  constructor(options: TemplatePartsOptions) {
    this.options = options;
  }

  /**
   * The state of each template part of the vault, with no change, and whether this machine takes
   * the person's choice. Null when no vault is configured.
   */
  list(): { readonly parts: TemplatePart[]; readonly canChoose: boolean } | null {
    const parts = this.options.alignment?.list();
    return parts === undefined ? null : { parts, canChoose: this.options.isHub() };
  }

  /** The person's choice for a part that differs: this Eva's version, or their own. */
  choose(path: string, choice: "new" | "mine"): TemplatePart[] {
    const alignment = this.options.alignment;
    if (alignment === null) throw new EvaError("vault_not_found", "No vault is configured.");
    if (!this.options.isHub()) {
      throw new EvaError(
        "setting_forbidden",
        "Only the hub computer changes the template parts. Open its page to choose.",
      );
    }
    const parts = choice === "new" ? alignment.useNew(path) : alignment.keepMine(path);
    this.options.alerts.report("template_alignment", alignmentProblem(parts));
    return parts;
  }

  /**
   * Brings the vault's template parts up to date on the hub, after the vault migrations. A part that
   * the person changed raises an alert.
   */
  align(): void {
    const { alignment, vaultPath } = this.options;
    if (alignment === null || vaultPath === null || !existsSync(vaultPath) || !this.options.isHub()) return;
    // The upgrade branch must hold only the upgrade's work and the notes written meanwhile (#773).
    if (upgradeIsOpen(vaultPath)) return;
    try {
      this.options.alerts.report("template_alignment", alignmentProblem(alignment.align()));
    } catch (caught) {
      // A vault from a newer Eva refuses the write, and its own alert already says so.
      this.options.logger?.log("warn", "The template alignment did not run.", { error: String(caught) });
    }
  }

  /**
   * Checks the template parts again after a sync: a pull can bring a choice or a fix that the
   * person made by hand. Only the hub raises the alert, so it never shows twice.
   */
  notice(): void {
    const { alignment, vaultPath } = this.options;
    if (alignment === null || vaultPath === null || !existsSync(vaultPath)) return;
    this.options.alerts.report("template_alignment", this.options.isHub() ? alignmentProblem(alignment.list()) : null);
  }

  /** Ends the alert when this machine stops being the hub: the new hub raises its own. */
  clearProblem(): void {
    this.options.alerts.report("template_alignment", null);
  }
}
