/**
 * The whisper model of this machine (#1236). A small model is fast and makes errors, and a large
 * one reads well but is slow without a GPU, so the person picks the trade-off for each machine.
 */
import { Fragment, useEffect, useState, type ReactElement } from "react";
import { api, type VoiceModelId, type VoiceModelsState } from "./api.ts";
import { ButtonSpinner, FactsSkeleton, ProgressBar } from "./Loading.tsx";
import { Card, errorText } from "./SettingsParts.tsx";
import {
  voiceModelDone,
  voiceModelInUse,
  voiceModelMissingText,
  voiceModelText,
  voiceModelWait,
} from "./version-words.ts";

/** A download moves fast, so the bar reads its share each second. */
const downloadPollMs = 1_000;

interface Note {
  readonly ok: boolean;
  readonly text: string;
}

interface Request {
  readonly id: VoiceModelId;
  readonly action: "choose" | "delete";
}

export function VoiceModelCard(): ReactElement {
  const [state, setState] = useState<VoiceModelsState | "loading" | "failed">("loading");
  /** The request that runs now, so a second tap sends nothing and the pressed button waits. */
  const [asking, setAsking] = useState<Request | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  /** Counts the failed reads, so a failed read asks again. */
  const [readFailures, setReadFailures] = useState(0);
  /** True when the read after a press failed: a download may run that the list does not show yet. */
  const [stale, setStale] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    api.voiceModels().then(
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
  }, []);

  const download = typeof state === "string" ? null : state.download;
  // The list carries the share. The page reads it again until the download ends.
  useEffect(() => {
    if (download === null && !stale) return undefined;
    let isCurrent = true;
    const timer = setTimeout(() => {
      api.voiceModels().then(
        (answer) => {
          if (!isCurrent) return;
          setState(answer);
          setStale(false);
          if (download !== null && answer.download === null) setNote(voiceModelDone(answer, download.id));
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

  const ask = async (request: Request): Promise<void> => {
    setAsking(request);
    setNote(null);
    try {
      const answer = await (request.action === "choose"
        ? api.chooseVoiceModel(request.id)
        : api.deleteVoiceModel(request.id));
      // A started download speaks through its bar, and its end, or a quick failure, through the problem.
      if (answer.started !== true) setNote({ ok: answer.ok, text: answer.message });
    } catch (error) {
      setNote({ ok: false, text: errorText(error) });
    }
    // A separate read: a lost list must not hide a download that runs.
    try {
      setState(await api.voiceModels());
    } catch {
      setStale(true);
    } finally {
      setAsking(null);
    }
  };

  const wait = typeof state === "string" ? null : voiceModelWait(state);
  const busy = asking !== null || download !== null;
  // A failure shows until the next try, also after the page was closed during the download.
  const problem = typeof state === "string" || download !== null || note !== null ? null : state.problem;
  const missing = typeof state === "string" ? null : voiceModelMissingText(state);
  const press = (request: Request): void => {
    // The button only looks off: a press during a download plays the problem sound and does nothing.
    if (!busy) void ask(request);
  };
  return (
    <Card
      item="voice-model"
      title="Voice model"
      description="The whisper model that turns voice notes into text on this machine. A larger model reads better, and slower."
    >
      {state === "loading" ? (
        <FactsSkeleton label="Reading the voice models…" rows={4} />
      ) : state === "failed" ? (
        <div role="status">Eva could not read the voice models. Open this page again to retry.</div>
      ) : (
        <dl className="facts">
          <dt>In use</dt>
          <dd>{voiceModelInUse(state)}</dd>
          {state.models.map((model) => {
            const choosing = download?.id === model.id || (asking?.id === model.id && asking.action === "choose");
            const deleting = asking?.id === model.id && asking.action === "delete";
            return (
              <Fragment key={model.id}>
                <dt>{model.id}</dt>
                <dd className="fact-with-action">
                  {voiceModelText(model)}
                  {/* A model in use whose file went away gets its button back, so the card can download it again. */}
                  {model.inUse && model.onDisk ? (
                    <span className="status-pill ok">In use</span>
                  ) : (
                    <button
                      className="ghost small"
                      aria-disabled={busy}
                      aria-busy={choosing}
                      onClick={() => press({ id: model.id, action: "choose" })}
                    >
                      {choosing && <ButtonSpinner share={download?.id === model.id ? (wait?.share ?? null) : null} />}
                      {download?.id === model.id ? "Downloading…" : model.onDisk ? "Use" : "Download and use"}
                    </button>
                  )}
                  {model.onDisk && !model.inUse && (
                    <button
                      className="ghost small"
                      aria-disabled={busy}
                      aria-busy={deleting}
                      onClick={() => press({ id: model.id, action: "delete" })}
                    >
                      {deleting && <ButtonSpinner />}
                      {deleting ? "Deleting…" : "Delete"}
                    </button>
                  )}
                </dd>
              </Fragment>
            );
          })}
        </dl>
      )}
      {wait !== null ? (
        <ProgressBar label={wait.label} share={wait.share} />
      ) : (
        asking !== null && (
          <ProgressBar
            label={
              asking.action === "choose" ? `Eva picks the ${asking.id} model.` : `Eva deletes the ${asking.id} model.`
            }
          />
        )
      )}
      {missing !== null && <div className="callout warning">{missing}</div>}
      {problem !== null && (
        <div role="status" className="callout warning">
          {problem}
        </div>
      )}
      {note !== null && (
        <div role="status" className={note.ok ? "callout" : "callout warning"}>
          {note.text}
        </div>
      )}
    </Card>
  );
}
