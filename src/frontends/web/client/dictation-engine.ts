/**
 * The engine of the dictation experiment (#1375): Earshot's speech model and its live loop, in this browser.
 * This file only joins the browser, the checked outside modules and the log, so the card tests with a fake
 * engine. It runs on the thread of the page: the log records each stop of the page, so the result shows the cost.
 */
import {
  checkedBytes,
  earshotBase,
  engineData,
  engineModules,
  isPinnedAddress,
  loadEngineFiles,
  modelBase,
  runtimeScript,
  runtimeWasm,
} from "./dictation-engine-files.ts";
import type { DictationLog } from "./dictation-log.ts";

/** The languages of Cohere Transcribe 2. Catalan is not one of them. */
export const dictationLanguages: readonly string[] = [
  "ar",
  "de",
  "el",
  "en",
  "es",
  "fr",
  "it",
  "ja",
  "ko",
  "nl",
  "pl",
  "pt",
  "vi",
  "zh",
];

export interface LiveText {
  /** The sentences that the model fixed. */
  readonly fixed: string;
  /** The words of the open sentence, which the next read can change. */
  readonly open: string;
}

export interface DictationEngine {
  /** Downloads the engine and the model, or reads them from the browser's storage. `share` goes from 0 to 1. */
  readonly load: (onProgress: (share: number | null) => void) => Promise<void>;
  /** Opens the microphone. Call it from a tap, or a phone keeps the sound off. */
  readonly start: (language: string | null, onText: (text: LiveText) => void) => Promise<void>;
  /** Turns the microphone off, and waits for the last sentence, for a bounded time. */
  readonly stop: () => Promise<void>;
  /** Removes the model from the browser's storage. A loaded copy stays in the memory until the page closes. */
  readonly deleteModel: () => Promise<void>;
}

/** Why this browser cannot run the experiment, or null when it can. */
export async function dictationBlocker(): Promise<string | null> {
  if (!window.isSecureContext) {
    return "This page is on plain HTTP. The microphone and the graphics chip need HTTPS, such as the Tailscale address.";
  }
  const gpu = gpuOf(navigator);
  if (gpu === null) return "This browser has no WebGPU, so it cannot run the model on the graphics chip.";
  const adapter = await gpu.requestAdapter().catch(() => null);
  return adapter === null ? "This browser has WebGPU, but it gives this device no graphics chip to use." : null;
}

// The parts of the outside modules that this file calls. Earshot ships no types with its compiled modules.
interface ChunkTiming {
  readonly features: number;
  readonly encoder: number;
  readonly decoder: number;
  readonly tokens: number;
}
interface ChunkResult {
  readonly text: string;
  readonly timing: ChunkTiming;
  readonly language?: string;
  readonly capped?: boolean;
  readonly looped?: boolean;
}
interface ChunkOptions {
  readonly language?: string | null;
  readonly mode?: string;
  readonly timestamps?: boolean;
}
interface Transcriber {
  readonly device: string;
  readonly decoderDevice: string;
  readonly encoderFile: string;
  readonly source: string;
  readonly persisted?: boolean;
  readonly encoderError?: string;
  readonly decoderError?: string;
  readonly loadMs: number;
  readonly initMs: number;
  readonly transcribeChunk: (audio: Float32Array, options?: ChunkOptions) => Promise<ChunkResult>;
}
interface AsrModule {
  readonly Transcriber: {
    readonly load: (options: {
      readonly base: string;
      readonly dir: string;
      readonly onProgress: (got: number, total: number) => void;
    }) => Promise<Transcriber>;
  };
}
interface LiveUpdate {
  readonly finals: readonly { readonly text: string }[];
  readonly tentative: string;
  readonly latencyMs?: number;
  readonly error?: unknown;
}
interface LiveSession {
  readonly start: () => Promise<void>;
  readonly stop: () => Promise<unknown>;
  readonly debug: () => Readonly<Record<string, unknown>>;
}
interface LiveModule {
  readonly LiveSession: new (
    transcriber: Pick<Transcriber, "transcribeChunk">,
    options: { readonly language: string | null; readonly onUpdate: (update: LiveUpdate) => void },
  ) => LiveSession;
}
interface ModelStoreModule {
  readonly deleteStoredModel: (dirUrl: string) => Promise<void>;
}
interface RuntimeModule {
  readonly env: {
    readonly wasm: { wasmPaths?: unknown; wasmBinary?: ArrayBuffer; numThreads?: number; proxy?: boolean };
  };
}
interface Gpu {
  readonly requestAdapter: () => Promise<GpuAdapter | null>;
}
interface GpuAdapter {
  readonly features: ReadonlySet<string>;
  readonly info?: Readonly<Record<string, unknown>>;
}

function gpuOf(from: Navigator): Gpu | null {
  // An old browser has no `gpu` at all, whatever the types say.
  return "gpu" in from ? (from.gpu as unknown as Gpu) : null;
}

/** Earshot's weights for this device, in bytes. The exact size depends on the encoder that the device can run. */
const usualModelBytes = 290_000_000;
/** The page counts as stopped when a timer of 100 ms comes this late. */
const pageStopMs = 250;
/** The last sentence of a stop. A lost graphics chip or a failed call never answers, and the card must not wait forever. */
const stopWaitMs = 30_000;
const round = (value: number): number => Math.round(value);

/** One test, from Start to Stop. A test that Stop gave up on is `left`: its late answers count no more. */
interface Run {
  left: boolean;
}

interface Loaded {
  readonly transcriber: Transcriber;
  readonly live: LiveModule;
}

export function createDictationEngine(log: DictationLog): DictationEngine {
  let loaded: Loaded | null = null;
  let loading: Promise<Loaded> | null = null;
  let session: LiveSession | null = null;
  let watch: (() => void) | null = null;
  const runs = new WeakMap<LiveSession, Run>();

  const read = async (url: string): Promise<ArrayBuffer> => {
    const response = await fetch(url);
    if (!response.ok)
      throw new Error(`${new URL(url).host} answered ${String(response.status)} for a file of the engine.`);
    return response.arrayBuffer();
  };

  const loadAll = async (onProgress: (share: number | null) => void): Promise<Loaded> => {
    const startedAt = performance.now();
    log.add("device", await deviceFacts());
    const stopFetchWatch = watchFetches(log);
    try {
      for (const file of engineData) await checkedBytes(file, read);
      const files = await loadEngineFiles({
        modules: engineModules,
        script: runtimeScript,
        wasm: runtimeWasm,
        read,
        toUrl: (text) => URL.createObjectURL(new Blob([text], { type: "text/javascript" })),
      });
      log.add("engine-files", { ms: round(performance.now() - startedAt) });
      const address = (name: string): string => files.moduleUrls.get(name) ?? "";
      // The addresses are blob addresses of checked files, which no bundler can follow.
      const runtime = (await import(files.runtimeUrl)) as RuntimeModule;
      const asr = (await import(address("asr"))) as AsrModule;
      const live = (await import(address("live"))) as LiveModule;
      // Earshot points the runtime at its CDN when it loads. The checked bytes replace that, so no file comes unchecked.
      runtime.env.wasm.wasmPaths = undefined;
      runtime.env.wasm.wasmBinary = files.wasm;
      runtime.env.wasm.numThreads = 1;
      runtime.env.wasm.proxy = false;
      const transcriber = await asr.Transcriber.load({
        base: earshotBase,
        dir: modelBase,
        onProgress: (got, total) => onProgress(Math.min(1, got / (total > 0 ? total : usualModelBytes))),
      });
      log.add("model-loaded", {
        totalMs: round(performance.now() - startedAt),
        fetchMs: round(transcriber.loadMs),
        initMs: round(transcriber.initMs),
        from: transcriber.source,
        device: transcriber.device,
        decoder: transcriber.decoderDevice,
        encoder: transcriber.encoderFile,
        kept: transcriber.persisted ?? null,
        encoderError: transcriber.encoderError ?? null,
        decoderError: transcriber.decoderError ?? null,
      });
      return { transcriber, live };
    } finally {
      stopFetchWatch();
    }
  };

  /** Earshot's live loop asks for word times in each call. The experiment measures the model alone. */
  const measured = (transcriber: Transcriber, run: Run): Pick<Transcriber, "transcribeChunk"> => ({
    transcribeChunk: async (audio, options) => {
      const startedAt = performance.now();
      const result = await transcriber.transcribeChunk(audio, { ...options, timestamps: false });
      if (run.left) return result;
      log.add("model-call", {
        audioS: Number((audio.length / 16_000).toFixed(2)),
        wallMs: round(performance.now() - startedAt),
        featuresMs: round(result.timing.features),
        encoderMs: round(result.timing.encoder),
        decoderMs: round(result.timing.decoder),
        tokens: result.timing.tokens,
        language: result.language ?? null,
        capped: result.capped ?? false,
        looped: result.looped ?? false,
        text: result.text,
      });
      return result;
    },
  });

  const onUpdate = (run: Run, update: LiveUpdate, onText: (text: LiveText) => void): void => {
    if (run.left) return;
    const fixed = update.finals.map((final) => final.text).join(" ");
    if (update.error !== undefined) log.add("error", { where: "live", message: messageOf(update.error) });
    log.add("text", {
      fixedSentences: update.finals.length,
      fixedChars: fixed.length,
      lastFixed: update.finals.at(-1)?.text ?? null,
      open: update.tentative,
      latencyMs: update.latencyMs === undefined ? null : round(update.latencyMs),
    });
    onText({ fixed, open: update.tentative });
  };

  return {
    load: async (onProgress) => {
      if (loaded !== null) return;
      loading ??= loadAll(onProgress);
      try {
        loaded = await loading;
      } catch (caught) {
        log.add("error", { where: "load", message: messageOf(caught) });
        throw caught;
      } finally {
        loading = null;
      }
    },
    start: async (language, onText) => {
      if (loaded === null) throw new Error("Load the model first.");
      if (session !== null) return;
      log.add("start", { language, ...(await startFacts()) });
      const run: Run = { left: false };
      const started = new loaded.live.LiveSession(measured(loaded.transcriber, run), {
        language,
        onUpdate: (update) => onUpdate(run, update, onText),
      });
      runs.set(started, run);
      session = started;
      try {
        await started.start();
      } catch (caught) {
        // The loop may hold the microphone already when a later step fails.
        await started.stop().catch(() => undefined);
        // A stop came first: the person no longer waits for this start, and a newer test may run.
        if (session !== started) return;
        session = null;
        log.add("error", { where: "microphone", message: messageOf(caught) });
        throw caught;
      }
      // A stop or a leave during the microphone question found no microphone to turn off. It is open now.
      if (session !== started) {
        await started.stop().catch(() => undefined);
        return;
      }
      watch = watchPage(log, started);
    },
    stop: async () => {
      const stopped = session;
      if (stopped === null) return;
      session = null;
      watch?.();
      watch = null;
      // The microphone is off as soon as this call starts. Only the last sentence can take time.
      const ended = await Promise.race([
        stopped.stop().then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), stopWaitMs)),
      ]);
      // A test that did not end in time must not write into the text and the log of the next test.
      const run = runs.get(stopped);
      if (!ended && run !== undefined) run.left = true;
      log.add("stop", { ...stopped.debug(), lastSentenceCame: ended });
    },
    deleteModel: async () => {
      // The store module imports nothing, so it loads alone, with no model in the memory.
      const file = engineModules.find((module) => module.name === "modelstore");
      if (file === undefined) throw new Error("The engine has no store module.");
      const text = new TextDecoder().decode(await checkedBytes(file, read));
      const address = URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
      const store = (await import(address)) as ModelStoreModule;
      await store.deleteStoredModel(modelBase);
      // The engine has no way to free a loaded model. A second load would hold two models on the graphics chip.
      log.add("model-deleted", {});
    },
  };
}

function messageOf(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

/** Records each second what the live loop does, and each time that the page could not react. */
function watchPage(log: DictationLog, session: LiveSession): () => void {
  let last = performance.now();
  const stops = setInterval(() => {
    const now = performance.now();
    const late = now - last - 100;
    last = now;
    if (late >= pageStopMs) log.add("page-stop", { ms: round(late) });
  }, 100);
  const state = setInterval(() => log.add("live-state", session.debug()), 1_000);
  // A hidden page gets slow timers and can lose the microphone. The log must show that these stops are not the model's.
  const screen = keepScreenOn(log);
  const onVisibility = (): void => {
    log.add("visibility", { state: document.visibilityState });
    if (document.visibilityState === "visible") screen.again();
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    clearInterval(stops);
    clearInterval(state);
    document.removeEventListener("visibilitychange", onVisibility);
    screen.release();
  };
}

interface ScreenLock {
  readonly release: () => Promise<void>;
}

/** Asks the browser to keep the screen on during a test. The browser drops the lock when the page hides. */
function keepScreenOn(log: DictationLog): { readonly again: () => void; readonly release: () => void } {
  // An old browser has no `wakeLock` at all, whatever the types say.
  const locks = "wakeLock" in navigator ? navigator.wakeLock : null;
  let lock: ScreenLock | null = null;
  let released = false;
  const again = (): void => {
    if (locks === null || released) return;
    locks.request("screen").then(
      (taken) => {
        lock = taken;
        if (released) void taken.release();
      },
      (caught: unknown) => log.add("screen-lock-refused", { message: messageOf(caught) }),
    );
  };
  again();
  return {
    again,
    release: () => {
      released = true;
      void lock?.release();
    },
  };
}

interface Battery {
  readonly level: number;
  readonly charging: boolean;
}

/** The state at the start of a test. A hot or a saving phone is slower, and the battery is the only sign of it. */
async function startFacts(): Promise<Record<string, unknown>> {
  const device = navigator as Navigator & { readonly getBattery?: () => Promise<Battery> };
  const battery = (await device.getBattery?.().catch(() => null)) ?? null;
  return {
    visibility: document.visibilityState,
    batteryPercent: battery === null ? null : round(battery.level * 100),
    charging: battery?.charging ?? null,
  };
}

/** Records each request of the load, so a request for a file outside the fixed versions shows in the log. */
function watchFetches(log: DictationLog): () => void {
  if (typeof PerformanceObserver === "undefined") return () => undefined;
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (!/^https?:/.test(entry.name) || entry.name.startsWith(location.origin)) continue;
      const address = new URL(entry.name);
      log.add("fetch", {
        host: address.host,
        file: address.pathname.split("/").at(-1) ?? "",
        ms: round(entry.duration),
        pinned: isPinnedAddress(entry.name),
      });
    }
  });
  observer.observe({ type: "resource", buffered: false });
  return () => observer.disconnect();
}

/** What the log says about the browser and the device. It names no person and no address. */
export async function deviceFacts(): Promise<Record<string, unknown>> {
  const device = navigator as Navigator & { readonly deviceMemory?: number };
  const adapter =
    (await gpuOf(navigator)
      ?.requestAdapter()
      .catch(() => null)) ?? null;
  const storage = await navigator.storage.estimate().catch(() => null);
  const info = adapter?.info;
  return {
    browser: navigator.userAgent,
    cores: navigator.hardwareConcurrency,
    memoryGb: device.deviceMemory ?? null,
    screen: `${String(screen.width)}x${String(screen.height)} at ${String(devicePixelRatio)}x`,
    gpu:
      info === undefined
        ? null
        : { vendor: info["vendor"], architecture: info["architecture"], device: info["device"] },
    halfFloats: adapter?.features.has("shader-f16") ?? null,
    storageUsedMb: storage?.usage === undefined ? null : round(storage.usage / 1_000_000),
    storageRoomMb: storage?.quota === undefined ? null : round(storage.quota / 1_000_000),
  };
}
