import {
  applySpeechEvent,
  applyTranslationFailure,
  applyTranslationResult,
  emptyTranscript,
  flushTranscript,
  isTranslationInFlight,
  markTranslationRequested,
  retarget,
  type TranslationResult,
} from "./segments";
import {
  pairKey,
  type AudioPath,
  type EngineError,
  type EngineState,
  type InputMode,
  type SpeechEvent,
  type TranslatorProvider,
  type TranslatorState,
} from "./types";

export type EngineAction =
  | { type: "start-requested" }
  | { type: "listening"; audioPath: AudioPath; supportsInterim: boolean }
  | { type: "stop-requested" }
  | { type: "stopped" }
  | { type: "failed"; error: EngineError; at: number }
  | { type: "dismiss-error" }
  | { type: "notice"; notice: string | null }
  | { type: "speech"; event: SpeechEvent; sourceLang: string }
  | { type: "flush"; at: number }
  | { type: "translation-requested"; id: string; seq: number }
  | ({ type: "translation-result" } & TranslationResult)
  | { type: "translation-failed"; id: string; seq: number; message: string }
  | { type: "translator-state"; key: string; state: TranslatorState }
  | { type: "translator-kind"; kind: TranslatorProvider["kind"] | null }
  | { type: "set-source"; lang: string }
  | { type: "set-target"; lang: string }
  | { type: "swap" }
  | { type: "set-input-mode"; mode: InputMode }
  | { type: "clear" };

export function initialEngineState(overrides: Partial<EngineState> = {}): EngineState {
  return {
    status: "idle",
    error: null,
    notice: null,
    inputMode: "mic",
    sourceLang: "en",
    targetLang: "pt",
    audioPath: null,
    supportsInterim: true,
    translatorKind: null,
    translators: {},
    transcript: emptyTranscript(),
    ...overrides,
  };
}

const isActive = (s: EngineState) =>
  s.status === "starting" || s.status === "listening" || s.status === "stopping";

export function engineReducer(state: EngineState, action: EngineAction): EngineState {
  switch (action.type) {
    case "start-requested":
      if (isActive(state)) return state;
      return { ...state, status: "starting", error: null, notice: null };

    // Also sent after a language switch restarts recognition mid-session.
    case "listening":
      if (state.status !== "starting" && state.status !== "listening") return state;
      return {
        ...state,
        status: "listening",
        audioPath: action.audioPath,
        supportsInterim: action.supportsInterim,
      };

    case "stop-requested":
      if (state.status !== "starting" && state.status !== "listening") return state;
      return { ...state, status: "stopping" };

    case "stopped":
      if (state.status === "error") return state;
      return { ...state, status: "idle", notice: null, audioPath: null };

    case "failed":
      return {
        ...state,
        status: "error",
        error: action.error,
        notice: null,
        audioPath: null,
        transcript: flushTranscript(state.transcript, action.at),
      };

    case "dismiss-error":
      if (state.status !== "error") return state;
      return { ...state, status: "idle", error: null };

    case "notice":
      return state.notice === action.notice ? state : { ...state, notice: action.notice };

    case "speech": {
      // Events can trail in while stopping; ignore them once fully idle.
      if (!isActive(state)) return state;
      const transcript = applySpeechEvent(state.transcript, action.event, {
        sourceLang: action.sourceLang,
        targetLang: state.targetLang,
      });
      return transcript === state.transcript ? state : { ...state, transcript };
    }

    case "flush": {
      const transcript = flushTranscript(state.transcript, action.at);
      return transcript === state.transcript ? state : { ...state, transcript };
    }

    case "translation-requested": {
      const transcript = markTranslationRequested(state.transcript, action.id, action.seq);
      return transcript === state.transcript ? state : { ...state, transcript };
    }

    case "translation-result": {
      const { transcript } = applyTranslationResult(state.transcript, action);
      return transcript === state.transcript ? state : { ...state, transcript };
    }

    case "translation-failed": {
      const transcript = applyTranslationFailure(state.transcript, action);
      return transcript === state.transcript ? state : { ...state, transcript };
    }

    case "translator-state":
      return { ...state, translators: { ...state.translators, [action.key]: action.state } };

    case "translator-kind":
      return state.translatorKind === action.kind ? state : { ...state, translatorKind: action.kind };

    case "set-source":
      if (action.lang === state.sourceLang) return state;
      if (action.lang === state.targetLang) return engineReducer(state, { type: "swap" });
      return { ...state, sourceLang: action.lang };

    case "set-target":
      if (action.lang === state.targetLang) return state;
      if (action.lang === state.sourceLang) return engineReducer(state, { type: "swap" });
      return {
        ...state,
        targetLang: action.lang,
        transcript: retarget(state.transcript, action.lang),
      };

    // Swapping affects new speech only. Rows already on screen keep their
    // own languages, so a two-person conversation reads naturally.
    case "swap":
      return { ...state, sourceLang: state.targetLang, targetLang: state.sourceLang };

    case "set-input-mode":
      if (isActive(state) || state.inputMode === action.mode) return state;
      return { ...state, inputMode: action.mode, error: null, status: "idle" };

    case "clear":
      return {
        ...state,
        transcript: { segments: [], openId: null, nextId: state.transcript.nextId },
      };
  }
}

/* ------------------------------------------------------------------ */
/* Selectors                                                           */
/* ------------------------------------------------------------------ */

export function selectCurrentTranslator(state: EngineState): TranslatorState | null {
  return state.translators[pairKey(state.sourceLang, state.targetLang)] ?? null;
}

export function selectIsTranslating(state: EngineState): boolean {
  return state.transcript.segments.some(isTranslationInFlight);
}

/** What the status line shows. */
export type DisplayStatus = "idle" | "starting" | "listening" | "translating" | "stopping" | "error";

export function selectDisplayStatus(state: EngineState): DisplayStatus {
  if (state.status === "listening" && selectIsTranslating(state)) return "translating";
  return state.status;
}

export function selectLatencies(state: EngineState): number[] {
  const out: number[] = [];
  for (const s of state.transcript.segments) if (s.latencyMs !== null) out.push(s.latencyMs);
  return out;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}
