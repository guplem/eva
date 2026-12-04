/**
 * The whisper model of this machine (#1236). A small model is fast and makes errors, and a large
 * one reads well but is slow without a GPU, so the person picks the trade-off for each machine.
 */
import { Fragment, useEffect, useState, type ReactElement } from "react";
import { api, type VoiceModelId, type VoiceModelsState } from "./api.ts";
import { ButtonSpinner, FactsSkeleton, ProgressBar } from "./Loading.tsx";
import { Card, errorText } from "./SettingsParts.tsx";
import { voiceModelInUse, voiceModelText, voiceModelWait } from "./version-words.ts";

/** A download moves fast, so the bar reads its share each second. */
const downloadPollMs = 1_000;

interface Note {
  readonly ok: boolean;
  readonly text: string;
}

export function VoiceModelCard(): ReactElement {
  const [state, setState] = useState<VoiceModelsState | "loading" | "failed">("loading");
  /** The model whose request runs now, so a second tap sends nothing. */
  const [asking, setAsking] = useState<VoiceModelId | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  /** Counts the failed reads during a download, so a failed read asks again. */
  const [readFailures, setReadFailures] = useState(0);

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
    if (download === null) return undefined;
    let isCurrent = true;
    const timer = setTimeout(() => {
      api.voiceModels().then(
        (answer) => {
          if (!isCurrent) return;
          setState(answer);
          if (answer.download !== null) return;
          setNote(
            answer.problem === null
              ? { ok: true, text: `Voice notes now use the ${download.id} model.` }
              : { ok: false, text: answer.problem },
          );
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
  }, [download, readFailures]);

  const ask = async (id: VoiceModelId, action: "choose" | "delete"): Promise<void> => {
    setAsking(id);
    setNote(null);
    try {
      const answer = await (action === "choose" ? api.chooseVoiceModel(id) : api.deleteVoiceModel(id));
      const list = await api.voiceModels();
      setState(list);
      // A started download speaks through its bar, and its end through the note.
      if (action === "choose" && answer.ok && list.download?.id === id) return;
      setNote({ ok: answer.ok, text: answer.message });
    } catch (error) {
      setNote({ ok: false, text: errorText(error) });
    } finally {
      setAsking(null);
    }
  };

  const wait = typeof state === "string" ? null : voiceModelWait(state);
  const busy = asking !== null || download !== null;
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
            const downloading = download?.id === model.id;
            return (
              <Fragment key={model.id}>
                <dt>{model.id}</dt>
                <dd className="fact-with-action">
                  {voiceModelText(model)}
                  {model.inUse ? (
                    <span className="status-pill ok">In use</span>
                  ) : (
                    <button
                      className="ghost small"
                      disabled={busy}
                      aria-busy={downloading || asking === model.id}
                      onClick={() => void ask(model.id, "choose")}
                    >
                      {(downloading || asking === model.id) && (
                        <ButtonSpinner share={downloading ? (wait?.share ?? null) : null} />
                      )}
                      {downloading ? "Downloading…" : model.onDisk ? "Use" : "Download and use"}
                    </button>
                  )}
                  {model.onDisk && !model.inUse && (
                    <button className="ghost small" disabled={busy} onClick={() => void ask(model.id, "delete")}>
                      Delete
                    </button>
                  )}
                </dd>
              </Fragment>
            );
          })}
        </dl>
      )}
      {wait !== null && <ProgressBar label={wait.label} share={wait.share} />}
      {note !== null && (
        <div role="status" className={note.ok ? "callout" : "callout warning"}>
          {note.text}
        </div>
      )}
    </Card>
  );
}
