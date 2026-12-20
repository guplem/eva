/**
 * The name of a folder for a person: a project or a case without its date, and the person's own folder in words.
 * The web page names a place that holds no Thing yet with it.
 */
export function placeLabel(folder: string, ownFolder: string): string {
  if (folder === ownFolder) return "No project or case";
  const last = folder.split("/").at(-1) ?? folder;
  // A project folder starts with its date and time. A case folder starts with its date only.
  const date = folder.startsWith("Projects/") ? /^\d{4}-\d{2}-\d{2}-\d{4}-/u : /^\d{4}-\d{2}-\d{2}-/u;
  return last.replace(date, "") || last;
}
