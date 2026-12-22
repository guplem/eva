/** The programs that `eva setup` installs when they are missing: the engines, uv and gh. */
import type { EngineFolders, EvaConfig } from "../../core/settings/home.ts";
import {
  engineProgramNames,
  findEngineProgram,
  findGh,
  findUv,
  ghTooOld,
  installEngine,
  installGh,
  installUv,
  type EngineInstallInputs,
} from "../../core/engine-install/engine-install.ts";
import { doneLine, noteLine } from "./setup-output.ts";
import { isEvaError } from "../../shared/errors.ts";
import { quoteForShell, withVariable } from "./engine-logins.ts";
import type { SetupOptions } from "./setup-questions.ts";

/**
 * Installs each engine's missing program, then uv, with no question: one path is simpler than a choice.
 * A failed install gives the steps, and setup goes on.
 */
export async function installEngines(
  options: SetupOptions,
  config: EvaConfig,
  engineFolders: EngineFolders,
): Promise<void> {
  for (const engine of ["claude-code", "pi"] as const) {
    const inputs: EngineInstallInputs = {
      runner: options.runner,
      environment: options.installEnvironment,
      platform: options.platform,
      arch: options.arch,
      homeFolder: options.userHome,
      configured: engine === "claude-code" ? config.engines.claudeCode.executable : config.engines.pi.executable,
      ...(options.piReleasesBaseUrl === undefined ? {} : { piReleasesBaseUrl: options.piReleasesBaseUrl }),
    };
    const name = engineProgramNames[engine];
    if ((await findEngineProgram(engine, inputs)) !== null) {
      options.write(doneLine(`${name} is installed.`));
      continue;
    }
    options.write(noteLine(`Installing ${name}. This can take a few minutes.`));
    let program: string;
    try {
      program = await installEngine(engine, inputs);
    } catch (error) {
      if (!isEvaError(error, "engine_install_failed")) throw error;
      options.write(noteLine(`${error.message} Setup goes on without it.`));
      continue;
    }
    options.write(doneLine(`Installed ${name}: ${program}.`));
    const run = commandLine(program, options.platform);
    options.write(
      noteLine(
        engine === "claude-code"
          ? `For a Claude subscription, run \`${run} setup-token\` in another terminal. It makes the token for the Claude question.`
          : `For another provider, run \`${piLogin(run, engineFolders, options.platform)}\` in another terminal, and type /login. Never choose Anthropic: a Claude login in pi bills as extra usage.`,
      ),
    );
  }
  await installMissingUv(options);
  await installMissingGh(options);
}

/** The agents push and open pull requests with gh, and Eva's GitHub login needs a new one (#244). */
async function installMissingGh(options: SetupOptions): Promise<void> {
  const inputs: EngineInstallInputs = {
    runner: options.runner,
    environment: options.installEnvironment,
    platform: options.platform,
    arch: options.arch,
    homeFolder: options.userHome,
    ...(options.ghReleaseUrl === undefined ? {} : { ghReleaseUrl: options.ghReleaseUrl }),
  };
  const found = await findGh(inputs);
  if (found !== null && !ghTooOld(found.version)) {
    options.write(doneLine("gh is installed."));
    return;
  }
  options.write(
    noteLine(
      found === null
        ? "Installing gh, for your agents' pushes."
        : `Installing a new gh: gh ${found.version} is too old for Eva's GitHub login.`,
    ),
  );
  try {
    options.write(doneLine(`Installed gh: ${await installGh(inputs)}.`));
  } catch (error) {
    if (!isEvaError(error, "engine_install_failed")) throw error;
    options.write(noteLine(`${error.message} Setup goes on without it.`));
  }
}

/** The Google tools and pskill run with uv. Its installer needs no administrator, as the harnesses do. */
async function installMissingUv(options: SetupOptions): Promise<void> {
  const inputs: EngineInstallInputs = {
    runner: options.runner,
    environment: options.installEnvironment,
    platform: options.platform,
    arch: options.arch,
    homeFolder: options.userHome,
  };
  if ((await findUv(inputs)) !== null) {
    options.write(doneLine("uv is installed."));
    return;
  }
  options.write(noteLine("Installing uv, for the Google tools."));
  try {
    options.write(doneLine(`Installed uv: ${await installUv(inputs)}.`));
  } catch (error) {
    if (!isEvaError(error, "engine_install_failed")) throw error;
    options.write(noteLine(`${error.message} Setup goes on without it.`));
  }
}

/** How a person types the program in their shell: a bare name as it is, or a quoted path. */
function commandLine(program: string, platform: NodeJS.Platform): string {
  if (!/[\\/]/.test(program)) return program;
  // PowerShell runs a quoted path only after its call operator.
  return platform === "win32" ? `& ${quoteForShell(program, platform)}` : quoteForShell(program, platform);
}

/** The pi command for a login. Each instance keeps its pi login in its own folder. */
function piLogin(run: string, engineFolders: EngineFolders, platform: NodeJS.Platform): string {
  return withVariable("PI_CODING_AGENT_DIR", engineFolders.piAgent, [run], platform);
}
