/**
 * The prompt of each Assistant chat, in `state/chat-prompts/<session id>.json` (#1464). A chat sends the
 * prompt of its first turn for its whole life: some models refuse a history whose prompt changed.
 * The session list is one file that Eva writes whole at each change, so the long texts live here.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { readJsonTolerant, writeFileAtomic } from "../../shared/files.ts";
import type { Logger } from "../../shared/logger.ts";
import { clocks, unitSystems, weekStarts } from "../../shared/time-format.ts";

const promptSchema = z.object({
  /** The whole text that the engine gets, so an update that joins the parts in another way changes no byte of it. */
  text: z.string(),
  // The parts of the text, for the details of the chat and the local time of each message.
  basePrompt: z.string(),
  rules: z.string(),
  /** The pinned files (#769). The text is null when nothing is pinned. */
  pinned: z.object({ text: z.string().nullable(), notShown: z.number(), complete: z.boolean() }),
  /** The format settings of the chat's first turn, and their block. Null when the preparer has none. */
  format: z
    .object({
      settings: z.object({
        language: z.string().nullable(),
        timeZone: z.string().nullable(),
        units: z.enum(unitSystems).nullable(),
        clock: z.enum(clocks).nullable(),
        weekStart: z.enum(weekStarts).nullable(),
      }),
      text: z.string(),
    })
    .nullable(),
  /** Where the About me note and the Life kinds live (#1182). */
  places: z.string(),
  /** The block of the actions on Ask and Deny. Null when the preparer has no levels, or every action is on Allow. */
  outward: z.string().nullable(),
  /** Null when no widget is on. */
  widgets: z.string().nullable(),
  /** The vault structure line, which only the first new chat after the alert gets (#773). */
  structureLine: z.string().nullable(),
  /** The places that the vault lacks, for each new chat while one is missing (#1183). */
  placesLine: z.string().nullable(),
});
export const chatPromptFileSchema = z.object({ version: z.literal(1), prompt: promptSchema });

export type ChatPrompt = Readonly<z.infer<typeof promptSchema>>;

/** A session id names a file, so only a plain id may reach the path. */
const safeId = /^[\w-]+$/;

export class ChatPromptStore {
  private readonly folder: string;
  private readonly logger: Logger | undefined;
  /** So a failed write, or a file that breaks while Eva runs, does not change the prompt of a chat. */
  private readonly known: Map<string, ChatPrompt>;
  /** The chats whose write failed. The next read of the prompt, such as at the next turn, tries it again. */
  private readonly unwritten: Set<string>;

  constructor(folder: string, logger?: Logger) {
    this.folder = folder;
    this.logger = logger;
    this.known = new Map();
    this.unwritten = new Set();
  }

  /** The prompt of a chat, or null when Eva has none that she can read. */
  get(sessionId: string): ChatPrompt | null {
    const known = this.known.get(sessionId);
    if (known !== undefined) {
      if (this.unwritten.has(sessionId)) this.save(sessionId, known);
      return known;
    }
    if (!safeId.test(sessionId)) return null;
    const read = readJsonTolerant(this.pathOf(sessionId));
    const parsed = read.ok ? chatPromptFileSchema.safeParse(read.value) : null;
    if (parsed?.success !== true) return null;
    this.known.set(sessionId, parsed.data.prompt);
    return parsed.data.prompt;
  }

  /** It never throws: the chat goes on with the prompt in memory. */
  save(sessionId: string, prompt: ChatPrompt): void {
    this.known.set(sessionId, prompt);
    if (!safeId.test(sessionId)) return;
    try {
      writeFileAtomic(this.pathOf(sessionId), JSON.stringify({ version: 1, prompt }) + "\n");
      this.unwritten.delete(sessionId);
    } catch (error) {
      this.unwritten.add(sessionId);
      this.logger?.log("warn", "Eva could not store the prompt of a chat.", { reason: String(error) });
    }
  }

  /** Gives a fork the prompt of its chat, as it continues the same history. Without one, the fork builds its own. */
  copy(fromId: string, toId: string): void {
    const prompt = this.get(fromId);
    if (prompt !== null) this.save(toId, prompt);
  }

  delete(sessionId: string): void {
    this.known.delete(sessionId);
    this.unwritten.delete(sessionId);
    if (!safeId.test(sessionId)) return;
    try {
      rmSync(this.pathOf(sessionId), { force: true });
    } catch (error) {
      // On Windows a locked file, such as one that an antivirus reads, refuses the delete. The chat still goes.
      this.logger?.log("warn", "Eva could not delete the prompt of a chat.", { reason: String(error) });
    }
  }

  private pathOf(sessionId: string): string {
    return join(this.folder, `${sessionId}.json`);
  }
}
