import type { Language } from "@/lib/languages";
import type {
  AudioPath,
  EngineError,
  SpeechHandlers,
  SpeechSource,
  Translator,
  TranslatorAvailability,
  TranslatorProvider,
} from "./types";

/* ------------------------------------------------------------------ */
/* Scripted speech                                                     */
/* ------------------------------------------------------------------ */

export type ScriptStep =
  | { at: number; kind: "interim" | "final"; text: string }
  | { at: number; kind: "error"; error: EngineError }
  | { at: number; kind: "notice"; notice: string | null };

/**
 * Turns sentences into the events a real recogniser would emit: the
 * sentence grows word by word as interim text, then arrives as final text.
 */
export function scriptFromSentences(
  sentences: string[],
  { wordMs = 230, finalDelayMs = 450, pauseMs = 900, startAt = 300 } = {},
): ScriptStep[] {
  const steps: ScriptStep[] = [];
  let t = startAt;
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/).filter(Boolean);
    for (let i = 1; i <= words.length; i++) {
      steps.push({ at: t, kind: "interim", text: words.slice(0, i).join(" ") });
      t += wordMs;
    }
    t += finalDelayMs - wordMs;
    steps.push({ at: t, kind: "final", text: sentence });
    t += pauseMs;
  }
  return steps;
}

/**
 * A speech source that plays back a script. Used for tests, for CI (which
 * has no microphone), and as the "demo" input for browsers without speech
 * recognition.
 */
export class ScriptedSpeechSource implements SpeechSource {
  readonly supportsInterim = true;
  readonly audioPath: AudioPath = "none";
  private timers: ReturnType<typeof setTimeout>[] = [];
  private handlers: SpeechHandlers | null = null;
  private pendingInterim = "";

  constructor(
    private readonly script: ScriptStep[] | ((language: Language) => ScriptStep[]),
    private readonly options: { startDelayMs?: number; startError?: EngineError } = {},
  ) {}

  async start(language: Language, handlers: SpeechHandlers): Promise<void> {
    const { startDelayMs = 0, startError } = this.options;
    if (startDelayMs) await new Promise((r) => setTimeout(r, startDelayMs));
    if (startError) throw startError;
    this.handlers = handlers;
    const steps = typeof this.script === "function" ? this.script(language) : this.script;
    for (const step of steps) {
      this.timers.push(setTimeout(() => this.play(step), step.at));
    }
  }

  private play(step: ScriptStep) {
    const h = this.handlers;
    if (!h) return;
    if (step.kind === "error") {
      this.clearTimers();
      this.handlers = null;
      h.onError(step.error);
    } else if (step.kind === "notice") {
      h.onNotice(step.notice);
    } else {
      this.pendingInterim = step.kind === "interim" ? step.text : "";
      h.onEvent({ kind: step.kind, text: step.text, at: Date.now() });
    }
  }

  private clearTimers() {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  async stop(): Promise<void> {
    this.clearTimers();
    const h = this.handlers;
    this.handlers = null;
    if (h && this.pendingInterim) {
      h.onEvent({ kind: "final", text: this.pendingInterim, at: Date.now() });
    }
    this.pendingInterim = "";
  }
}

/* ------------------------------------------------------------------ */
/* Fake translator                                                     */
/* ------------------------------------------------------------------ */

/** Source sentence -> target code -> translation. */
export type PhraseBook = Record<string, Record<string, string>>;

function abortError() {
  return new DOMException("The operation was aborted.", "AbortError");
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(abortError());
    });
  });
}

/**
 * Looks the text up in a phrase book. For a partial sentence it returns a
 * matching share of the full translation, which is enough to make the demo
 * feel live. Unknown text is tagged with the target code.
 */
export function phraseBookTranslate(book: PhraseBook, text: string, target: string): string {
  const exact = book[text]?.[target];
  if (exact) return exact;
  const words = text.split(" ");
  for (const [sentence, translations] of Object.entries(book)) {
    const full = translations[target];
    if (!full || !sentence.startsWith(text)) continue;
    const sourceWords = sentence.split(" ").length;
    const targetWords = full.split(" ");
    const n = Math.max(1, Math.round((targetWords.length * words.length) / sourceWords));
    return targetWords.slice(0, n).join(" ");
  }
  return `[${target}] ${text}`;
}

export interface FakeTranslatorOptions {
  /** Delay per translate() call. A function lets tests vary it per call. */
  delayMs?: number | ((text: string, call: number) => number);
  availability?: TranslatorAvailability;
  /** Simulated language pack download time when not already available. */
  downloadMs?: number;
  phraseBook?: PhraseBook;
  /** Make create() reject, e.g. with a NotAllowedError. */
  createError?: () => Error;
  supported?: boolean;
}

export class FakeTranslatorProvider implements TranslatorProvider {
  readonly kind = "fake" as const;
  calls: { source: string; target: string; text: string }[] = [];
  createCount = 0;

  constructor(private readonly options: FakeTranslatorOptions = {}) {}

  isSupported() {
    return this.options.supported ?? true;
  }

  async availability(): Promise<TranslatorAvailability> {
    return this.options.availability ?? "available";
  }

  async create(
    source: string,
    target: string,
    opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
  ): Promise<Translator> {
    this.createCount++;
    if (this.options.createError) throw this.options.createError();
    const { availability = "available", downloadMs = 0 } = this.options;
    if (availability !== "available" && downloadMs > 0) {
      const steps = 5;
      for (let i = 1; i <= steps; i++) {
        await sleep(downloadMs / steps, opts.signal);
        opts.onProgress?.(i / steps);
      }
    }
    let call = 0;
    return {
      translate: async (text, o) => {
        const n = call++;
        this.calls.push({ source, target, text });
        const d = this.options.delayMs ?? 0;
        const ms = typeof d === "function" ? d(text, n) : d;
        if (ms > 0) await sleep(ms, o?.signal);
        return phraseBookTranslate(this.options.phraseBook ?? {}, text, target);
      },
      destroy: () => {},
    };
  }
}
