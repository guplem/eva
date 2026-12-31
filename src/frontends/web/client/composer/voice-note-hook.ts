import { useEffect, useRef, useState } from "react";
import { api } from "../api/api.ts";
import type { NoteWait } from "../../../../core/voice/note-wait.ts";
import { newMessageId } from "../sessions/conversation-parts.ts";
import { useShowError } from "../ui/show-error.ts";
import { recordingType } from "../voice/voice-notes.ts";

type VoiceState =
  | { readonly phase: "idle" }
  | { readonly phase: "recording"; readonly elapsedMs: number }
  | { readonly phase: "transcribing"; readonly noteId: string; readonly wait: NoteWait | null };

interface VoiceNote {
  readonly state: VoiceState;
  /** False on a page that cannot reach the microphone, such as one over plain HTTP. */
  readonly isSupported: boolean;
  readonly start: () => Promise<void>;
  /** Stops the recording and hands what Eva heard to the box. */
  readonly finish: () => void;
  readonly cancel: () => void;
}

/** The time between two reads of the progress of a voice note, as for a model download. */
const voiceNotePollMs = 1_000;

/** Records a voice note in the browser, and hands Eva's text to `deliver`. */
export function useVoiceNote(deliver: (heard: string) => void): VoiceNote {
  const [state, setState] = useState<VoiceState>({ phase: "idle" });
  const recorder = useRef<MediaRecorder | null>(null);
  const keep = useRef(false);
  const isGone = useRef(false);
  const showError = useShowError();
  // A browser gives the microphone only to a secure page: HTTPS, or this computer itself.
  const isSupported = window.isSecureContext && typeof MediaRecorder !== "undefined";

  // The microphone light must go off when the person leaves the chat.
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
      keep.current = false;
      recorder.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (state.phase !== "recording") return;
    const startedAt = Date.now();
    const timer = setInterval(() => setState({ phase: "recording", elapsedMs: Date.now() - startedAt }), 1_000);
    return () => clearInterval(timer);
  }, [state.phase]);

  // whisper runs on Eva's computer, so the page reads how far the note is each second (#1303).
  const noteId = state.phase === "transcribing" ? state.noteId : null;
  useEffect(() => {
    if (noteId === null) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // One read at a time, as for a model download: a slow answer never comes after a newer one.
    const readLater = (): void => {
      timer = setTimeout(() => {
        void api
          .voiceNoteWait(noteId)
          .then(
            ({ wait }) => {
              if (!current) return;
              // Eva forgets the note a moment before its text arrives: the bar keeps its last state.
              setState((now) =>
                now.phase === "transcribing" && now.noteId === noteId ? { ...now, wait: wait ?? now.wait } : now,
              );
            },
            // A failed read keeps the last progress: the text still comes.
            () => undefined,
          )
          .finally(() => {
            if (current) readLater();
          });
      }, voiceNotePollMs);
    };
    readLater();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [noteId]);

  const transcribe = async (audio: Blob): Promise<void> => {
    // A page on plain http has no `crypto.randomUUID`, and the id needs no strength.
    const noteId = newMessageId();
    setState({ phase: "transcribing", noteId, wait: null });
    try {
      const { text } = await api.transcribe(audio, noteId);
      if (text === "") throw new Error("Eva heard no speech in the voice note.");
      deliver(text);
    } catch (caught) {
      showError(caught);
    } finally {
      setState({ phase: "idle" });
    }
  };

  /** True while the browser opens the microphone, which can take seconds. */
  const starting = useRef(false);
  const start = async (): Promise<void> => {
    // A second tap while the browser opens the microphone would start a second recording that nothing stops.
    if (starting.current || recorder.current !== null) return;
    starting.current = true;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      showError(new Error("The browser does not let Eva use the microphone. Allow it in the site settings."));
      return;
    } finally {
      starting.current = false;
    }
    // The person can leave the chat while the browser asks for the microphone (#1072).
    if (isGone.current) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    const type = recordingType((candidate) => MediaRecorder.isTypeSupported(candidate));
    const started = new MediaRecorder(stream, type === null ? undefined : { mimeType: type });
    const chunks: Blob[] = [];
    started.addEventListener("dataavailable", (event) => chunks.push(event.data));
    started.addEventListener("stop", () => {
      for (const track of stream.getTracks()) track.stop();
      recorder.current = null;
      if (keep.current) void transcribe(new Blob(chunks, { type: started.mimeType }));
      else setState({ phase: "idle" });
    });
    keep.current = false;
    try {
      started.start();
    } catch {
      // The microphone can go away just before the start. No "stop" event comes then, so clean up here.
      for (const track of stream.getTracks()) track.stop();
      showError(new Error("The microphone stopped before the recording began. Try again."));
      return;
    }
    recorder.current = started;
    setState({ phase: "recording", elapsedMs: 0 });
  };

  const stop = (send: boolean): void => {
    keep.current = send;
    recorder.current?.stop();
  };

  return { state, isSupported, start, finish: () => stop(true), cancel: () => stop(false) };
}
