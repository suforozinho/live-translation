import type { Language } from "@/lib/languages";

/* ------------------------------------------------------------------ */
/* Speech                                                              */
/* ------------------------------------------------------------------ */

/**
 * What a speech source emits.
 * - `interim`: the utterance so far. It replaces the previous interim text.
 * - `final`: the utterance is done and will not change again.
 */
export type SpeechEvent =
  { kind: "interim"; text: string; at: number } | { kind: "final"; text: string; at: number };

/** Where captured audio is processed, shown in the privacy notice. */
export type AudioPath = "on-device" | "browser-service" | "none";

export type EngineErrorCode =
  | "unsupported-browser"
  | "insecure-context"
  | "mic-denied"
  | "mic-not-found"
  | "mic-busy"
  | "network"
  | "language-not-supported"
  | "service-not-allowed"
  | "speech-failed";

export interface EngineError {
  code: EngineErrorCode;
  detail?: string;
}

export function isEngineError(value: unknown): value is EngineError {
  return (
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    typeof (value as { code: unknown }).code === "string"
  );
}

export interface SpeechHandlers {
  onEvent(event: SpeechEvent): void;
  /** A fatal error. The source has stopped and will not emit again. */
  onError(error: EngineError): void;
  /** A non-fatal notice, for example "reconnecting". `null` clears it. */
  onNotice(notice: string | null): void;
}

export interface SpeechSource {
  /** False when the source only reports finished sentences (iOS Safari). */
  readonly supportsInterim: boolean;
  /** Known once `start` resolves. */
  readonly audioPath: AudioPath;
  /** Resolves once audio capture has started. Rejects with an `EngineError`. */
  start(language: Language, handlers: SpeechHandlers): Promise<void>;
  /**
   * Stops capture and releases the microphone. Any pending final result is
   * delivered through `onEvent` before the promise resolves.
   */
  stop(): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* Translation                                                         */
/* ------------------------------------------------------------------ */

export type TranslatorAvailability = "available" | "downloadable" | "downloading" | "unavailable";

export interface Translator {
  translate(text: string, options?: { signal?: AbortSignal }): Promise<string>;
  destroy(): void;
}

export interface TranslatorProvider {
  /** Used in the privacy notice and as part of the translator cache key. */
  readonly kind: "chrome" | "fake";
  isSupported(): boolean;
  availability(source: string, target: string): Promise<TranslatorAvailability>;
  /**
   * Creates a translator. May download a language pack first, which in Chrome
   * needs a recent user action (click). Rejects with a `DOMException` named
   * `NotAllowedError` when that action is missing.
   */
  create(
    source: string,
    target: string,
    options?: { onProgress?: (fraction: number) => void; signal?: AbortSignal },
  ): Promise<Translator>;
}

/** Translator readiness for one language pair, as shown to the user. */
export type TranslatorState =
  | { state: "checking" }
  | { state: "downloading"; progress: number | null }
  | { state: "ready" }
  | { state: "needs-activation" }
  | { state: "unavailable" }
  | { state: "unsupported" }
  | { state: "error"; message: string };

/* ------------------------------------------------------------------ */
/* Segments                                                            */
/* ------------------------------------------------------------------ */

/** One row in the UI: an utterance and its translation. */
export interface Segment {
  id: string;
  source: string;
  status: "interim" | "final";
  /** Bumped every time `source` changes. */
  rev: number;
  sourceLang: string;
  targetLang: string;
  translation: string;
  /** The `rev` of `source` that `translation` was made from, or -1. */
  translationRev: number;
  /** The target language `translation` is in, or null if none yet. */
  translationTarget: string | null;
  /** Highest request number sent for this segment. */
  requestedSeq: number;
  /** Highest request number whose response was applied (or failed). */
  appliedSeq: number;
  translationError: string | null;
  startedAt: number;
  finalAt: number | null;
  /** Time from the final result to its first matching translation. */
  latencyMs: number | null;
}

export interface Transcript {
  segments: Segment[];
  openId: string | null;
  /** Never reset, so a late response can't land on a new segment with an old id. */
  nextId: number;
}

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

export type EngineStatus = "idle" | "starting" | "listening" | "stopping" | "error";

export type InputMode = "mic" | "demo";

export interface EngineState {
  status: EngineStatus;
  error: EngineError | null;
  notice: string | null;
  inputMode: InputMode;
  sourceLang: string;
  targetLang: string;
  audioPath: AudioPath | null;
  supportsInterim: boolean;
  translatorKind: TranslatorProvider["kind"] | null;
  /** Keyed by `pairKey(source, target)`. */
  translators: Record<string, TranslatorState>;
  transcript: Transcript;
}

export interface Engine {
  getSnapshot(): EngineState;
  subscribe(listener: () => void): () => void;
  start(): Promise<void>;
  stop(): Promise<void>;
  setSourceLang(id: string): Promise<void>;
  setTargetLang(id: string): Promise<void>;
  swap(): Promise<void>;
  setInputMode(mode: InputMode): void;
  /** Retry creating the translator for the current pair, from a click. */
  prepareTranslator(): Promise<void>;
  clear(): void;
  dismissError(): void;
  /** Stops everything and frees resources. The engine can be started again. */
  teardown(): void;
}

export function pairKey(source: string, target: string): string {
  return `${source}>${target}`;
}
