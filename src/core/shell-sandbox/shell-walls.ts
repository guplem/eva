/**
 * The walls around the shell of each Project chat, and the check at the start that says which of
 * them this computer allows.
 */
import type { WallRoots } from "../../shared/engine-port.ts";
import type { AlertCenter } from "../alerts/alert-center.ts";
import { bwrapProfileProblem, shellWallProblem } from "../alerts/problem-rules.ts";
import { projectWallRoots } from "../instance/child-environments.ts";
import type { HomePaths } from "../settings/home.ts";
import { shellSandboxPossible, type ShellWallGap } from "../shell-wall.ts";

export interface ShellWallsOptions {
  readonly paths: HomePaths;
  readonly vaultPath: string | null;
  readonly projectRoots: readonly string[];
  readonly platform: NodeJS.Platform;
  readonly hasEngines: boolean;
  /** Why the shell of a Project chat has no wall on this computer, or null when it has one (#711). */
  readonly shellWallGap?: () => Promise<ShellWallGap | null>;
  /** True when Eva's AppArmor profile for bubblewrap is left over next to the system's own (#903). */
  readonly bwrapProfileLeft?: () => boolean;
  /** Whether a sandbox can start inside the sandbox on this computer (#760). Without it, the filter stays off. */
  readonly nestedSandbox?: () => Promise<boolean>;
  readonly alerts: AlertCenter;
}

export class ShellWalls {
  private readonly options: ShellWallsOptions;
  /**
   * Whether Claude Code's socket filter runs in a Project chat's sandbox. Off until the start check
   * says that it can: on a computer that blocks it, the filter breaks every command (#760).
   */
  private socketFilter: boolean;
  /**
   * Whether pi's shell goes in the sandbox (#759). On until the start check finds no sandbox: a
   * command before the check goes in the sandbox, and where none can start, it fails and runs
   * nothing. So no command runs with no wall while the check runs.
   */
  private shellSandbox: boolean;

  constructor(options: ShellWallsOptions) {
    this.options = options;
    this.socketFilter = false;
    this.shellSandbox = shellSandboxPossible(options.platform);
  }

  /**
   * The walls of each Project chat (#711), with the socket filter that this computer allows (#760),
   * and whether pi's shell goes in the sandbox (#759).
   */
  roots(): WallRoots {
    const { paths, vaultPath, projectRoots } = this.options;
    return {
      ...projectWallRoots(paths, vaultPath, projectRoots),
      socketFilter: this.socketFilter,
      shellSandbox: this.shellSandbox,
    };
  }

  /** Looks once, after the start, for what the sandboxes need, and reports what is missing. */
  check(): void {
    // Neither sandbox says anything when it cannot start, so Eva looks herself (#711). Each engine
    // has one now: Claude Code its own, pi the same library around its shell (#759).
    if (this.options.hasEngines) {
      void (this.options.shellWallGap?.() ?? Promise.resolve(null)).then((gap) => {
        this.shellSandbox = gap === null;
        const problem = shellWallProblem(gap);
        // A gap that no step of the person closes would wait in "Needs you" forever (#825).
        if (problem !== null && gap?.fixable === false)
          this.options.alerts.notifyOnce("shell_wall", "news", problem.message);
        else this.options.alerts.report("shell_wall", problem);
      });
      this.options.alerts.report("bwrap_profile_left", bwrapProfileProblem(this.options.bwrapProfileLeft?.() ?? false));
      void (this.options.nestedSandbox?.() ?? Promise.resolve(false)).then((works) => {
        this.socketFilter = works;
      });
    }
  }
}
