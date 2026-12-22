/**
 * The whisper model of this machine (#1236). A small model is fast and makes errors, and a large
 * one reads well but is slow without a GPU, so the person picks the trade-off for each machine.
 */
import { Fragment, type ReactElement } from "react";
import { api, type VoiceModelId, type VoiceModelsState } from "../api/api.ts";
import { FactsSkeleton, ProgressBar } from "../ui/Loading.tsx";
import { ModelButtons, useModelDownloads } from "./model-downloads.tsx";
import { Card } from "../settings/SettingsParts.tsx";
import {
  voiceModelDone,
  voiceModelInUse,
  voiceModelMissingText,
  voiceModelText,
  voiceModelWait,
} from "../updates/version-words.ts";

export function VoiceModelCard(): ReactElement {
  const downloads = useModelDownloads<VoiceModelsState, VoiceModelId>({
    read: api.voiceModels,
    choose: api.chooseVoiceModel,
    remove: api.deleteVoiceModel,
    done: voiceModelDone,
  });
  const { state, asking, note, problem } = downloads;
  const wait = typeof state === "string" ? null : voiceModelWait(state);
  const missing = typeof state === "string" ? null : voiceModelMissingText(state);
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
          {state.models.map((model) => (
            <Fragment key={model.id}>
              <dt>{model.id}</dt>
              <dd className="fact-with-action">
                {voiceModelText(model)}
                <ModelButtons
                  id={model.id}
                  onDisk={model.onDisk}
                  inUse={model.inUse}
                  downloads={downloads}
                  share={wait?.share ?? null}
                />
              </dd>
            </Fragment>
          ))}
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
