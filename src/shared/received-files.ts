/**
 * The note that tells the agent where a file that the person sent is. The core writes it in the
 * message, and the web app reads it back to show the file as a file (#1302). Stored messages hold
 * this text, so a new wording needs a parser that still reads the old one.
 */

const notePrefix = "[The person sent a file, saved as ";
const projectFolderEnd = ". It is temporary and read-only: to keep it, copy it into the project folder.";

/**
 * The line that tells the agent where a received file is. Every front end sends the same line. A
 * chat in a project folder gets the full path, since the file is outside its folder, and one more
 * sentence: Eva adds no prompt to that chat, so the note says what the file is for (#768).
 */
export function receivedFileNote(savedPath: string, inProjectFolder = false): string {
  return `${notePrefix}${savedPath}${inProjectFolder ? projectFolderEnd : ""}]`;
}

/** The path of a whole line that is a note, or null. */
export function notedPath(ending: string): string | null {
  // A message from Windows can end each line with a carriage return.
  const line = ending.endsWith("\r") ? ending.slice(0, -1) : ending;
  if (!line.startsWith(notePrefix) || !line.endsWith("]")) return null;
  const inside = line.slice(notePrefix.length, -1);
  const path = inside.endsWith(projectFolderEnd) ? inside.slice(0, -projectFolderEnd.length) : inside;
  return path === "" ? null : path;
}

/**
 * The text of a message without its note lines, and the path of each noted file. Only a whole line
 * is a note, so a person who quotes a note in a sentence keeps it.
 */
export function splitReceivedFiles(message: string): { text: string; files: string[] } {
  const files: string[] = [];
  const kept = message.split("\n").filter((line) => {
    const path = notedPath(line);
    if (path !== null) files.push(path);
    return path === null;
  });
  return { text: files.length === 0 ? message : kept.join("\n").trimEnd(), files };
}

/**
 * The vault path of a noted file, or null. A file lands in a scratch folder of the vault, and a
 * chat in a project folder gets its full path. A chat in a clone gets a path from the clone, which
 * is no vault path (#706).
 */
export function receivedVaultPath(path: string): string | null {
  const slashed = path.replaceAll("\\", "/");
  const full = slashed.startsWith("/") || /^[A-Za-z]:\//.test(slashed);
  // The core finds a scratch folder with any case of its name, as Windows and macOS do.
  if (!full) return /^(\.eva\/scratch|Scratch)\//i.test(slashed) ? slashed : null;
  const start = slashed.toLowerCase().lastIndexOf("/.eva/scratch/");
  return start === -1 ? null : slashed.slice(start + 1);
}

/** The words of a message for one line, such as a title: the name of each sent file when it has no words. */
export function shownWords(message: string): string {
  const { text, files } = splitReceivedFiles(message);
  if (text.trim() !== "" || files.length === 0) return text;
  return files.map((path) => path.split(/[/\\]/).at(-1) ?? path).join(", ");
}
