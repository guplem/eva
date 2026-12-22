/**
 * `eva setup`: asks for each setting and writes the instance home.
 * An empty answer keeps the current value. With `--non-interactive`, each answer comes from
 * an environment variable instead (`setupEnvironmentNames`), and a bad answer stops setup.
 */
import {
  cleanGoogleClientId,
  cleanGoogleClientSecret,
  googleClientIdProblem,
} from "../../core/google/google-client.ts";
import { existsSync } from "node:fs";
import {
  homePaths,
  instanceNameOf,
  loadConfig,
  saveConfig,
  engineFolders as engineFoldersOf,
  type EngineFolders,
  loadSecrets,
  saveSecrets,
  type EvaConfig,
  type EvaSecrets,
} from "../../core/settings/home.ts";
import { engineProgramNames } from "../../core/engine-install/engine-install.ts";
import { claudeCodeLoggedIn, piLoginState } from "../../core/setup/logins.ts";
import { claudeProviderVariables } from "../../shared/claude-provider.ts";
import { doneLine, indented, noteLine, stepLines } from "./setup-output.ts";
import { isProcessAlive, readBootId, runningInstancePid } from "../../core/instance/instance-lock.ts";
import { changeSettings, loadSettings, vaultSettingsPath } from "../../core/settings/settings.ts";
import { vaultNeedsPush } from "../../core/vault/vault-clone.ts";
import type { EngineName } from "../../shared/engine-port.ts";
import { EvaError, isEvaError } from "../../shared/errors.ts";
import { engineLoginReport, engineLoginState, engineLoginSteps, type EngineLoginState } from "./engine-logins.ts";
import { type SetupOptions, type SetupQuestion, splitList, setupEnvironmentNames } from "./setup-questions.ts";
import { recordGithubAccount, askGithubLoginOf, logInAgentsGh } from "./setup-github.ts";
import { installEngines } from "./setup-programs.ts";
import { firstFreePort, otherInstancePorts, readPort } from "./setup-port.ts";
import { isEmptyFolder, askVault, offerVaultPush } from "./setup-vault.ts";

/**
 * Returns whether setup saved anything after `afterEssentials`, when a running Eva would need a
 * restart, and whether the person finishes the setup on the web page.
 */
export async function runSetup(given: SetupOptions): Promise<{ changedAfterStart: boolean; finishOnPage: boolean }> {
  // Inside a step, each line lines up under the step's title.
  const options: SetupOptions = { ...given, write: indented(given.write) };
  const paths = homePaths(options.paths.root);
  // Each answer is saved at once, on top of the files as they are now: Ctrl+C loses nothing, and
  // a change from the web page, which writes the same files, is never undone.
  const config = (): EvaConfig => loadSettings(paths).config;
  const secrets = (): EvaSecrets => loadSecrets(paths);
  const refusal: { error: EvaError | null } = { error: null };
  const progress = { started: false, changedAfterStart: false };
  const saveSetting = (change: Readonly<Record<string, unknown>>): void => {
    progress.changedAfterStart ||= progress.started;
    try {
      changeSettings(paths, change);
    } catch (error) {
      // A vault that a newer Eva migrated refuses a change; the questions go on, so no token is lost.
      if (!isEvaError(error, "vault_ahead")) throw error;
      refusal.error ??= error;
    }
  };
  const saveSecret = (name: keyof EvaSecrets, value: string): void => {
    progress.changedAfterStart ||= progress.started;
    saveSecrets(paths, { ...secrets(), [name]: value });
  };
  // Once for each token: a new login, and a token from before Eva kept the account, which a rerun reads.
  const tokenAtStart = secrets().githubToken;
  let recordedToken: string | undefined;
  const recordAccount = async (): Promise<void> => {
    const token = secrets().githubToken;
    if (token === undefined || token === recordedToken) return;
    recordedToken = token;
    if (await recordGithubAccount(options, token, token !== tokenAtStart))
      progress.changedAfterStart ||= progress.started;
  };
  // Only the machine's file: a merge with defaults would write over the vault's own settings.
  const saveVaultPath = (folder: string): void => {
    progress.changedAfterStart ||= progress.started;
    saveConfig(paths, { ...loadConfig(paths), vaultPath: folder });
  };
  const ask = async (key: SetupQuestion, question: string): Promise<string> =>
    (await options.ask(key, question)).trim();
  // A provider with its key is a Claude Code login too (#1215).
  const claudeLoginSaved = (): boolean =>
    secrets().claudeOauthToken !== undefined ||
    claudeProviderVariables(config().engines.claudeCode.provider, secrets().claudeProviderKey) !== null;
  /** A person is not asked again for a step done already, on the page or in an earlier setup. */
  const done = (isDone: boolean): boolean => options.interactive && isDone;
  const engineFolders = engineFoldersOf(paths);
  const loginState = (folders: EngineFolders): Promise<EngineLoginState> =>
    engineLoginState({
      folders,
      claudeTokenSaved: claudeLoginSaved(),
      claudeProviderSaved:
        claudeProviderVariables(config().engines.claudeCode.provider, secrets().claudeProviderKey) !== null,
      runner: options.runner,
      environment: options.environment,
    });
  // Only a script picks the default engine. For a person, the engine with a login wins (below).
  const engine = options.interactive ? "" : await ask("engine", "Default engine, claude-code or pi: ");
  if (engine === "claude-code" || engine === "pi") saveSetting({ engines: { default: engine } });
  else if (engine !== "") throw new EvaError("config_invalid", "The engine must be claude-code or pi.");
  // Only a script skips the installs, such as a test or a machine image that brings its own engines.
  const install = options.interactive ? "" : await ask("installEngines", "Install the missing engines and uv? [Y/n]: ");
  if (install !== "" && !/^(y(es)?|no?)$/i.test(install))
    throw new EvaError("config_invalid", "The answer to install the engines must be yes or no.");
  // Before the token question, so the person can run `claude setup-token` with the new program.
  if (!/^no?$/i.test(install)) await installEngines(options, config(), engineFolders);

  // The running Eva of this home holds her own port, so a rerun of setup keeps it.
  const freePort =
    runningInstancePid(paths.lock, { bootId: readBootId(process.platform), isProcessAlive }) === null
      ? await firstFreePort(config().port, otherInstancePorts(paths))
      : config().port;
  // Only a script (EVA_PORT) picks the port; a person gets the free one, and `eva settings` changes it.
  saveSetting({ port: options.interactive ? freePort : await readPort(ask, freePort) });
  // Before Eva can start: her page and the `eva` commands need this token.
  if (secrets().localApiToken === undefined) saveSecret("localApiToken", options.newToken());
  const place = (await options.afterEssentials?.()) ?? "terminal";
  if (place === "page") {
    if (refusal.error !== null) throw refusal.error;
    // The page asks the rest, so a running Eva needs no restart for setup's answers.
    return { changedAfterStart: false, finishOnPage: true };
  }
  progress.started = true;

  for (const line of stepLines("Vault and GitHub")) options.write(line);
  const detectedTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const timeZone = done(config().timeZone !== null)
    ? ""
    : await ask("timeZone", `Time zone, such as Europe/Madrid [${config().timeZone ?? detectedTimeZone}]: `);
  if (timeZone !== "") saveSetting({ timeZone });

  const vaultReady = (): boolean => {
    const folder = config().vaultPath;
    return folder !== null && !isEmptyFolder(folder);
  };
  // Only a person: a script answers every question again on each run.
  const vaultWasReady = done(vaultReady());
  if (vaultWasReady) options.write(doneLine(`Vault: ${config().vaultPath ?? ""}`));
  if (!vaultWasReady) await askVault(options, ask, saveVaultPath, saveSecret, recordAccount);
  else if (!done(secrets().githubToken !== undefined)) {
    // Private projects need the token too, so a ready vault still gets the question.
    if (options.interactive && options.githubLogin !== null)
      await askGithubLoginOf(options, ask, saveSecret, options.githubLogin, false);
    else {
      const githubToken = await ask("githubToken", "GitHub token, for private projects (Enter to skip): ");
      if (githubToken !== "") saveSecret("githubToken", githubToken);
    }
  }
  await recordAccount();
  await logInAgentsGh(options, secrets().githubToken, tokenAtStart, engineFolders.gh);
  const readyVault = config().vaultPath;
  // A new vault that had no GitHub login yet gets the push now. One with a remote has its push from sync.
  if (
    vaultWasReady &&
    readyVault !== null &&
    (await vaultNeedsPush({ folder: readyVault, runner: options.runner, environment: options.environment }))
  ) {
    options.write(`The vault in ${readyVault} is in no GitHub repository yet.`);
    await offerVaultPush(options, readyVault, ask);
  }
  // A vault brings the person's settings from another machine; a script's engine answer still wins.
  if (engine === "claude-code" || engine === "pi") saveSetting({ engines: { default: engine } });
  // A cloned vault brings the person's settings from another machine; an answer above still wins.
  if (timeZone !== "") saveSetting({ timeZone });
  else if (config().timeZone === null) saveSetting({ timeZone: detectedTimeZone });

  if (!done(config().trust.trustedRepositoryOwners.length > 0)) {
    const owners = await ask(
      "trustedOwners",
      `Other GitHub accounts or organizations whose repositories you trust (Eva trusts her own GitHub login already), comma-separated [${config().trust.trustedRepositoryOwners.join(", ") || "none"}]: `,
    );
    if (owners !== "") saveSetting({ trust: { trustedRepositoryOwners: splitList(owners) } });
  }

  for (const line of stepLines("AI login")) options.write(line);
  // A script gets no steps: setup ends at once, and the report at the end says what to run.
  if (options.interactive) {
    const steps = engineLoginSteps(await loginState(engineFolders), engineFolders, options.platform);
    if (steps.length === 0) options.write(doneLine("Each engine and GitHub tool has its login."));
    for (const line of steps.map(noteLine)) options.write(line);
  }
  if (!done(claudeLoginSaved())) {
    const claudeToken = await ask(
      "claudeToken",
      `Claude token from \`claude setup-token\` (Enter to skip${secrets().claudeOauthToken === undefined ? "" : ", one is saved"}): `,
    );
    if (claudeToken !== "") saveSecret("claudeOauthToken", claudeToken);
  }
  if (options.interactive)
    options.write(
      noteLine("To use a DeepSeek or OpenRouter key with Claude Code, open Settings > AI engines in the web app."),
    );
  if (engine === "") {
    const piFolder = engineFolders.piAgent;
    // Without a token, Claude Code uses the login in this instance's folder.
    const claudeFolder = engineFolders.claude;
    const logins = {
      "claude-code": claudeCodeLoggedIn(secrets(), config().engines.claudeCode.provider, claudeFolder),
      pi: piLoginState(piFolder) === "ok",
    };
    const moved = loggedInEngine(config().engines.default, logins);
    if (moved !== null) {
      saveSetting({ engines: { default: moved } });
      options.write(
        `Eva uses ${engineProgramNames[moved]}: it has a login, and the other engine has none. To change the default engine, open Settings in the web app.`,
      );
    }
  }

  for (const line of stepLines("Telegram")) options.write(line);
  if (done(secrets().telegramBotToken !== undefined)) options.write(doneLine("The Telegram bot is set up."));
  if (!done(secrets().telegramBotToken !== undefined)) {
    const telegramToken = await ask(
      "telegramToken",
      `Telegram bot token from BotFather, optional (Enter to skip${secrets().telegramBotToken === undefined ? "" : ", one is saved"}): `,
    );
    if (telegramToken !== "") saveSecret("telegramBotToken", telegramToken);
  }
  if (secrets().telegramBotToken !== undefined && !done(config().telegram.allowedChatId !== null)) {
    const current = config().telegram.allowedChatId;
    const chatId = await ask(
      "telegramChatId",
      `Telegram chat id that may talk to Eva (Enter to pair with a code instead) [${current === null ? "none" : String(current)}]: `,
    );
    // A group id saves no person, so any member of the group could act. The pairing code keeps the
    // person who sent it, so a group pairs only that way.
    if (/^\d+$/.test(chatId)) saveSetting({ telegram: { allowedChatId: Number(chatId) } });
    else if (/^-\d+$/.test(chatId)) {
      const problem = "This is a group chat id. To pair a group, send the pairing code in the group.";
      if (!options.interactive) throw new EvaError("config_invalid", problem);
      options.write(`${problem} The code is in \`eva status\`.`);
    } else if (chatId !== "") {
      const problem = "A Telegram chat id is a whole number.";
      if (!options.interactive) throw new EvaError("config_invalid", problem);
      options.write(`${problem} Pair the chat with the code from \`eva status\` instead.`);
    }
  }

  for (const line of stepLines("Google and voice notes")) options.write(line);
  if (done(config().google.email !== null)) options.write(doneLine(`Google: ${config().google.email ?? ""}`));
  if (!done(config().google.email !== null)) {
    options.write(
      noteLine("Press Enter to skip Google. Settings on Eva's page show each Google step, with its links."),
    );
    const googleEmail = await ask(
      "googleEmail",
      `Google account for Calendar, Drive, Contacts and Tasks [${config().google.email ?? "none"}]: `,
    );
    if (googleEmail !== "") saveSetting({ google: { email: googleEmail } });
  }
  const googleClient = (): boolean =>
    secrets().googleOauthClientId !== undefined && secrets().googleOauthClientSecret !== undefined;
  if (config().google.email !== null && !done(googleClient())) {
    // A copied client id can come as a link; one that is still no client id fails only on Google's page (#323).
    const clientId = cleanGoogleClientId(await ask("googleClientId", "Google OAuth client id (Enter to keep): "));
    const idProblem = clientId === "" ? null : googleClientIdProblem(clientId);
    if (idProblem !== null) {
      if (!options.interactive) throw new EvaError("config_invalid", idProblem);
      options.write(`${idProblem} Paste it in Settings on Eva's page, or run \`eva setup\` again.`);
    } else if (clientId !== "") saveSecret("googleOauthClientId", clientId);
    const clientSecret = cleanGoogleClientSecret(
      await ask("googleClientSecret", "Google OAuth client secret (Enter to keep): "),
    );
    if (clientSecret !== "") saveSecret("googleOauthClientSecret", clientSecret);
  }

  if (!done(config().voice.modelPath !== null)) {
    const voiceModel = await ask(
      "voiceModel",
      `whisper.cpp model file for voice notes [${config().voice.modelPath ?? "none"}]: `,
    );
    if (voiceModel !== "") saveSetting({ voice: { modelPath: voiceModel } });
  }

  if (refusal.error !== null) throw refusal.error;
  given.write("");
  given.write("Setup is over.");
  const state = await loginState(engineFolders);
  const claudeTokenHint = options.interactive
    ? `run \`eva --instance ${instanceNameOf(paths)} setup\` again, and give it the token`
    : `run setup again with the token in ${setupEnvironmentNames.claudeToken}`;
  for (const line of engineLoginReport(state, engineFolders, claudeTokenHint, options.platform)) {
    options.write(line);
  }
  const vaultPath = config().vaultPath;
  const files = [
    paths.config,
    paths.secrets,
    ...(vaultPath !== null && existsSync(vaultPath) ? [vaultSettingsPath(vaultPath)] : []),
  ];
  options.write(`Saved ${files.join(", ")}.`);
  return { changedAfterStart: progress.changedAfterStart, finishOnPage: false };
}

/**
 * The default engine moves only when it has no login and the other engine has one. So Claude
 * Code stays when both have a login, and a choice made on the web page stays too.
 */
function loggedInEngine(current: EngineName, logins: Readonly<Record<EngineName, boolean>>): EngineName | null {
  const other: EngineName = current === "claude-code" ? "pi" : "claude-code";
  return logins[current] || !logins[other] ? null : other;
}
