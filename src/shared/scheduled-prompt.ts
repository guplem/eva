/**
 * The notes that Eva adds to the prompt of a run of her own work for the agent. The web chat finds such a prompt by
 * its note and shows it folded, without the notes (#1274).
 */
import { extractFileMarkers } from "./file-markers.ts";

/**
 * Each prompt of Eva's work ends with this note, so the agent learns the markers. A normal chat gets no note and pays
 * no tokens for it (#687). A run waits long for a yes, and a refusal reaches the engine as for a "no", so the note
 * says what a refused run still tells the person (#1405).
 */
export const scheduledRunNote =
  "[A run of Eva's own work. When nothing is worth telling the person, end your answer with a line [[quiet]]: nobody gets a message. When the job of this work is over for good, add a line [[done]]: Eva ends this work. When an action that needs the person's yes is refused, never end quiet: say what you did not do, and show the draft, such as the email, so the person can have it done with one reply.]";

/** The notes of older Evas. Stored runs still end with them, and must still fold. */
const olderRunNotes = [
  "[A scheduled run. When nothing is worth telling the person, end your answer with a line [[quiet]]: nobody gets a message. When the job of this schedule is over for good, add a line [[done]]: Eva turns the schedule off.]",
  "[A scheduled run. When nothing is worth telling the person, end your answer with a line [[quiet]]: nobody gets a message. When the job of this schedule is over for good, add a line [[done]]: Eva turns the schedule off. When an action that needs the person's yes is refused, never end quiet: say what you did not do, and show the draft, such as the email, so the person can have it done with one reply.]",
];

/** The start of the note before a late one-off of the old schedules (#822). Stored runs still start with it. */
const lateStart = "[This scheduled run comes late: ";

/** The own prompt of a run of Eva's work, or null when a person wrote the text. */
export function scheduledPrompt(text: string): string | null {
  const note = [scheduledRunNote, ...olderRunNotes].find((known) => text.endsWith(`\n\n${known}`));
  if (note === undefined) return null;
  const prompt = text.slice(0, -(note.length + 2));
  if (!prompt.startsWith(lateStart)) return prompt;
  const split = prompt.indexOf("]\n\n");
  return split === -1 ? prompt : prompt.slice(split + 3);
}

/**
 * What the answer of a scheduled run asks for (#687). A [[quiet]] line silences the run, also after text that it
 * wrote while it worked, such as "I check Gmail now". So does a [[done]] with no words. A file still goes out. An
 * answer with no words and no marker, such as a stopped run, is no word from the agent, so it stays. A page of the
 * answer (#1129) counts as a file. `done`: the job is over for good.
 */
export function runAnswerMarkers(answer: string): { readonly silent: boolean; readonly done: boolean } {
  const markers = extractFileMarkers(answer);
  const files = markers.attach.length + markers.offer.length + markers.show.length;
  return { silent: files === 0 && (markers.quiet || (markers.done && markers.text === "")), done: markers.done };
}
