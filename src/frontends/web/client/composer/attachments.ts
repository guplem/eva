/** The files that the person attaches to a message in the web chat. */
import { mentionsIn, mentionToken } from "../../../../shared/mentions.ts";
import { notedPath } from "../../../../shared/received-files.ts";

/** The message that the agent gets: the person's text, then one note for each attached file. */
export function messageWithFiles(text: string, notes: readonly string[]): string {
  return [text.trim(), notes.join("\n")].filter((part) => part !== "").join("\n\n");
}

/** A file that is uploaded already: the box sends its note again, with no new upload. */
export interface UploadedFile {
  readonly name: string;
  readonly note: string;
}

/**
 * The text and the files of a sent message, so the box takes it back for an edit (#1341). The notes
 * are the last paragraph, as `messageWithFiles` puts them. The box makes the note of each mention
 * again, so only a paragraph of notes alone goes: a paragraph that the person typed stays.
 */
export function editableMessage(message: string): { text: string; files: UploadedFile[] } {
  const cut = message.lastIndexOf("\n\n");
  const text = cut === -1 ? "" : message.slice(0, cut);
  const lines = message.slice(cut === -1 ? 0 : cut + 2).split("\n");
  const tokens = mentionsIn(text).map(({ kind, name }) => `[${mentionToken(kind, name)} is the `);
  const isMentionNote = (line: string): boolean => tokens.some((start) => line.startsWith(start) && line.endsWith("]"));
  if (!lines.every((line) => notedPath(line) !== null || isMentionNote(line))) return { text: message, files: [] };
  const files = lines.flatMap((line) => {
    const path = notedPath(line);
    return path === null ? [] : [{ name: path.split(/[/\\]/).at(-1) ?? path, note: line }];
  });
  return { text, files };
}

/** The parts of a paste that tell which files it holds. A `DataTransfer` fits. */
export interface PastedData {
  readonly types: readonly string[];
  readonly files: ArrayLike<File>;
}

/**
 * The files to attach from a paste, such as a screenshot. A paste with text gives none:
 * an office program also puts a picture of the copied text on the clipboard.
 */
export function pastedFiles(pasted: PastedData): File[] {
  return pasted.types.includes("text/plain") ? [] : Array.from(pasted.files);
}
