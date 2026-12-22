/** Eva's own updates as the person sees them: the status, the install, the changelog and the alerts. */
import { EvaError } from "../../shared/errors.ts";
import { readJsonTolerant, writeFileAtomic } from "../../shared/files.ts";
import type { Logger } from "../../shared/logger.ts";
import { evaVersion } from "../../shared/version.ts";
import type { AlertCenter } from "../alerts/alert-center.ts";
import { heldBackNews, updateProblem } from "../alerts/problem-rules.ts";
import type { LiveSettings } from "../settings/live-settings.ts";
import { latestToolFailureKeepMs, latestToolKeepMs } from "../tool-latest.ts";
import { changelogEntries, type ChangelogEntry } from "./release-policy.ts";
import { publishedReleaseNotes } from "./self-update.ts";
import { Updater, type UpdateChannel, type UpdateStatus } from "./updater.ts";
import { isNewerVersion } from "./version-order.ts";

/** About a month of releases. A phone scrolls a longer list for nothing. */
const changelogLength = 30;

export interface UpdatesOptions {
  /** Where Eva's own updates come from. Null: no updates. */
  readonly channel: UpdateChannel | null;
  readonly live: LiveSettings;
  /** The version that a vault from a newer Eva needs, or "newest". Eva installs at least that. */
  readonly requiredVersion: () => string | undefined;
  /** True when no work runs that a restart would cut off, such as a turn or a tool install. */
  readonly isIdle: () => boolean;
  /** Stops Eva so that the new version starts. */
  readonly restart: () => void;
  readonly now: () => Date;
  readonly alerts: AlertCenter;
  /** The file that keeps the newest held-back version that Eva announced. */
  readonly stateFile: string;
  /** The GitHub API; a test points it at a fake server. */
  readonly githubApiBaseUrl?: string;
  readonly logger?: Logger;
}

export class Updates {
  private readonly options: UpdatesOptions;
  private readonly updater: Updater | null;
  /** The changelog, kept as the latest tool versions are, so each dialog open does not use up GitHub's limit. */
  private changelogCache: { readonly lookup: Promise<ChangelogEntry[] | EvaError>; readonly at: number } | null;

  constructor(options: UpdatesOptions) {
    this.options = options;
    this.changelogCache = null;
    this.updater =
      options.channel === null
        ? null
        : new Updater({
            channel: options.channel,
            frequency: () => options.live.config.updates.frequency,
            policy: () => options.live.config.updates.install,
            requiredVersion: options.requiredVersion,
            isIdle: options.isIdle,
            restart: options.restart,
            now: options.now,
            ...(options.logger === undefined ? {} : { logger: options.logger }),
          });
  }

  status(): UpdateStatus | null {
    return this.updater?.status() ?? null;
  }

  async check(): Promise<UpdateStatus | null> {
    const status = (await this.updater?.check()) ?? null;
    this.notice();
    return status;
  }

  /**
   * A check for the Versions page, as fresh as the latest tool versions. The automatic check
   * can be a week old or off, but the page must show a new Eva as it shows a new tool.
   */
  async checkIfStale(): Promise<UpdateStatus | null> {
    const status = this.status();
    if (status === null) return null;
    const keepMs = status.failedStep === "check" ? latestToolFailureKeepMs : latestToolKeepMs;
    const checkedAt = status.lastCheckAt === null ? null : Date.parse(status.lastCheckAt);
    if (checkedAt !== null && this.options.now().getTime() - checkedAt < keepMs) return status;
    return this.check();
  }

  /**
   * Installs `version`, or the newest one that the policy allows, as soon as no chat runs a turn,
   * then restarts. Throws for a version that is not a newer release.
   */
  async updateNow(version?: string): Promise<UpdateStatus | null> {
    const status = (await this.updater?.updateNow(version)) ?? null;
    this.notice();
    return status;
  }

  /** Called from Eva's background tick: an automatic check, or an install that waits. */
  async tick(): Promise<void> {
    await this.updater?.tick();
  }

  /** The newest releases with what each one changed, also for a source checkout. */
  async changelog(): Promise<ChangelogEntry[]> {
    const now = this.options.now().getTime();
    const kept = this.changelogCache;
    if (kept !== null) {
      const found = await kept.lookup;
      if (now - kept.at < (found instanceof EvaError ? latestToolFailureKeepMs : latestToolKeepMs)) {
        if (found instanceof EvaError) throw found;
        return found;
      }
    }
    const lookup = publishedReleaseNotes(
      this.options.githubApiBaseUrl === undefined ? {} : { apiBaseUrl: this.options.githubApiBaseUrl },
    ).then(
      (releases) => changelogEntries(releases.slice(0, changelogLength), evaVersion),
      (error: unknown) =>
        error instanceof EvaError ? error : new EvaError("update_failed", "GitHub gave no list of releases."),
    );
    this.changelogCache = { lookup, at: now };
    const found = await lookup;
    if (found instanceof EvaError) throw found;
    return found;
  }

  /** True while Eva downloads her new version and puts it in place. */
  downloading(): boolean {
    return this.updater?.status().phase === "updating";
  }

  /** Reports the state of the updates: the alert of a failure, and the news of a release that the policy holds back. */
  notice(): void {
    const status = this.updater?.status();
    if (status === undefined) return;
    const problem = updateProblem(status);
    if (problem !== "keep") this.options.alerts.report("update", problem);
    this.announceHeldBack(status);
  }

  /**
   * Sends one message for each new held-back release, never one at each check. The file keeps
   * the newest announced version, so a restart does not send it again.
   */
  private announceHeldBack(status: UpdateStatus): void {
    const news = heldBackNews(status);
    if (news === null || status.heldBack === null) return;
    const file = this.options.stateFile;
    const read = readJsonTolerant(file);
    const announced =
      read.ok && typeof read.value === "object" && read.value !== null && "announced" in read.value
        ? read.value.announced
        : null;
    if (typeof announced === "string" && !isNewerVersion(status.heldBack, announced)) return;
    writeFileAtomic(file, `${JSON.stringify({ announced: status.heldBack }, null, 2)}\n`);
    this.options.alerts.notify("update_held_back", "news", news);
  }
}
