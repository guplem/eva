/**
 * The tools that Eva uses, and how to read the version of each. `eva doctor` checks them, and
 * the status and the Updates page show their versions, so a phone sees them too.
 */
import type { EngineName } from "../shared/engine-port.ts";
import type { ProcessRunner } from "../shared/process-runner.ts";
import { engineProgramCandidates, ghTooOld, runnableCommand } from "./engine-install/engine-install.ts";
import { ownVoicePrograms, piperHasBuild, type VoicePrograms } from "./engine-install/voice-install.ts";

export interface ToolCheck {
  readonly program: string;
  readonly versionArguments: readonly string[];
  readonly feature: string;
  readonly required: boolean;
  /** The engine that this program runs: it is required when it is the default engine. */
  readonly engine?: EngineName;
  readonly install: string;
  readonly installOnLinux?: string;
  /** How to update the tool (lesson 94). */
  readonly update: string;
  /** Eva can install and update the tool herself, from setup and from the Updates page. */
  readonly evaInstalls?: true;
  /** Eva's own copy of a voice program, which a running service may not have on its PATH. */
  readonly voiceProgram?: keyof VoicePrograms;
  /** Only Eva's own copy counts: a program of the same name on the PATH is another program. */
  readonly ownOnly?: true;
  /** True for a version that Eva cannot use. */
  readonly tooOld?: (version: string) => boolean;
}

export const tools: readonly ToolCheck[] = [
  {
    program: "git",
    versionArguments: ["--version"],
    feature: "the vault and clones",
    required: true,
    install: "https://git-scm.com/downloads",
    update: "with the installer or package manager that installed git",
    tooOld: gitTooOld,
  },
  {
    program: "bun",
    versionArguments: ["--version"],
    feature: "Eva herself",
    required: true,
    install: "https://bun.sh",
    update: "bun upgrade",
  },
  {
    program: "claude",
    versionArguments: ["--version"],
    feature: "the Claude Code engine",
    required: false,
    engine: "claude-code",
    install: "https://code.claude.com, or run `eva setup`",
    installOnLinux: "eva setup",
    update: "claude update",
    evaInstalls: true,
  },
  {
    program: "pi",
    versionArguments: ["--version"],
    feature: "the pi engine (ChatGPT, Copilot, API keys)",
    required: false,
    engine: "pi",
    install: "https://pi.dev, or run `eva setup`",
    installOnLinux: "eva setup",
    // Setup installs only a missing pi, so a new copy needs the old one gone.
    update: "the Update button on the Updates page",
    evaInstalls: true,
  },
  {
    program: "gh",
    versionArguments: ["--version"],
    feature: "your agents' pushes and pull requests",
    required: false,
    install: "https://cli.github.com, or run `eva setup`",
    installOnLinux: "eva setup",
    update: "the Update button on the Updates page",
    evaInstalls: true,
    tooOld: ghTooOld,
  },
  {
    program: "uv",
    versionArguments: ["--version"],
    feature: "pskill and the Google tools",
    required: false,
    install: "https://docs.astral.sh/uv/, or run `eva setup`",
    installOnLinux: "eva setup",
    update: "uv self update",
    evaInstalls: true,
  },
  {
    program: "ffmpeg",
    versionArguments: ["-version"],
    feature: "voice notes",
    required: false,
    voiceProgram: "ffmpeg",
    install: "https://ffmpeg.org/download.html, or Install voice notes on the Updates page",
    update: "with the installer or package manager that installed ffmpeg",
  },
  {
    program: "whisper-cli",
    versionArguments: ["--help"],
    feature: "voice notes",
    required: false,
    voiceProgram: "whisper",
    install: "https://github.com/ggml-org/whisper.cpp, or Install voice notes on the Updates page",
    update: "download a newer release, or build it again",
  },
  {
    program: "piper",
    versionArguments: ["--version"],
    feature: "read aloud on Eva's computer",
    required: false,
    voiceProgram: "piper",
    // On a Linux desktop, `piper` on the PATH is often a mouse settings program.
    ownOnly: true,
    install: "https://github.com/rhasspy/piper, or Install on the Read aloud card in Settings",
    // Eva pins the last release with ready builds: the project is archived.
    update: "none: Eva installs the last release of Piper",
  },
  {
    program: "tailscale",
    versionArguments: ["version"],
    feature: "opening Eva on your phone and other computers",
    required: false,
    install: "https://tailscale.com/download, or run `eva setup` on Windows",
    installOnLinux: "eva setup",
    update: "with the installer or package manager that installed tailscale",
  },
  {
    program: "typst",
    versionArguments: ["--version"],
    feature: "PDFs",
    required: false,
    install: "https://github.com/typst/typst/releases",
    update: "typst update",
  },
];

export interface ToolPlaces {
  readonly runner: ProcessRunner;
  readonly environment: Readonly<Record<string, string>>;
  readonly platform: NodeJS.Platform;
  /** The OS user's home folder, where the engine installers put their programs. */
  readonly userHome: string;
  /** True when Eva runs as one executable, which carries its own Bun. */
  readonly standalone: boolean;
  /** The processor of this computer, such as x64. The default is the one that Eva runs on. */
  readonly arch?: string;
  /** The engine programs that the settings name; they come before the usual places. */
  readonly executables?: Partial<Record<EngineName, string>>;
}

export interface ToolVersion {
  readonly program: string;
  readonly feature: string;
  /** The version number, "installed" when the tool prints none, or null when the tool is missing. */
  readonly version: string | null;
  /** Eva can install or update it from the Updates page. */
  readonly installable: boolean;
  /** Installed, but too old for Eva. */
  readonly tooOld: boolean;
}

/**
 * The tools that this Eva uses: the single executable carries its own Bun. With no Piper build for the computer, no
 * install can help, so a Piper line would only confuse.
 */
export function usedTools(places: Pick<ToolPlaces, "standalone" | "platform" | "arch">): readonly ToolCheck[] {
  return tools.filter(
    (tool) =>
      !(places.standalone && tool.program === "bun") &&
      (tool.program !== "piper" || piperHasBuild(places.platform, places.arch ?? process.arch)),
  );
}

/** Asks every tool at once, so a slow tool does not hold up the others. */
export function readToolVersions(places: ToolPlaces): Promise<ToolVersion[]> {
  return Promise.all(
    usedTools(places).map(async (tool) => {
      const line = await readToolLine(tool, places);
      const version = line === null ? null : shortVersion(line);
      return {
        program: tool.program,
        feature: tool.feature,
        version,
        installable: tool.evaInstalls === true,
        tooOld: version !== null && (tool.tooOld?.(version) ?? false),
      };
    }),
  );
}

/** The first line that the tool prints. An engine counts in its installer's folder too, as setup installs it there. */
export async function readToolLine(tool: ToolCheck, places: ToolPlaces): Promise<string | null> {
  const named = tool.engine === undefined ? undefined : places.executables?.[tool.engine];
  const programs =
    tool.voiceProgram !== undefined
      ? [
          ...(tool.ownOnly === true ? [] : [tool.program]),
          ownVoicePrograms(places.platform, places.userHome, places.environment)[tool.voiceProgram],
        ]
      : tool.engine === undefined
        ? [tool.program]
        : [
            ...(named === undefined ? [] : [named]),
            ...engineProgramCandidates(tool.engine, places.platform, places.userHome, places.environment),
          ];
  for (const program of programs) {
    const line = await firstOutputLine(runnableCommand([program, ...tool.versionArguments], places.platform), places);
    if (line !== null) return line;
  }
  return null;
}

/** The version number in a tool's first line, such as 2.50.0 in "git version 2.50.0". */
export function shortVersion(line: string): string {
  return /\d+(?:\.\d+)+[^\s,()]*/.exec(line)?.[0] ?? "installed";
}

/** The first line that the command prints, or null when it fails or does not exist. */
export async function firstOutputLine(
  command: readonly string[],
  places: Pick<ToolPlaces, "runner" | "environment">,
): Promise<string | null> {
  try {
    const result = await places.runner.run(command, {
      cwd: process.cwd(),
      environment: places.environment,
      timeoutMs: 15_000,
    });
    if (result.exitCode !== 0) return null;
    return (result.stdout.trim() || result.stderr.trim()).split(/\r?\n/)[0] ?? "";
  } catch {
    return null;
  }
}

/**
 * Git 2.31 is the first that reads settings from `GIT_CONFIG_COUNT`, through which Eva forces safe
 * settings on every git of her own (#1131). An older git still works. Her git in a clone gets the
 * same settings as arguments, but her other git, such as the vault's, goes without them.
 */
const minimumGitVersion = [2, 31];

/** True for a git older than 2.31. A version such as `2.45.1.windows.1` counts by its numbers. */
export function gitTooOld(version: string): boolean {
  const parts = version.split(".").map((part) => Number.parseInt(part, 10));
  for (const [index, wanted] of minimumGitVersion.entries()) {
    const part = parts[index];
    if (part === undefined || Number.isNaN(part)) return false;
    if (part !== wanted) return part < wanted;
  }
  return false;
}
