/** What a branch knows of its running turn: that it runs, since when, and its end. */
import { useEffect, useRef, useState } from "react";
import { runningUntil, turnEndNotice } from "./conversation-parts.ts";

/** The words that a screen reader says once when a turn ends, or "". */
export function useTurnEndNotice(turnRunning: boolean): string {
  const [notice, setNotice] = useState("");
  const wasRunning = useRef(turnRunning);
  useEffect(() => {
    const was = wasRunning.current;
    wasRunning.current = turnRunning;
    setNotice((current) => turnEndNotice(was, turnRunning, current));
  }, [turnRunning]);
  return notice;
}

/** True from the start of a turn until its stored turn arrives. */
export function useTurnRuns(liveRunning: boolean, turnCount: number): boolean {
  const [state, setState] = useState(() => ({
    until: runningUntil(null, false, liveRunning, turnCount),
    wasLive: liveRunning,
  }));
  const until = runningUntil(state.until, state.wasLive, liveRunning, turnCount);
  // Set during the render, so a send in this frame already sees the new state.
  if (until !== state.until || liveRunning !== state.wasLive) setState({ until, wasLive: liveRunning });
  return until !== null;
}

/** When the page first saw the running turn, with a render each second while it runs. */
export function useStartTime(running: boolean): number {
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [, setTick] = useState(0);
  // Set during the render, so the first frame of a turn never shows the time of an older one.
  if (running && startedAt === null) setStartedAt(Date.now());
  if (!running && startedAt !== null) setStartedAt(null);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), 1_000);
    return () => clearInterval(timer);
  }, [running]);
  return startedAt ?? Date.now();
}
