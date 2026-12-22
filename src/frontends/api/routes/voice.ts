/** Voice notes, read aloud, and their models and voices. */
import { z } from "zod";
import { maxSpokenCharacters } from "../../../core/voice/speaker.ts";
import { json } from "../json-response.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

/** About 20 minutes of the page's Opus recording: more than any voice note needs. */
const maxVoiceNoteBytes = 25 * 1024 * 1024;

/** The id that the page gives a voice note to follow its progress, or null. A strange id follows nothing. */
function voiceNoteId(url: URL): string | null {
  const id = url.searchParams.get("note");
  return id !== null && /^[\w-]{1,64}$/.test(id) ? id : null;
}

/** A part of read aloud: its text, and the voice that the card names or the language of the part. */
const speechSchema = z.object({
  text: z.string(),
  language: z
    .string()
    .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)
    .optional(),
  voice: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,100}$/)
    .optional(),
});

async function route({ request, url, method, eva }: RouteContext): Promise<Response | null> {
  if (method === "POST" && url.pathname === "/api/transcribe") {
    // The audio stays in memory and in the transcriber's own temporary folder (lesson 123).
    const audio = new Uint8Array(await request.arrayBuffer());
    if (audio.byteLength > maxVoiceNoteBytes) return json({ error: "The voice note is too long." }, 413);
    return json({ text: await eva.voice.transcribeNote(audio, voiceNoteId(url)) });
  }
  // The page reads how far its note is each second, while the request above waits for the text (#1303).
  if (method === "GET" && url.pathname === "/api/transcribe/progress") {
    const noteId = voiceNoteId(url);
    return json({ wait: noteId === null ? null : eva.voice.noteWait(noteId) });
  }
  if (method === "POST" && url.pathname === "/api/voice-notes/install") return json(await eva.voice.installNotes());
  if (method === "GET" && url.pathname === "/api/voice-models") return json(eva.voice.models.list());
  // A choice only starts a download, and the page reads its share from the list.
  // A model id has only letters, digits and dashes, so it needs no decode.
  const voiceModel = /^\/api\/voice-models\/([a-z0-9-]+)$/.exec(url.pathname)?.[1];
  if (voiceModel !== undefined && method === "POST") return json(eva.voice.models.choose(voiceModel));
  if (voiceModel !== undefined && method === "DELETE") return json(eva.voice.models.remove(voiceModel));
  if (method === "POST" && url.pathname === "/api/speech") {
    const part = speechSchema.parse(await request.json());
    if (part.text.length > maxSpokenCharacters) return json({ error: "The part is too long to read." }, 413);
    // The audio stays in memory: no lasting file holds it (lesson 123).
    const audio = await eva.voice.speakText(
      part.text,
      {
        ...(part.language === undefined ? {} : { language: part.language }),
        ...(part.voice === undefined ? {} : { voice: part.voice }),
      },
      // A page that stops reading drops its request, and a part that waits in the queue never runs.
      request.signal,
    );
    return new Response(audio, { headers: { "content-type": "audio/wav", "cache-control": "no-store" } });
  }
  if (method === "POST" && url.pathname === "/api/speech/install") return json(await eva.voice.installReadAloud());
  if (method === "GET" && url.pathname === "/api/speech-voices") return json(eva.voice.speechVoices.list());
  // A voice id has only letters, digits, dashes and underscores, so it needs no decode, and is never a path.
  const speechVoice = /^\/api\/speech-voices\/([A-Za-z0-9_-]+)$/.exec(url.pathname)?.[1];
  if (speechVoice !== undefined && method === "POST") return json(eva.voice.speechVoices.choose(speechVoice));
  if (speechVoice !== undefined && method === "DELETE") return json(eva.voice.speechVoices.remove(speechVoice));
  return null;
}

/** An install waits for its download. */
function waitsLong(path: string): boolean {
  return (
    path === "/api/voice-notes/install" ||
    // A part of read aloud waits for the parts before it in the queue, and the Piper install for its download.
    path === "/api/speech" ||
    path === "/api/speech/install"
  );
}

export const voiceRoutes: RouteModule = { route, waitsLong };
