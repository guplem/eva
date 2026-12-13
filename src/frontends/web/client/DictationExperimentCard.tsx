/**
 * A temporary card (#1375): live speech to text on this device, to measure if a phone can do it (#1370).
 * It sends nothing to Eva's computer. A later change removes it, with the `dictation-*` files of this folder.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from "react";
import { CopyButton } from "./CopyButton.tsx";
import {
  createDictationEngine,
  deviceFacts,
  dictationBlocker,
  dictationLanguages,
  type DictationEngine,
  type LiveText,
} from "./dictation-engine.ts";
import { createDictationLog, logFileName, logSummary, logText, type DictationLog } from "./dictation-log.ts";
import { saveBlob } from "./DownloadButton.tsx";
import { useShowError } from "./error-toast.tsx";
import { Icon } from "./icons.tsx";
import { ButtonSpinner, ProgressBar } from "./Loading.tsx";
import { Card } from "./SettingsParts.tsx";

type Phase = "idle" | "loading" | "ready" | "listening" | "stopping";

/** The log and the loaded model outlive the card, so a look at another page loses neither. */
let shared: { readonly log: DictationLog; readonly engine: DictationEngine } | null = null;
let modelIsLoaded = false;

function sharedParts(): { readonly log: DictationLog; readonly engine: DictationEngine } {
  if (shared === null) {
    const log = createDictationLog(() => performance.now());
    shared = { log, engine: createDictationEngine(log) };
  }
  return shared;
}

const noText: LiveText = { fixed: "", open: "" };

export function DictationExperimentCard(): ReactElement {
  const { log, engine } = sharedParts();
  const [phase, setPhase] = useState<Phase>(modelIsLoaded ? "ready" : "idle");
  const [share, setShare] = useState<number | null>(null);
  const [blocker, setBlocker] = useState<string | null>(null);
  const [language, setLanguage] = useState("");
  const [text, setText] = useState<LiveText>(noText);
  // A full log keeps its count, so the card follows the version of the log.
  useSyncExternalStore(log.listen, log.version);
  const lineCount = log.count();
  const [note, setNote] = useState<string | null>(null);
  /** Read once, so an export needs no wait: a phone gives the share sheet only right after the tap. */
  const facts = useRef<Record<string, unknown>>({});
  const showError = useShowError();
  const isHere = useRef(true);

  useEffect(() => {
    isHere.current = true;
    void dictationBlocker().then((reason) => {
      if (isHere.current) setBlocker(reason);
    });
    void deviceFacts().then((read) => {
      facts.current = read;
    });
    // The microphone light must go off when the person leaves the page.
    return () => {
      isHere.current = false;
      void engine.stop().catch(() => undefined);
    };
  }, [engine]);

  const load = async (): Promise<void> => {
    if (phase !== "idle" || blocker !== null) return;
    setPhase("loading");
    setShare(null);
    try {
      await engine.load((part) => {
        if (isHere.current) setShare(part);
      });
      modelIsLoaded = true;
      if (isHere.current) setPhase("ready");
    } catch (caught) {
      showError(caught);
      if (isHere.current) setPhase("idle");
    }
  };

  const start = async (): Promise<void> => {
    if (phase !== "ready") return;
    setText(noText);
    setPhase("listening");
    try {
      await engine.start(language === "" ? null : language, (heard) => {
        if (isHere.current) setText(heard);
      });
    } catch (caught) {
      showError(caught);
      if (isHere.current) setPhase("ready");
    }
  };

  const stop = async (): Promise<void> => {
    if (phase !== "listening") return;
    setPhase("stopping");
    try {
      await engine.stop();
    } catch (caught) {
      showError(caught);
    }
    if (isHere.current) setPhase("ready");
  };

  const removeModel = async (): Promise<void> => {
    if (phase !== "idle" && phase !== "ready") return;
    try {
      await engine.deleteModel();
      if (!isHere.current) return;
      setNote(
        phase === "ready"
          ? "The model left the storage of this browser. The loaded copy works until you close or reload the page."
          : "The model left the storage of this browser.",
      );
    } catch (caught) {
      showError(caught);
    }
  };

  const fileText = (): string => logText(log, facts.current);
  const download = (): void => {
    saveBlob(logFileName(new Date(), "json"), new Blob([fileText()], { type: "application/json" }));
  };
  // A phone shares only some kinds of file. Plain text is one of them, and a JSON file may not be.
  const sharedFile = (text: string): File => new File([text], logFileName(new Date(), "txt"), { type: "text/plain" });
  // `navigator.share` exists only where the system has a share sheet, such as on a phone.
  const canShare =
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [sharedFile("")] });
  const shareLog = async (): Promise<void> => {
    const file = sharedFile(fileText());
    try {
      await navigator.share({ files: [file], title: "Eva dictation log" });
    } catch (caught) {
      // The person closed the share sheet: that is no error.
      if (!(caught instanceof DOMException && caught.name === "AbortError")) showError(caught);
    }
  };

  const summary = logSummary(log.lines());
  const busy = phase === "loading" || phase === "stopping";
  const blocked = blocker !== null;
  return (
    <Card
      item="dictation-experiment"
      icon="mic"
      title="Dictation experiment"
      description="A temporary test: this browser turns your speech into text while you speak, with no audio sent to Eva. It measures if this device is fast enough. The first load downloads about 320 MB from Hugging Face and jsDelivr."
    >
      {blocked && (
        <div role="status" className="callout warning">
          {blocker}
        </div>
      )}
      <label className="field">
        <span>Language</span>
        <select
          aria-label="Language"
          value={language}
          onChange={(event) => setLanguage(event.target.value)}
          disabled={phase === "listening" || phase === "stopping"}
        >
          <option value="">Find the language</option>
          {dictationLanguages.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
        <span className="field-hint">The model knows these 14 languages. It does not know Catalan.</span>
      </label>
      <div className="button-row">
        {phase === "idle" || phase === "loading" ? (
          <button className="primary" aria-disabled={blocked || busy} aria-busy={busy} onClick={() => void load()}>
            {busy ? <ButtonSpinner share={share} /> : <Icon name="download" />}
            {busy ? "Loading the model…" : "Load the model"}
          </button>
        ) : phase === "ready" ? (
          <button className="primary" onClick={() => void start()}>
            <Icon name="mic" />
            Start
          </button>
        ) : (
          <button className="danger" aria-disabled={busy} aria-busy={busy} onClick={() => void stop()}>
            {busy ? <ButtonSpinner /> : <Icon name="stop" />}
            {busy ? "Stopping…" : "Stop"}
          </button>
        )}
        <button
          className="ghost"
          aria-disabled={phase !== "idle" && phase !== "ready"}
          onClick={() => void removeModel()}
        >
          <Icon name="trash" />
          Delete the model
        </button>
      </div>
      {phase === "loading" && <ProgressBar label="Loading the model…" share={share} />}
      {phase === "stopping" && <ProgressBar label="Reading the last sentence…" />}
      <div className="dictation-text" role="log" aria-label="What the model heard">
        {text.fixed}
        {text.fixed !== "" && text.open !== "" ? " " : ""}
        <span className="open">{text.open}</span>
        {phase === "listening" && text.fixed === "" && text.open === "" ? "Speak now…" : ""}
      </div>
      <div role="status" className="field-hint">
        {String(lineCount)} log lines. {summaryWords(summary)}
        {log.dropped() > 0 ? ` The log is full: it dropped its ${String(log.dropped())} oldest lines.` : ""}
      </div>
      {note !== null && <div role="status">{note}</div>}
      <div className="button-row">
        <button aria-disabled={lineCount === 0} onClick={() => (lineCount === 0 ? undefined : download())}>
          <Icon name="download" />
          Download the log
        </button>
        {canShare && (
          <button aria-disabled={lineCount === 0} onClick={() => (lineCount === 0 ? undefined : void shareLog())}>
            <Icon name="send" />
            Share the log
          </button>
        )}
        <CopyButton text={fileText} name="Copy the log" />
        <button className="ghost" aria-disabled={lineCount === 0} onClick={log.clear}>
          Clear the log
        </button>
      </div>
      <div className="field-hint">
        The log holds the times of each step and the text that the model heard. It holds no audio. Read it before you
        share it. Keep the screen on and this page in view during a test. The engine is Earshot, by Robert Wittams,
        under the Apache 2.0 licence.
      </div>
    </Card>
  );
}

function summaryWords(summary: ReturnType<typeof logSummary>): string {
  if (summary.middleCallMs === null || summary.worstCallMs === null) return "No model call yet.";
  const stop =
    summary.worstStopMs === null
      ? "The page never stopped."
      : `The page stopped for up to ${String(summary.worstStopMs)} ms.`;
  return `${String(summary.modelCalls)} model calls: ${String(summary.middleCallMs)} ms in the middle, ${String(summary.worstCallMs)} ms at worst. ${stop}`;
}
