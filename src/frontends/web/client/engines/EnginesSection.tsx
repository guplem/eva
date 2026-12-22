/** The AI engines page: the engine for new chats, then Claude Code and pi, each with numbered login steps. */
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { effortLevels, modelAliases, modelTierName, type ModelAlias } from "../../../../shared/engine-port.ts";
import {
  outwardActionCategories,
  outwardActionWords,
  type OutwardActionLevel,
} from "../../../../shared/outward-actions.ts";
import { effortName } from "../sessions/conversation-parts.ts";
import type { PiModel } from "../../../../shared/pi-login.ts";
import { api, type PublicSettings } from "../api/api.ts";
import { useLeaveGuard } from "../ui/UnsavedChangesDialog.tsx";
import { LoggedIn, reloadAfterSave } from "../settings/LoggedIn.tsx";
import { ProgressBar } from "../ui/Loading.tsx";
import { PermissionsCard } from "./PermissionsCard.tsx";
import { PiLoginPanel } from "./PiLoginPanel.tsx";
import { restartNote } from "../app/notes.ts";
import { answerWaitChoices } from "../ui/minute-choices.ts";
import { SaveButton } from "../ui/SaveButton.tsx";
import { engineLoginExpired } from "../alerts/problem-actions.ts";
import { stepMark } from "../settings/setup-summary.ts";
import { claudeProviderStatus, providerFromTexts, providerTexts, type ProviderTexts } from "./claude-provider-form.ts";
import { claudeProviderPresets } from "../../../../shared/claude-provider.ts";
import { ToolInstallButton } from "./ToolInstallButton.tsx";
import {
  Card,
  CheckRow,
  ChoiceChips,
  CommandLine,
  errorText,
  SecretField,
  SelectField,
  Steps,
  StatusPill,
  type SettingsContext,
} from "../settings/SettingsParts.tsx";

type EngineName = PublicSettings["config"]["engines"]["default"];
type PermissionMode = PublicSettings["config"]["engines"]["claudeCode"]["permissionMode"];

const engineChoices: readonly { value: EngineName; label: string }[] = [
  { value: "claude-code", label: "Claude Code" },
  { value: "pi", label: "pi" },
];

/** Each tier also names its Claude Code model, so the person knows what a tier runs. */
const claudeModels: Readonly<Record<ModelAlias, string>> = { opus: "Opus", sonnet: "Sonnet", haiku: "Haiku" };

const modelChoices = modelAliases.map((model) => ({
  value: model,
  label: `${modelTierName(model)} (${claudeModels[model]} in Claude Code)`,
}));

const effortChoices = effortLevels.map((effort) => ({ value: effort, label: effortName(effort) }));

const permissionModeChoices: readonly { value: PermissionMode; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "bypassPermissions", label: "Bypass permissions" },
];

export function EnginesSection({ context }: { readonly context: SettingsContext }): ReactElement {
  return (
    <>
      <DefaultEngineCard context={context} />
      <OutwardActionsCard context={context} />
      <AnswerTimeoutsCard context={context} />
      <PermissionsCard
        chosenClaudeMode={chosenMode(context)}
        // A new level changes the lists, so the card reads them again.
        levelsKey={outwardActionCategories.map((category) => context.settings.config.outwardActions[category]).join()}
      />
      <ClaudeCodeCard context={context} />
      <ClaudeProviderCard context={context} />
      <PiCard context={context} />
    </>
  );
}

function chosenMode(context: SettingsContext): { value: string; words: string } {
  const mode = context.settings.config.engines.claudeCode.permissionMode;
  return { value: mode, words: permissionModeChoices.find((choice) => choice.value === mode)?.label ?? mode };
}

function found(context: SettingsContext, engine: EngineName): boolean {
  // An engine that the page installed has no chats until a restart, but its login works at once.
  return (
    context.setup === null ||
    context.setup.engines.some((name) => name === engine) ||
    context.setup.installedEngines.some((name) => name === engine)
  );
}

function DefaultEngineCard({ context }: { readonly context: SettingsContext }): ReactElement {
  const config = context.settings.config;
  return (
    <Card
      item="default-engine"
      title="New chats"
      description="The engine that each new chat starts with, and the model and effort for each kind of chat. The engine is the AI program that answers you. One with a login is enough."
    >
      <SelectField
        label="Engine for new chats"
        value={config.engines.default}
        choices={engineChoices}
        onChange={(value) => void context.saveNow({ engines: { default: value } })}
      />
      <SelectField
        label="Model for Assistant chats"
        value={config.engines.defaultModel}
        choices={modelChoices}
        hint="Each chat can still pick another model in its chip."
        onChange={(value) => void context.saveNow({ engines: { defaultModel: value } })}
      />
      <SelectField
        label="Effort for Assistant chats"
        value={config.engines.defaultEffort}
        choices={effortChoices}
        hint="How much the model reasons before it answers. A model with no effort choice, such as Fast in Claude Code, ignores it."
        onChange={(value) => void context.saveNow({ engines: { defaultEffort: value } })}
      />
      <SelectField
        label="Model for Project chats"
        value={config.engines.projectDefaultModel}
        choices={modelChoices}
        hint="The work that Eva gives to a project uses it too."
        onChange={(value) => void context.saveNow({ engines: { projectDefaultModel: value } })}
      />
      <SelectField
        label="Effort for Project chats"
        value={config.engines.projectDefaultEffort}
        choices={effortChoices}
        onChange={(value) => void context.saveNow({ engines: { projectDefaultEffort: value } })}
      />
      <SelectField
        label="Claude Code permission mode"
        value={config.engines.claudeCode.permissionMode}
        choices={permissionModeChoices}
        hint="Auto: Claude Code asks you only about risky actions. Bypass permissions: Claude Code skips its own checks, so most actions run with no question. The levels of actions that reach other people still apply in Assistant chats. A clone that Eva does not trust always uses Auto. The cards below list what each kind of chat may do."
        onChange={(value) => void context.saveNow({ engines: { claudeCode: { permissionMode: value } } })}
      />
    </Card>
  );
}

const levelChoices: readonly { value: OutwardActionLevel; label: string }[] = [
  { value: "allow", label: "Allow" },
  { value: "ask", label: "Ask" },
  { value: "deny", label: "Deny" },
];

/**
 * One level for each outward action. The save sends only the changed category: the server merges
 * it into the others. The words say that this is a preference, so nobody takes it for a wall.
 */
function OutwardActionsCard({ context }: { readonly context: SettingsContext }): ReactElement {
  const levels = context.settings.config.outwardActions;
  return (
    <Card
      item="outward-actions"
      icon="shield"
      title="Actions that reach other people"
      description="Allow, ask or deny each kind of action. These are your preferences, not a protection against an agent that follows hidden instructions. They apply in Assistant chats, in every permission mode. A change applies from the next action."
    >
      {outwardActionCategories.map((category) => (
        <ChoiceChips
          key={category}
          label={outwardActionWords[category].title}
          hint={outwardActionWords[category].covers}
          value={levels[category]}
          choices={levelChoices}
          onChange={(value) => void context.saveNow({ outwardActions: { [category]: value } })}
        />
      ))}
    </Card>
  );
}

/** How long Eva waits for the person (#938). "null" in the select is no limit. */
function AnswerTimeoutsCard({ context }: { readonly context: SettingsContext }): ReactElement {
  const limits = context.settings.config.answerTimeouts;
  const minutes = (value: string): number | null => (value === "null" ? null : Number(value));
  return (
    <Card
      item="answer-timeouts"
      icon="clock"
      title="Time to answer"
      description="How long a chat waits for your answer. The time that a chat waits does not count toward the 2-hour limit of a turn. A turn always ends after 12 hours, so a wait never pauses the vault sync and the updates for longer. A change applies from the next request."
    >
      <SelectField
        label="Permissions"
        value={String(limits.permissionMinutes)}
        choices={answerWaitChoices(limits.permissionMinutes)}
        hint="A request to allow or deny an action. With no answer in time, Eva denies it."
        onChange={(value) => void context.saveNow({ answerTimeouts: { permissionMinutes: minutes(value) } })}
      />
      <SelectField
        label="Questions"
        value={String(limits.questionMinutes)}
        choices={answerWaitChoices(limits.questionMinutes)}
        hint="A question that the AI asks you, with options to pick. With no answer in time, the AI asks you again in the chat."
        onChange={(value) => void context.saveNow({ answerTimeouts: { questionMinutes: minutes(value) } })}
      />
    </Card>
  );
}

/** A Claude subscription logs in with a token from `claude setup-token`, which Eva can run for the page. */
export function ClaudeCodeCard({ context }: { readonly context: SettingsContext }): ReactElement {
  const saved = context.settings.secretsSet.claudeOauthToken;
  // The provider wins over the subscription while both are saved (#1215).
  const providerInUse =
    context.settings.config.engines.claudeCode.provider !== null && context.settings.secretsSet.claudeProviderKey;
  const installed = found(context, "claude-code");
  const [terminalSteps, setTerminalSteps] = useState(false);
  const [loggingInAgain, setLoggingInAgain] = useState(false);
  const engineStep = context.setup?.progress.find((step) => step.key === "engine");
  // Without a token, Claude Code is the way to finish a missing engine step, so it needs the person too.
  const engineMissing = engineStep?.state === "missing";
  const card = (children: ReactNode): ReactElement => (
    <Card
      item="claude-code"
      title="Claude Code"
      description="Use your Claude subscription. Eva never uses an Anthropic API key."
      aside={<StatusPill state={!installed || (!saved && engineMissing) ? "missing" : saved ? "done" : "optional"} />}
    >
      {providerInUse && (
        <div className="callout">
          Claude Code uses the provider of the card Claude Code with another provider, not this login. Its Test tests
          the provider.
        </div>
      )}
      {children}
    </Card>
  );
  // A failed last test, as of an expired token, keeps the steps. The engine step may test pi instead.
  const testFailed = engineStep?.check === "claude-code" && stepMark(engineStep) === "failed";
  // A chat turn can find the expired token before any test runs.
  // With a provider in use, the problem is the provider key, not this login.
  const expired = !providerInUse && engineLoginExpired(context.status?.problemDetails ?? [], "claude-code");
  const failed = testFailed || expired;
  const loginWorks = installed && saved && !failed;
  if (loginWorks && !loggingInAgain)
    return card(
      <>
        <LoggedIn
          service="Claude Code"
          logOut={() => api.removeSecret("claudeOauthToken")}
          warning="Eva removes the Claude Code token from this machine. Chats with Claude Code stop until you log in again."
          context={context}
          onLogInAgain={() => setLoggingInAgain(true)}
        />
        <CheckRow name="claude-code" label="Test the Claude Code token" />
      </>,
    );
  return card(
    <>
      {!installed && (
        <>
          <div className="callout warning">
            Eva did not find the claude program on this machine. Press Install Claude Code, and Eva installs it. Then
            log in here.
          </div>
          <ToolInstallButton program="claude" name="Claude Code" context={context} />
        </>
      )}
      {installed && failed && (
        <div className="callout warning">
          {expired ? "The Claude Code login expired." : "The last test of the Claude Code token failed."} Log in again.
        </div>
      )}
      {loginWorks && (
        <button className="link-button" onClick={() => setLoggingInAgain(false)}>
          Keep the current login
        </button>
      )}
      {installed && <ClaudeLoginSteps context={context} onLoggedIn={() => setLoggingInAgain(false)} />}
      {installed && !terminalSteps ? (
        <button className="link-button" onClick={() => setTerminalSteps(true)}>
          Get a token in a terminal instead
        </button>
      ) : (
        <Steps>
          <li>
            On any computer with a browser, open a terminal. Copy this command, paste it there and press Enter:
            <CommandLine command="claude setup-token" />
          </li>
          <li>A browser page opens. Log in with your Claude account, and allow the access.</li>
          <li>The terminal shows a long token. Copy it, and paste it here:</li>
        </Steps>
      )}
      <SecretField
        name="claudeOauthToken"
        label="Claude Code token"
        saved={saved}
        help={`${installed ? "The login above saves it here. You can also paste a token. " : ""}It starts with sk-ant-oat. It stays on this machine, never in your vault.`}
        check="claude-code"
        onChanged={(note) => reloadAfterSave(context, note)}
        onSaved={() => setLoggingInAgain(false)}
      />
    </>,
  );
}

/**
 * The login with no terminal: Eva runs `claude setup-token` on her computer, and the person logs
 * in on Claude's page from any device. The token never reaches the page.
 */
function ClaudeLoginSteps({
  context,
  onLoggedIn,
}: {
  readonly context: SettingsContext;
  readonly onLoggedIn: () => void;
}): ReactElement {
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [code, setCode] = useState("");
  // One request at a time: a double tap would start a second login and end the first one.
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [finishing, setFinishing] = useState(false);
  // Finish ends a login, so the question offers no save. While it runs, the guard waits.
  useLeaveGuard(code.trim() !== "" && !busy, null);

  const start = async (): Promise<void> => {
    setBusy(true);
    setStarting(true);
    // A new start ends the old login on Eva's computer, even when the new one fails.
    setLoginUrl(null);
    try {
      // A phone blocks a window that opens after a wait, so the page shows a link instead.
      setLoginUrl((await api.startClaudeLogin()).url);
    } catch (error) {
      context.notify(errorText(error));
    } finally {
      setBusy(false);
      setStarting(false);
    }
  };

  const finish = async (): Promise<void> => {
    setBusy(true);
    setFinishing(true);
    try {
      await api.finishClaudeLogin(code);
      setCode("");
      setLoginUrl(null);
      context.noteAndReload(restartNote("Logged in to Claude. Press Restart Eva so that chats use the new login."));
      // The setup steps reload above; the settings hold the "Saved" state of the token field.
      context.reloadSettings();
      onLoggedIn();
    } catch (error) {
      // Each failed Finish ends the login on Eva's computer, so the old link leads nowhere.
      setLoginUrl(null);
      context.notify(errorText(error));
    } finally {
      setBusy(false);
      setFinishing(false);
    }
  };
  // The server checks this too; here a bad paste keeps the link, as it never reaches claude.
  const codeReady = code.trim() !== "" && !/\s/.test(code.trim());

  return (
    <Steps>
      <li>
        Press Start the login. Eva makes a login link for you, which takes a few seconds.
        <div className="button-row">
          {/* After the link comes, the main action moves to step 2, so this button steps back. */}
          <button className={loginUrl === null ? "primary" : "ghost"} disabled={busy} onClick={() => void start()}>
            {starting ? "Making the link…" : loginUrl === null ? "Start the login" : "Start again"}
          </button>
          {loginUrl !== null && <span className="field-hint">The link is ready. Go to step 2.</span>}
        </div>
        {starting && <ProgressBar label="Eva makes the login link…" />}
      </li>
      <li>
        Open Claude&apos;s page. Log in with your own Claude account, and allow the access.
        <div className="button-row">
          {loginUrl === null ? (
            // A disabled button keeps the place of the link, so the person sees what comes.
            <button disabled>Open Claude&apos;s page</button>
          ) : (
            <a className="button-link" href={loginUrl} target="_blank" rel="noreferrer">
              Open Claude&apos;s page
            </a>
          )}
        </div>
      </li>
      <li>
        Claude&apos;s page shows a code. Copy it, paste it here, and press Finish:
        <div className="inline-form">
          {/* Always here: a phone may reload the page while the person is on Claude's page. */}
          <input
            aria-label="The code from Claude's page"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            disabled={finishing}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <button className="primary" disabled={busy || !codeReady} onClick={() => void finish()}>
            {finishing ? "Checking the code…" : "Finish"}
          </button>
        </div>
        {finishing && (
          <ProgressBar label="Eva gives the code to Claude and waits for the token. This takes a few seconds." />
        )}
      </li>
    </Steps>
  );
}

/**
 * Claude Code with the API key of another provider, such as DeepSeek or OpenRouter (#1215). A preset
 * only fills the fields. The provider and its key save apart, and only both together are used.
 */
function ClaudeProviderCard({ context }: { readonly context: SettingsContext }): ReactElement {
  const saved = context.settings.config.engines.claudeCode.provider;
  const keySaved = context.settings.secretsSet.claudeProviderKey;
  const initial = providerTexts(saved);
  const [texts, setTexts] = useState(initial);
  const parsed = providerFromTexts(texts);
  const changed = (Object.keys(initial) as (keyof ProviderTexts)[]).some((key) => texts[key].trim() !== initial[key]);
  const save = async (): Promise<boolean> => {
    if (!parsed.ok) return false;
    return context.saveNow({ engines: { claudeCode: { provider: parsed.provider } } });
  };
  // A half provider cannot save, but its typed text still asks before it goes.
  useLeaveGuard(changed, parsed.ok ? save : null);
  const preset = claudeProviderPresets.find((one) => sameTexts(texts, providerTexts(one.provider)));
  const status = claudeProviderStatus(saved, keySaved);
  return (
    <Card
      item="claude-provider"
      title="Claude Code with another provider"
      description="Use the API key of a provider with an Anthropic-compatible endpoint, such as DeepSeek or OpenRouter, instead of your Claude subscription. It is optional."
      aside={<StatusPill state={saved !== null && keySaved ? "done" : "optional"} />}
    >
      {status !== null && <div className="callout">{status}</div>}
      <ChoiceChips
        label="Provider"
        value={preset?.id ?? "other"}
        choices={[
          ...claudeProviderPresets.map((one) => ({ value: one.id, label: one.name })),
          { value: "other" as const, label: "Other" },
        ]}
        hint="A provider fills the fields with the values of its own guide. You can change each one."
        onChange={(id) => {
          const chosen = claudeProviderPresets.find((one) => one.id === id);
          // Other empties the fields for the person's own provider.
          setTexts(providerTexts(chosen?.provider ?? null));
        }}
      />
      {preset?.id === "openrouter" && (
        <p className="field-hint">
          OpenRouter guarantees Claude Code only with Anthropic models. Another model can miss tools or images.
        </p>
      )}
      <label className="field">
        <span className="field-label">Web address</span>
        <input
          type="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="https://"
          value={texts.baseUrl}
          onChange={(event) => setTexts((current) => ({ ...current, baseUrl: event.target.value }))}
        />
      </label>
      {modelAliases.map((model) => (
        <label key={model} className="field">
          <span className="field-label">{modelTierName(model)} model</span>
          <input
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={texts[model]}
            onChange={(event) => setTexts((current) => ({ ...current, [model]: event.target.value }))}
          />
        </label>
      ))}
      <p className="field-hint">
        {parsed.ok
          ? "Subagents use the Fast model. Empty every field to remove the provider."
          : "Fill the web address, with https://, and every model. Or empty every field to remove the provider."}
      </p>
      <div className="button-row">
        <SaveButton className="primary" disabled={!changed || !parsed.ok} onSave={save}>
          Save the provider
        </SaveButton>
      </div>
      <SecretField
        name="claudeProviderKey"
        label="provider API key"
        saved={keySaved}
        help="The API key from the provider's page. It stays on this machine, never in your vault."
        // The Test runs Claude Code: with no provider saved, it would test the subscription instead.
        {...(saved === null ? {} : { check: "claude-code" })}
        onChanged={(note) => reloadAfterSave(context, note)}
      />
    </Card>
  );
}

function sameTexts(one: ProviderTexts, other: ProviderTexts): boolean {
  return (Object.keys(one) as (keyof ProviderTexts)[]).every((key) => one[key].trim() === other[key]);
}

function PiCard({ context }: { readonly context: SettingsContext }): ReactElement {
  const initial = piModelTexts(context.settings.config.engines.pi.models);
  const [models, setModels] = useState(initial);
  const installed = found(context, "pi");
  const save = (): Promise<boolean> => context.saveNow({ engines: { pi: { models: piModels(models) } } });
  // The save trims, so a space at the end is no change.
  const changed = modelAliases.some((model) => models[model].trim() !== initial[model]);
  useLeaveGuard(changed, save);
  // The models of pi's logins, which each field suggests. Free text still saves: a list that fails stays empty.
  const [choices, setChoices] = useState<readonly PiModel[]>([]);
  const loadChoices = (): void => {
    api.piModels().then(setChoices, () => undefined);
  };
  useEffect(() => {
    if (installed) loadChoices();
  }, [installed]);
  return (
    <Card
      item="pi"
      title="pi"
      description="pi runs models of other providers, such as ChatGPT, GitHub Copilot or OpenRouter. It is optional."
    >
      {installed ? (
        <PiLoginPanel context={context} onLoginsChanged={loadChoices} />
      ) : (
        <>
          <div className="callout">
            Eva did not find the pi program on this machine. Press Install pi, and Eva installs it.
          </div>
          <ToolInstallButton program="pi" name="pi" context={context} />
        </>
      )}
      <p className="field-hint">
        {choices.length > 0
          ? "The pi model of each tier. Type to pick one of your logins' models, or any name that pi knows. An empty field uses pi's own default."
          : "The pi model of each tier, such as openai/gpt-5. An empty field uses pi's own default."}
      </p>
      {modelAliases.map((model) => (
        <label key={model} className="field">
          <span className="field-label">{modelTierName(model)} model in pi</span>
          <input
            list="pi-model-choices"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={models[model]}
            onChange={(event) => setModels((texts) => ({ ...texts, [model]: event.target.value }))}
          />
        </label>
      ))}
      <datalist id="pi-model-choices">
        {choices.map((choice) => (
          <option key={choice.id} value={choice.id} label={choice.name} />
        ))}
      </datalist>
      <div className="button-row">
        <SaveButton className="primary" disabled={!changed} onSave={save}>
          Save the models
        </SaveButton>
      </div>
      <CheckRow name="pi" label="Test pi" />
    </Card>
  );
}

type PiModels = PublicSettings["config"]["engines"]["pi"]["models"];

function piModelTexts(models: PiModels): Record<ModelAlias, string> {
  return { opus: models.opus ?? "", sonnet: models.sonnet ?? "", haiku: models.haiku ?? "" };
}

function piModels(texts: Readonly<Record<ModelAlias, string>>): PiModels {
  const model = (text: string): string | null => (text.trim() === "" ? null : text.trim());
  return { opus: model(texts.opus), sonnet: model(texts.sonnet), haiku: model(texts.haiku) };
}
