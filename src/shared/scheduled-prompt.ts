/**
 * The notes that Eva adds to a schedule's prompt for the agent. The web chat finds a scheduled
 * prompt by its note and shows it folded, without the notes (#1274).
 */

/**
 * Each scheduled prompt ends with this note, so the agent learns the markers. A normal chat gets
 * no note and pays no tokens for it (#687). A run waits long for a yes, and a refusal reaches the
 * engine as for a "no", so the note says what a refused run still tells the person (#1405).
 */
export const scheduledRunNote =
  "[A scheduled run. When nothing is worth telling the person, end your answer with a line [[quiet]]: nobody gets a message. When the job of this schedule is over for good, add a line [[done]]: Eva turns the schedule off. When an action that needs the person's yes is refused, never end quiet: say what you did not do, and show the draft, such as the email, so the person can have it done with one reply.]";

/** The notes of older Evas. Stored runs still end with them, and must still fold. */
const olderRunNotes = [
  "[A scheduled run. When nothing is worth telling the person, end your answer with a line [[quiet]]: nobody gets a message. When the job of this schedule is over for good, add a line [[done]]: Eva turns the schedule off.]",
];

const lateStart = "[This scheduled run comes late: ";

/** The note before the prompt of a one-off that fires long after its slot (#822). */
export function lateRunNote(due: string): string {
  return `${lateStart}it was due at ${due}. Say so in one short sentence at the start of your answer.]`;
}

/** The schedule's own prompt in the text of a scheduled run, or null when a person wrote the text. */
export function scheduledPrompt(text: string): string | null {
  const note = [scheduledRunNote, ...olderRunNotes].find((known) => text.endsWith(`\n\n${known}`));
  if (note === undefined) return null;
  const prompt = text.slice(0, -(note.length + 2));
  if (!prompt.startsWith(lateStart)) return prompt;
  const split = prompt.indexOf("]\n\n");
  return split === -1 ? prompt : prompt.slice(split + 3);
}
