import { existsSync } from "node:fs";
import { homedir } from "node:os";
import type { EngineName } from "../../shared/engine-port.ts";
import {
  baseEnvironmentAllowlist,
  buildChildEnvironment,
  proxyEnvironmentAllowlist,
  type EnvironmentMap,
} from "../../shared/environment.ts";
import { isEvaError } from "../../shared/errors.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import { evaVersion } from "../../shared/version.ts";
import { uvRuns } from "../checks.ts";
import { engineToolEnvironment, type InstanceFacts } from "../instance/child-environments.ts";
import { engineFolders, type HomePaths } from "../settings/home.ts";
import {
  claudeUpdateChannel,
  defaultLatestVersionSources,
  latestToolFailureKeepMs,
  latestToolKeepMs,
  readLatestVersion,
  type LatestVersionSources,
} from "../tool-latest.ts";
import { readToolVersions, type ToolPlaces, type ToolVersion } from "../tool-versions.ts";
import { installEngine, installGh, installUv } from "./engine-install.ts";
import type { InstallLock } from "./install-lock.ts";
import type { VoiceInstallInputs, VoicePart } from "./voice-install.ts";

/** The tools that Eva installs and updates from the Updates page, by their program name. */
export type InstallableTool = "claude" | "pi" | "uv" | "gh";

export const installableTools: readonly InstallableTool[] = ["claude", "pi", "uv", "gh"];

/** What an install from the Updates page did, in words for the person. */
export interface ToolInstallResult {
  readonly ok: boolean;
  readonly message: string;
}

/** The newest published version of a tool that Eva installs. Null: the source did not answer. */
export interface LatestToolVersion {
  readonly program: InstallableTool;
  readonly latest: string | null;
}

/** Eva's version and each tool's, for the status and the Updates page. */
export interface EvaVersions {
  readonly eva: string;
  readonly tools: readonly ToolVersion[];
  readonly voiceNotes: VoiceNotesState;
}

/** What voice notes still need on this machine, and whether they run now. */
export interface VoiceNotesState {
  readonly missing: readonly VoicePart[];
  /** False until a restart after the install, as Eva finds the programs when she starts. */
  readonly on: boolean;
}

/** How long the answer to "can a chat run uv" stays. */
const uvAnswerKeepMs = 60_000;

export interface ToolsOptions {
  readonly paths: HomePaths;
  readonly runner: ProcessRunner;
  /** The environment Eva started with. Child processes only get its allowlisted part. */
  readonly processEnvironment: EnvironmentMap;
  readonly facts: InstanceFacts;
  /** The claude program that Eva found at the start, or null. */
  readonly claudeExecutable: string | null;
  readonly piExecutable: string | null;
  /** The engines that run since the start. */
  readonly engineNames: readonly EngineName[];
  /** Where the tools live, for their versions. Default: this machine, not the single executable. */
  readonly toolPlaces?: Pick<ToolPlaces, "platform" | "userHome" | "standalone">;
  /** The processor and the release downloads; a test points them at a fake. */
  readonly toolInstall?: Partial<VoiceInstallInputs>;
  /** Where Eva reads the latest version of each tool; a test points it at a fake server. */
  readonly latestSources?: LatestVersionSources;
  readonly now: () => Date;
  readonly redact: (text: string) => string;
  readonly lock: InstallLock;
  /** True while a chat runs a turn, a Thing of Eva runs, or `claude update` runs. */
  readonly workRuns: () => boolean;
  readonly voiceModelPath: () => string;
  readonly voiceNotesOn: () => boolean;
}

/**
 * The tools that Eva installs and updates from the Updates page: the version of each one on this
 * machine, its newest published version, and its install.
 */
export class Tools {
  private readonly options: ToolsOptions;
  /**
   * Each program that the page installed since the start, with its path. The engines start with
   * Eva, so a new engine program waits for a restart, but its login need not.
   */
  private readonly installedPrograms: Map<InstallableTool, string>;
  /** The last answer to "can a chat run uv", and when Eva asked. */
  private uvAnswer: { readonly at: number; readonly runs: Promise<boolean> } | null;
  /** The lookup of each latest tool version, and when it started. A running lookup is shared. */
  private readonly latestToolCache: Map<string, { readonly lookup: Promise<string | null>; readonly at: number }>;

  constructor(options: ToolsOptions) {
    this.options = options;
    this.installedPrograms = new Map();
    this.uvAnswer = null;
    this.latestToolCache = new Map();
  }

  /** Asks each tool for its version, so a phone sees them as `eva doctor` does. */
  async versions(): Promise<EvaVersions> {
    const claude = this.options.claudeExecutable;
    const pi = this.options.piExecutable;
    const tools = await readToolVersions({
      platform: process.platform,
      userHome: homedir(),
      standalone: false,
      ...this.options.toolPlaces,
      runner: this.options.runner,
      environment: engineToolEnvironment(this.options.facts),
      executables: { ...(claude === null ? {} : { "claude-code": claude }), ...(pi === null ? {} : { pi }) },
    });
    const found = (program: string): boolean => tools.some((tool) => tool.program === program && tool.version !== null);
    return {
      eva: evaVersion,
      tools: tools.map((tool) => ({
        ...tool,
        version: tool.version === null ? null : this.options.redact(tool.version),
      })),
      voiceNotes: {
        missing: [
          ...(found("ffmpeg") ? [] : (["ffmpeg"] as const)),
          ...(found("whisper-cli") ? [] : (["whisper-cli"] as const)),
          ...(existsSync(this.options.voiceModelPath()) ? [] : (["speech model"] as const)),
        ],
        on: this.options.voiceNotesOn(),
      },
    };
  }

  /**
   * The newest published version of each tool that Eva installs. GitHub allows 60 requests an
   * hour without a login, so a found version stays for an hour, and a failure for 10 minutes.
   */
  async latest(): Promise<LatestToolVersion[]> {
    const sources = this.options.latestSources ?? defaultLatestVersionSources;
    const now = this.options.now().getTime();
    const channel = claudeUpdateChannel(engineFolders(this.options.paths).claude);
    return Promise.all(
      installableTools.map(async (program) => {
        // A change of the channel gives another version, so each channel keeps its own.
        const key = program === "claude" ? `claude:${channel}` : program;
        const kept = this.latestToolCache.get(key);
        if (kept !== undefined) {
          const latest = await kept.lookup;
          if (now - kept.at < (latest === null ? latestToolFailureKeepMs : latestToolKeepMs))
            return { program, latest };
        }
        const lookup = readLatestVersion(program, sources, channel);
        this.latestToolCache.set(key, { lookup, at: now });
        return { program, latest: await lookup };
      }),
    );
  }

  /**
   * Installs the tool, or its latest version over the one there. Never while work runs: an
   * agent may run the tool, and the install replaces it. A failure gives the steps by hand.
   */
  async install(program: InstallableTool): Promise<ToolInstallResult> {
    if (this.options.lock.taken)
      return { ok: false, message: "Eva is installing another tool. Try again when it is done." };
    if (this.options.workRuns())
      return {
        ok: false,
        message: `Eva installs ${program} when no chat runs a turn. Try again when your chats are done.`,
      };
    this.options.lock.take();
    try {
      const inputs = this.installInputs();
      const path = await (program === "claude"
        ? installEngine("claude-code", { ...inputs, configured: this.options.claudeExecutable })
        : program === "pi"
          ? installEngine("pi", { ...inputs, configured: this.options.piExecutable })
          : program === "uv"
            ? installUv(inputs)
            : installGh(inputs));
      this.installedPrograms.set(program, path);
      if (program === "uv") this.uvAnswer = null;
      const restart = program === "claude" || program === "pi" ? " Press Restart Eva so that chats use it." : "";
      return { ok: true, message: `Installed ${program}.${restart}` };
    } catch (error) {
      if (!isEvaError(error, "engine_install_failed")) throw error;
      return { ok: false, message: this.options.redact(error.message) };
    } finally {
      this.options.lock.release();
    }
  }

  /** The installers download through the person's proxy, as setup's do. */
  installInputs(): VoiceInstallInputs {
    return {
      runner: this.options.runner,
      environment: buildChildEnvironment(this.options.processEnvironment, [
        ...baseEnvironmentAllowlist,
        ...proxyEnvironmentAllowlist,
      ]),
      platform: this.options.toolPlaces?.platform ?? process.platform,
      arch: process.arch,
      homeFolder: this.options.toolPlaces?.userHome ?? homedir(),
      ...this.options.toolInstall,
    };
  }

  /**
   * Whether a chat can run uv. The page reads the setup state often, so the answer stays for a
   * minute, and an install asks again. The question needs no token.
   */
  uvRuns(): Promise<boolean> {
    const now = this.options.now().getTime();
    if (this.uvAnswer === null || now - this.uvAnswer.at > uvAnswerKeepMs)
      this.uvAnswer = { at: now, runs: uvRuns(this.options.runner, engineToolEnvironment(this.options.facts)) };
    return this.uvAnswer.runs;
  }

  /** The engines whose program the page installed since the start, which no engine runs yet. */
  newEngines(): EngineName[] {
    const started = new Set(this.options.engineNames);
    const installed: readonly [InstallableTool, EngineName][] = [
      ["claude", "claude-code"],
      ["pi", "pi"],
    ];
    return installed.flatMap(([program, engine]) =>
      this.installedPrograms.has(program) && !started.has(engine) ? [engine] : [],
    );
  }

  /** The path of a program that the page installed since the start, or null. */
  programOf(tool: InstallableTool): string | null {
    return this.installedPrograms.get(tool) ?? null;
  }
}
