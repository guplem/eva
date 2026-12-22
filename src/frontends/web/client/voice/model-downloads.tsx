/**
 * The list of the models of this machine that Eva downloads in the background: the whisper models of voice notes
 * (#1236) and the Piper voices of read aloud (#1253). The list carries the share of a download, so the card reads it
 * again each second until the download ends. A press sends one request at a time.
 */
import { useEffect, useState, type ReactElement } from "react";
import { Icon } from "../ui/icons.tsx";
import { ButtonSpinner } from "../ui/Loading.tsx";
import { errorText } from "../settings/SettingsParts.tsx";

/** A download moves fast, so the bar reads its share each second. */
const downloadPollMs = 1_000;

export interface Note {
  readonly ok: boolean;
  readonly text: string;
}

export interface ModelRequest<Id extends string> {
  readonly id: Id;
  readonly action: "choose" | "delete";
}

/** What each list of models gives: the download that runs, and why the last one failed. */
interface ModelList {
  readonly download: { readonly id: string } | null;
  readonly problem: string | null;
}

interface ModelAnswer {
  readonly ok: boolean;
  readonly message: string;
  readonly started?: true;
}

export interface ModelDownloads<State, Id extends string> {
  readonly state: State | "loading" | "failed";
  /** The request that runs now, so a second tap sends nothing and the pressed button waits. */
  readonly asking: ModelRequest<Id> | null;
  readonly note: Note | null;
  /** True while a request or a download runs: the buttons only look off. */
  readonly busy: boolean;
  /** Why the last download failed, until the next try. */
  readonly problem: string | null;
  readonly press: (request: ModelRequest<Id>) => void;
  /** Reads the list again, such as after the install of the program that uses the models. */
  readonly reload: () => void;
}

export function useModelDownloads<State extends ModelList, Id extends string>(options: {
  readonly read: () => Promise<State>;
  readonly choose: (id: Id) => Promise<ModelAnswer>;
  readonly remove: (id: Id) => Promise<ModelAnswer>;
  /** The note at the end of a download. */
  readonly done: (state: State, id: string) => Note;
}): ModelDownloads<State, Id> {
  const { read, choose, remove, done } = options;
  const [state, setState] = useState<State | "loading" | "failed">("loading");
  const [asking, setAsking] = useState<ModelRequest<Id> | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  /** Counts the failed reads, so a failed read asks again. */
  const [readFailures, setReadFailures] = useState(0);
  /** True when the read after a press failed: a download may run that the list does not show yet. */
  const [stale, setStale] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    read().then(
      (answer) => {
        if (isCurrent) setState(answer);
      },
      () => {
        if (isCurrent) setState("failed");
      },
    );
    return () => {
      isCurrent = false;
    };
    // The card reads the list once. The download effect below reads it again.
  }, []);

  const download = typeof state === "string" ? null : state.download;
  useEffect(() => {
    if (download === null && !stale) return undefined;
    let isCurrent = true;
    const timer = setTimeout(() => {
      read().then(
        (answer) => {
          if (!isCurrent) return;
          setState(answer);
          setStale(false);
          if (download !== null && answer.download === null) setNote(done(answer, download.id));
        },
        // A lost answer asks again at the next tick.
        () => {
          if (isCurrent) setReadFailures((count) => count + 1);
        },
      );
    }, downloadPollMs);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [download, stale, readFailures]);

  const ask = async (request: ModelRequest<Id>): Promise<void> => {
    setAsking(request);
    setNote(null);
    try {
      const answer = await (request.action === "choose" ? choose(request.id) : remove(request.id));
      // A started download speaks through its bar, and its end, or a quick failure, through the problem.
      if (answer.started !== true) setNote({ ok: answer.ok, text: answer.message });
    } catch (error) {
      setNote({ ok: false, text: errorText(error) });
    }
    // A separate read: a lost list must not hide a download that runs.
    try {
      setState(await read());
    } catch {
      setStale(true);
    } finally {
      setAsking(null);
    }
  };

  const busy = asking !== null || download !== null;
  return {
    state,
    asking,
    note,
    busy,
    // A failure shows until the next try, also after the page was closed during the download.
    problem: typeof state === "string" || download !== null || note !== null ? null : state.problem,
    // The button only looks off: a press during a download plays the problem sound and does nothing.
    reload: () => {
      read().then(setState, () => setStale(true));
    },
    press: (request) => {
      if (!busy) void ask(request);
    },
  };
}

/** The buttons of one model: In use, or Use, or Download and use, and Delete for a model on the disk. Each button has an icon and a fill, so it reads as a button (#1269). */
export function ModelButtons<Id extends string>({
  id,
  onDisk,
  inUse,
  downloads,
  share,
}: {
  readonly id: Id;
  readonly onDisk: boolean;
  readonly inUse: boolean;
  readonly downloads: ModelDownloads<ModelList, Id>;
  /** The share of the download of this model, or null. */
  readonly share: number | null;
}): ReactElement {
  const { asking, busy, press, state } = downloads;
  const download = typeof state === "string" ? null : state.download;
  const choosing = download?.id === id || (asking?.id === id && asking.action === "choose");
  const deleting = asking?.id === id && asking.action === "delete";
  return (
    <>
      {/* A model in use whose file went away gets its button back, so the card can download it again. */}
      {inUse && onDisk ? (
        <span className="pill dot live ready">In use</span>
      ) : (
        <button
          className="soft small"
          aria-disabled={busy}
          aria-busy={choosing}
          onClick={() => press({ id, action: "choose" })}
        >
          {choosing ? (
            <ButtonSpinner share={download?.id === id ? share : null} />
          ) : (
            <Icon name={onDisk ? "check" : "download"} />
          )}
          {download?.id === id ? "Downloading…" : onDisk ? "Use" : "Download and use"}
        </button>
      )}
      {onDisk && !inUse && (
        <button
          className="outline small"
          aria-disabled={busy}
          aria-busy={deleting}
          onClick={() => press({ id, action: "delete" })}
        >
          {deleting ? <ButtonSpinner /> : <Icon name="trash" />}
          {deleting ? "Deleting…" : "Delete"}
        </button>
      )}
    </>
  );
}
