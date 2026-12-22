/**
 * The Chat names card of Settings (#1288): whether a model names the chats, with which model, when, which turns it
 * reads, and the person's rules. A drawing of a sample chat shows the choice at once.
 */
import type { ReactElement } from "react";
import { chatNameLimits } from "../../../../shared/chat-names.ts";
import { modelAliases, modelTierName } from "../../../../shared/engine-port.ts";
import { chatNamesDrawing, chatNamesFromForm, type ChatNamesForm } from "./chat-names-form.ts";
import { Card, ChoiceChips } from "./SettingsParts.tsx";

const modelChoices = modelAliases.map((model) => ({ value: model, label: modelTierName(model) }));

type NumberKey = keyof typeof chatNameLimits;

export function ChatNamesCard({
  form,
  rules,
  defaultRules,
  rulesLength,
  onForm,
  onRules,
}: {
  readonly form: ChatNamesForm;
  readonly rules: string;
  readonly defaultRules: string;
  readonly rulesLength: number;
  readonly onForm: (form: ChatNamesForm) => void;
  readonly onRules: (rules: string) => void;
}): ReactElement {
  const change = (part: Partial<ChatNamesForm>): void => onForm({ ...form, ...part });
  const number = (key: NumberKey, label: string, hint: string): ReactElement => (
    <label className="field chat-names-number">
      <span className="field-label">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={chatNameLimits[key]}
        value={form[key]}
        onChange={(event) => change({ [key]: event.target.value })}
      />
      <span className="field-hint">{hint}</span>
    </label>
  );
  return (
    <Card
      item="chat-names"
      title="Chat names"
      description="A chat takes the first line of its first message at once. A small model call can then give it a better name, and keep the name up to date."
    >
      <div className="check-row chat-names-switch">
        <span>Name chats with a model</span>
        <button
          type="button"
          className="toggle"
          role="switch"
          aria-checked={form.enabled}
          aria-label="Name chats with a model"
          onClick={() => change({ enabled: !form.enabled })}
        />
      </div>
      {form.enabled && (
        <>
          <ChoiceChips
            label="Model"
            hint="Fast costs the least. The engine of each chat runs it."
            value={form.model}
            choices={modelChoices}
            onChange={(model) => change({ model })}
          />
          <div className="chat-names-numbers">
            {number("everyTurns", "Ask again every", "Turns. 0: only after the first answer.")}
            {number("lastTurns", "Newest turns", "The model reads all of them.")}
            {number("samplePercent", "Share of the others", "Percent, spread over the chat.")}
            {number("sampleMax", "At most", "Turns of that share.")}
          </div>
          <label className="check-row">
            <input
              type="checkbox"
              checked={form.includeFirst}
              onChange={(event) => change({ includeFirst: event.target.checked })}
            />
            <span>Always include the first turn</span>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={form.readEarlierNames}
              onChange={(event) => change({ readEarlierNames: event.target.checked })}
            />
            <span>Read the earlier names, so the model can keep a name that still fits</span>
          </label>
          <ChatNamesDrawing form={form} />
        </>
      )}
      <label className="field">
        <span className="field-label">Rules for chat names</span>
        <textarea
          value={rules}
          maxLength={rulesLength}
          placeholder={defaultRules}
          onChange={(event) => onRules(event.target.value)}
        />
        <span className="field-hint">
          Empty: Eva&apos;s rules, shown in grey, apply. The rules live in your vault, in .eva/settings/chat-names.md. A
          name that you give by hand stays until you choose Rename automatically.
        </span>
      </label>
    </Card>
  );
}

/** A sample chat as a row of turns: the filled ones are those the model reads, and a mark shows each ask. */
function ChatNamesDrawing({ form }: { readonly form: ChatNamesForm }): ReactElement {
  const drawing = chatNamesDrawing(chatNamesFromForm(form));
  const asks = new Set(drawing.asks);
  return (
    <figure className="chat-names-drawing">
      <div className="chat-names-turns" role="img" aria-label={drawing.summary}>
        {drawing.read.map((read, index) => (
          <span key={index} className="chat-names-turn">
            <span className={read ? "chat-names-dot read" : "chat-names-dot"} />
            <span className={asks.has(index + 1) ? "chat-names-ask on" : "chat-names-ask"} />
          </span>
        ))}
      </div>
      <figcaption className="field-hint">
        <span className="chat-names-key">
          <span className="chat-names-dot read" /> read
        </span>
        <span className="chat-names-key">
          <span className="chat-names-dot" /> not read
        </span>
        <span className="chat-names-key">
          <span className="chat-names-ask on" /> Eva asks for a name
        </span>
        <span>{drawing.summary}</span>
      </figcaption>
    </figure>
  );
}
