/**
 * Names the chats (issue 50, #1288). A model names a chat after its first turn, and again every few
 * turns, by the person's rules in the vault's `.eva/settings/chat-names.md` or by Eva's default rules.
 * The vault's `chatNames` setting chooses when, with which model, and which turns the model reads.
 * The person can also ask for a new name at any time (#996).
 */
import { existsSync, rmSync } from "node:fs";
import {
  movedSettingsFile,
  readablePath,
  writeSettingsFile,
  type VaultSettingsFile,
} from "../settings/settings-folder.ts";
import { namesAfterTurn, turnsToRead, type ChatNameSettings } from "../../shared/chat-names.ts";
import { readTextTolerant } from "../../shared/files.ts";
import type { Logger } from "../../shared/logger.ts";
import { assertVaultWritable } from "../migrations/migrations.ts";
import type { ModelCallResult, ModelCalls } from "../model-calls/model-calls.ts";
import { turnText } from "./chat-summary.ts";
import type { BranchNameRequest } from "./session-manager.ts";

/** A name reads a short part of each turn, so even many turns make a small call. */
const textLength = 300;
const maxLength = 12_000;

const systemPrompt = [
  "You name chats. Answer with the name only: one line, at most 60 characters, with no quotes.",
  "Follow the person's rules. They win over every other line here.",
  "Name the whole chat, not only its start. Lines from Eva are messages that Eva sent herself.",
  "When the current name still fits the chat, keep it: answer with the same name.",
  "Write the name in the language of the person's messages.",
  "Example answer: Implementing #50",
].join("\n");

/** The rules when the person wrote none. Settings show them, so the person knows what applies. */
export const defaultChatNameRules = [
  "Name the main goal or topic of the chat in 2 to 6 words. Use sentence case.",
  "Prefer what the person wants to get done over the first thing they asked.",
  "Keep the current name when the chat is still about the same thing.",
].join("\n");

export function chatNameRulesPath(vaultPath: string): string {
  return chatNameRulesFile(vaultPath).path;
}

function chatNameRulesFile(vaultPath: string): VaultSettingsFile {
  return movedSettingsFile(vaultPath, "chat-names.md");
}

export interface ChatNamerOptions {
  readonly vaultPath: string;
  readonly modelCalls: Pick<ModelCalls, "ask">;
  /** The vault's `chatNames` setting, read at each call, so a change applies at once. */
  readonly settings: () => ChatNameSettings;
  readonly logger?: Logger;
}

export class ChatNamer {
  private readonly options: ChatNamerOptions;

  constructor(options: ChatNamerOptions) {
    this.options = options;
  }

  /** The person's rules, or an empty text for none. */
  rules(): string {
    return readTextTolerant(readablePath(chatNameRulesFile(this.options.vaultPath)))?.trim() ?? "";
  }

  /**
   * An empty text removes the file, so Eva's default rules apply. The idle sweep commits the file, as
   * it does a note.
   */
  saveRules(text: string): void {
    assertVaultWritable(this.options.vaultPath);
    const rules = text.trim();
    const file = chatNameRulesFile(this.options.vaultPath);
    if (rules.length > 0) {
      writeSettingsFile(file, `${rules}\n`);
      return;
    }
    // Before #1288, an empty file turned the names off. Now the switch does that, so no empty file stays.
    for (const path of [file.oldPath, file.path]) rmSync(path, { force: true });
  }

  /**
   * Whether a model names the chats. A vault that chose nothing names them, unless its rules file is
   * empty: before #1288, an empty file was how a person turned the names off.
   */
  enabled(): boolean {
    const chosen = this.options.settings().enabled;
    if (chosen !== null) return chosen;
    const path = readablePath(chatNameRulesFile(this.options.vaultPath));
    return !existsSync(path) || this.rules().length > 0;
  }

  /** True when Eva asks for a name after this many turns of a branch. */
  namesAfter(turnCount: number): boolean {
    return this.enabled() && namesAfterTurn(turnCount, this.options.settings());
  }

  /** A periodic name, or null to keep the name as it is. Never throws. */
  async name(request: BranchNameRequest): Promise<string | null> {
    const result = await this.ask(request);
    return result.ok ? result.text : null;
  }

  /**
   * A name that the person asked for (#996). It reads the same turns as a periodic name, and it runs
   * even when the names are off: the person asked for it. Never throws.
   */
  nameFromChat(request: BranchNameRequest): Promise<ModelCallResult> {
    return this.ask(request);
  }

  private async ask(request: BranchNameRequest): Promise<ModelCallResult> {
    if (request.turns.length === 0) return { ok: false, failure: "failed", reason: "The chat has no messages yet." };
    const settings = this.options.settings();
    const rules = this.rules();
    const result = await this.options.modelCalls.ask({
      engine: request.engine,
      // The engine maps the tier to its model: pi reads the person's model for each tier.
      model: settings.model,
      systemPrompt,
      prompt: "Name this chat.",
      context: {
        rules: rules.length === 0 ? defaultChatNameRules : rules,
        chat: pickedTranscript(request.turns, turnsToRead(request.turns.length, settings)),
        ...(settings.readEarlierNames && request.currentName !== null ? { "current-name": request.currentName } : {}),
        ...(settings.readEarlierNames && request.earlierNames.length > 0
          ? { "earlier-names": request.earlierNames.join("\n") }
          : {}),
      },
    });
    if (!result.ok) {
      this.options.logger?.log("warn", `A chat name failed: ${result.reason}`);
      return result;
    }
    const name = cleanName(result.text);
    return name === null
      ? { ok: false, failure: "failed", reason: "The model gave an empty name." }
      : { ok: true, text: name };
  }
}

/**
 * The picked turns, each with its number, so the model sees where the gaps are. When they do not fit,
 * the newest turns go first, and the first turn stays: it often says what the chat is for.
 */
function pickedTranscript(turns: BranchNameRequest["turns"], picked: readonly number[]): string {
  const part = (index: number): string =>
    `Turn ${String(index + 1)} of ${String(turns.length)}\n\n${turns[index] === undefined ? "" : turnText(turns[index], textLength)}`;
  const first = picked[0] === 0 ? part(0) : null;
  const kept: string[] = [];
  let length = first?.length ?? 0;
  for (const index of [...picked].reverse()) {
    if (index === 0 && first !== null) continue;
    const text = part(index);
    // The newest turn always goes: it says where the chat is now.
    if (kept.length > 0 && length + text.length > maxLength) break;
    kept.push(text);
    length += text.length;
  }
  if (first !== null) kept.push(first);
  return kept.reverse().join("\n\n---\n\n");
}

/**
 * A model can add a reason on later lines, a label, Markdown marks, quotes or a final period.
 * The steps run until nothing changes, because the habits nest, such as a label before bold text.
 */
function cleanName(text: string): string | null {
  // A line that ends with a colon only introduces the name, as in "Title:" or "Here is a name:".
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  let name = lines.find((line) => !line.trim().endsWith(":")) ?? "";
  for (let previous = ""; previous !== name;) {
    previous = name;
    name = name
      .trim()
      // A period after a closing mark ends the sentence, not the name.
      .replace(/(["'`*_“”‘’])\.$/, "$1")
      .replace(/^(chat\s+)?(name|title)\s*:\s*/i, "")
      .replace(/^(#+|[-*])\s+/, "")
      .replace(/^["'`*_“”‘’]+|["'`*_“”‘’]+$/g, "");
    // One word keeps its period, as in a version such as "v2.".
    if (/\s/.test(name)) name = name.replace(/\.$/, "");
  }
  return name.length > 0 ? name : null;
}
