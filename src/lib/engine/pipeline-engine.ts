import { getLanguage, isLanguageId } from "@/lib/languages";
import { engineReducer, initialEngineState, type EngineAction } from "./reducer";
import { isTranslationInFlight, needsTranslation } from "./segments";
import {
  isEngineError,
  pairKey,
  type Engine,
  type EngineError,
  type EngineState,
  type InputMode,
  type Segment,
  type SpeechHandlers,
  type SpeechSource,
  type Translator,
  type TranslatorProvider,
  type TranslatorState,
} from "./types";

/**
 * The two-part engine: a `SpeechSource` feeds the segment logic, and each
 * segment is sent to a `Translator`.
 *
 * Scheduling rules:
 * - interim text waits for a short pause (`debounceMs`) before it is
 *   translated, but never longer than `maxWaitMs` while the text keeps changing
 * - final text is translated right away, ahead of anything else in the queue
 * - each request gets a number; the reducer drops responses older than the
 *   newest one already applied, and those for a target language that changed
 * - the translation on screen stays until the newer one arrives
 */

export interface PipelineEngineDeps {
  createSpeechSource(mode: InputMode): SpeechSource | null;
  getTranslatorProvider(mode: InputMode): TranslatorProvider | null;
  debounceMs?: number;
  maxWaitMs?: number;
  /** Chrome's Translator processes requests one at a time anyway. */
  concurrency?: number;
  now?: () => number;
  onLatency?: (ms: number, segment: Segment) => void;
}

const PRIORITY = { final: 0, interim: 1, backfill: 2 } as const;
type Priority = (typeof PRIORITY)[keyof typeof PRIORITY];

interface Job {
  id: string;
  priority: Priority;
  order: number;
}

interface TranslatorEntry {
  translator: Translator | null;
  /** True when a later user action may succeed where this attempt failed. */
  retryable: boolean;
}

const identityTranslator: Translator = {
  translate: async (text) => text,
  destroy: () => {},
};

function toEngineError(err: unknown): EngineError {
  if (isEngineError(err)) return err;
  return { code: "speech-failed", detail: err instanceof Error ? err.message : String(err) };
}

export class PipelineEngine implements Engine {
  private state: EngineState;
  private readonly listeners = new Set<() => void>();
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  private readonly concurrency: number;
  private readonly now: () => number;

  private speech: SpeechSource | null = null;
  /** Bumped whenever a speech source is replaced, so its late events are ignored. */
  private session = 0;
  /** Bumped by clear/teardown, so in-flight translations are dropped. */
  private epoch = 0;
  private seq = 0;
  private jobOrder = 0;
  private queue: Job[] = [];
  private running = 0;
  private readonly inFlight = new Set<AbortController>();
  private debounce: { id: string; timer: ReturnType<typeof setTimeout>; firstAt: number } | null = null;
  private readonly translators = new Map<string, Promise<TranslatorEntry>>();
  private readonly created = new Set<Translator>();
  /** Cache keys whose attempt failed in a way a later click may fix. */
  private readonly failedKeys = new Set<string>();
  private serial: Promise<void> = Promise.resolve();

  constructor(
    private readonly deps: PipelineEngineDeps,
    initial: Partial<EngineState> = {},
  ) {
    this.state = initialEngineState(initial);
    this.debounceMs = deps.debounceMs ?? 400;
    this.maxWaitMs = deps.maxWaitMs ?? 1500;
    this.concurrency = deps.concurrency ?? 1;
    this.now = deps.now ?? Date.now;
  }

  /* ---------------- store ---------------- */

  getSnapshot = (): EngineState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private dispatch(action: EngineAction) {
    const next = engineReducer(this.state, action);
    if (next === this.state) return;
    this.state = next;
    for (const l of this.listeners) l();
  }

  private findSegment(id: string): Segment | undefined {
    return this.state.transcript.segments.find((s) => s.id === id);
  }

  /** Runs start/stop/restart one at a time. */
  private serialize(fn: () => Promise<void>): Promise<void> {
    const run = this.serial.then(fn);
    this.serial = run.catch(() => {});
    return run;
  }

  /* ---------------- lifecycle ---------------- */

  start(): Promise<void> {
    const s = this.state.status;
    if (s === "starting" || s === "listening" || s === "stopping") return this.serial;
    // Called from a click: kick off the translator now, while the browser
    // still counts it as a user action (needed for the language pack download).
    this.retryFailedTranslators();
    void this.ensureCurrentTranslator();
    const source = this.deps.createSpeechSource(this.state.inputMode);
    if (!source) {
      this.dispatch({ type: "failed", error: { code: "unsupported-browser" }, at: this.now() });
      return Promise.resolve();
    }
    // Show "starting" right away, even if an earlier operation is finishing.
    this.dispatch({ type: "start-requested" });
    return this.serialize(async () => {
      if (this.state.status === "starting") await this.startSource(source);
    });
  }

  private async startSource(source: SpeechSource) {
    const session = ++this.session;
    this.speech = source;
    const lang = getLanguage(this.state.sourceLang);
    try {
      await source.start(lang, this.handlersFor(session, lang.id));
    } catch (err) {
      if (session === this.session) {
        this.speech = null;
        this.dispatch({ type: "failed", error: toEngineError(err), at: this.now() });
      }
      return;
    }
    if (session !== this.session) {
      // Stopped while the mic permission prompt was open.
      await source.stop().catch(() => {});
      return;
    }
    this.dispatch({
      type: "listening",
      audioPath: source.audioPath,
      supportsInterim: source.supportsInterim,
    });
  }

  private handlersFor(session: number, sourceLang: string): SpeechHandlers {
    return {
      onEvent: (event) => {
        if (session !== this.session) return;
        const prevOpen = this.state.transcript.openId;
        this.dispatch({ type: "speech", event, sourceLang });
        const t = this.state.transcript;
        if (event.kind === "interim") {
          if (t.openId) this.armDebounce(t.openId);
        } else {
          this.cancelDebounce();
          const id = prevOpen ?? t.segments.at(-1)?.id;
          if (id) this.enqueue(id, PRIORITY.final);
        }
      },
      onError: (error) => {
        if (session !== this.session) return;
        this.session++;
        this.speech = null;
        this.cancelDebounce();
        const open = this.state.transcript.openId;
        this.dispatch({ type: "failed", error, at: this.now() });
        if (open) this.enqueue(open, PRIORITY.final);
      },
      onNotice: (notice) => {
        if (session !== this.session) return;
        this.dispatch({ type: "notice", notice });
      },
    };
  }

  stop(): Promise<void> {
    // Don't wait behind a pending start (e.g. an open permission prompt).
    if (this.state.status === "starting") {
      const src = this.speech;
      this.session++;
      this.speech = null;
      this.dispatch({ type: "stop-requested" });
      if (src) void src.stop().catch(() => {});
      this.flushAndTranslate();
      this.dispatch({ type: "stopped" });
      return Promise.resolve();
    }
    return this.serialize(() => this.doStop());
  }

  private async doStop() {
    const s = this.state.status;
    if (s !== "starting" && s !== "listening") return;
    this.dispatch({ type: "stop-requested" });
    const src = this.speech;
    // Let the source deliver its last final result before we cut it off.
    if (src) await src.stop().catch(() => {});
    this.session++;
    this.speech = null;
    this.cancelDebounce();
    this.flushAndTranslate();
    this.dispatch({ type: "stopped" });
  }

  private flushAndTranslate() {
    const open = this.state.transcript.openId;
    this.dispatch({ type: "flush", at: this.now() });
    if (open) this.enqueue(open, PRIORITY.final);
  }

  /** Restarts recognition in the new source language, mid-session. */
  private async restartSpeech() {
    if (this.state.status !== "listening") return;
    const old = this.speech;
    this.cancelDebounce();
    if (old) await old.stop().catch(() => {});
    this.session++;
    this.speech = null;
    this.flushAndTranslate();
    if (this.state.status !== "listening") return;
    const source = this.deps.createSpeechSource(this.state.inputMode);
    if (!source) {
      this.dispatch({ type: "failed", error: { code: "unsupported-browser" }, at: this.now() });
      return;
    }
    await this.startSource(source);
  }

  teardown() {
    this.session++;
    const src = this.speech;
    this.speech = null;
    if (src) void src.stop().catch(() => {});
    this.dropPendingWork();
    for (const t of this.created) t.destroy();
    this.created.clear();
    this.translators.clear();
    this.failedKeys.clear();
    if (this.state.status !== "idle" && this.state.status !== "error") {
      this.dispatch({ type: "stopped" });
    }
  }

  /* ---------------- user actions ---------------- */

  async setSourceLang(id: string) {
    if (!isLanguageId(id)) return;
    const before = this.state.sourceLang;
    this.dispatch({ type: "set-source", lang: id });
    await this.afterPairChange(this.state.sourceLang !== before);
  }

  async setTargetLang(id: string) {
    if (!isLanguageId(id)) return;
    const before = this.state.sourceLang;
    this.dispatch({ type: "set-target", lang: id });
    await this.afterPairChange(this.state.sourceLang !== before);
  }

  async swap() {
    this.dispatch({ type: "swap" });
    await this.afterPairChange(true);
  }

  private async afterPairChange(sourceChanged: boolean) {
    this.retryFailedTranslators();
    void this.ensureCurrentTranslator();
    this.backfill();
    if (sourceChanged && this.state.status === "listening") {
      await this.serialize(() => this.restartSpeech());
    }
  }

  setInputMode(mode: InputMode) {
    this.dispatch({ type: "set-input-mode", mode });
  }

  async prepareTranslator() {
    this.retryFailedTranslators();
    await this.ensureCurrentTranslator();
  }

  clear() {
    this.dropPendingWork();
    this.dispatch({ type: "clear" });
  }

  dismissError() {
    this.dispatch({ type: "dismiss-error" });
  }

  /* ---------------- translation scheduling ---------------- */

  private dropPendingWork() {
    this.epoch++;
    this.cancelDebounce();
    this.queue = [];
    for (const ac of this.inFlight) ac.abort();
    this.inFlight.clear();
  }

  private armDebounce(id: string) {
    const now = this.now();
    if (this.debounce && this.debounce.id !== id) this.cancelDebounce();
    const firstAt = this.debounce?.firstAt ?? now;
    if (this.debounce) clearTimeout(this.debounce.timer);
    if (now - firstAt >= this.maxWaitMs) {
      // The speaker hasn't paused for a while: translate what we have.
      this.debounce = null;
      this.enqueue(id, PRIORITY.interim);
      return;
    }
    const timer = setTimeout(() => {
      this.debounce = null;
      this.enqueue(id, PRIORITY.interim);
    }, this.debounceMs);
    this.debounce = { id, timer, firstAt };
  }

  private cancelDebounce() {
    if (this.debounce) clearTimeout(this.debounce.timer);
    this.debounce = null;
  }

  private enqueue(id: string, priority: Priority) {
    const existing = this.queue.find((j) => j.id === id);
    if (existing) existing.priority = Math.min(existing.priority, priority) as Priority;
    else this.queue.push({ id, priority, order: ++this.jobOrder });
    this.pump();
  }

  /** Queues every segment whose translation is missing or outdated, newest first. */
  private backfill() {
    const segs = this.state.transcript.segments;
    for (let i = segs.length - 1; i >= 0; i--) {
      const s = segs[i];
      if (s.status === "final" && needsTranslation(s) && !isTranslationInFlight(s)) {
        this.enqueue(s.id, PRIORITY.backfill);
      }
    }
  }

  private pump() {
    while (this.running < this.concurrency && this.queue.length > 0) {
      this.queue.sort((a, b) => a.priority - b.priority || a.order - b.order);
      const job = this.queue.shift()!;
      this.running++;
      void this.runJob(job).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  private async runJob(job: Job) {
    const epoch = this.epoch;
    const seg = this.findSegment(job.id);
    if (!seg || !needsTranslation(seg)) return;
    const translator = await this.getTranslator(seg.sourceLang, seg.targetLang);
    if (!translator || epoch !== this.epoch) return;

    // Read the segment again: the text may have moved on while we waited.
    const cur = this.findSegment(job.id);
    if (!cur || !needsTranslation(cur)) return;
    if (cur.sourceLang !== seg.sourceLang || cur.targetLang !== seg.targetLang) return;

    const seq = ++this.seq;
    const { source: text, rev, targetLang } = cur;
    this.dispatch({ type: "translation-requested", id: cur.id, seq });
    const ac = new AbortController();
    this.inFlight.add(ac);
    try {
      const out = await translator.translate(text, { signal: ac.signal });
      if (epoch !== this.epoch) return;
      const hadLatency = this.findSegment(cur.id)?.latencyMs ?? null;
      this.dispatch({
        type: "translation-result",
        id: cur.id,
        seq,
        rev,
        targetLang,
        text: out,
        at: this.now(),
      });
      const after = this.findSegment(cur.id);
      if (after && hadLatency === null && after.latencyMs !== null) {
        this.deps.onLatency?.(after.latencyMs, after);
      }
    } catch (err) {
      if (epoch !== this.epoch || ac.signal.aborted) return;
      this.dispatch({
        type: "translation-failed",
        id: cur.id,
        seq,
        message: err instanceof Error ? err.message : "Translation failed",
      });
    } finally {
      this.inFlight.delete(ac);
    }
  }

  /* ---------------- translators ---------------- */

  private setTranslatorState(key: string, state: TranslatorState) {
    this.dispatch({ type: "translator-state", key, state });
  }

  private ensureCurrentTranslator() {
    return this.getTranslator(this.state.sourceLang, this.state.targetLang);
  }

  /** Forget failed attempts so the next user action tries again. */
  private retryFailedTranslators() {
    for (const key of this.failedKeys) this.translators.delete(key);
    this.failedKeys.clear();
  }

  private async getTranslator(sourceId: string, targetId: string): Promise<Translator | null> {
    const provider = this.deps.getTranslatorProvider(this.state.inputMode);
    this.dispatch({ type: "translator-kind", kind: provider?.kind ?? null });
    const stateKey = pairKey(sourceId, targetId);
    const src = getLanguage(sourceId).translator;
    const tgt = getLanguage(targetId).translator;
    if (src === tgt) return identityTranslator;
    if (!provider) {
      this.setTranslatorState(stateKey, { state: "unsupported" });
      return null;
    }
    const cacheKey = `${provider.kind}:${stateKey}`;
    let entry = this.translators.get(cacheKey);
    if (!entry) {
      entry = this.createTranslator(provider, src, tgt, stateKey);
      this.translators.set(cacheKey, entry);
      void entry.then((e) => {
        if (e.retryable && this.translators.get(cacheKey) === entry) this.failedKeys.add(cacheKey);
      });
    }
    return (await entry).translator;
  }

  private async createTranslator(
    provider: TranslatorProvider,
    src: string,
    tgt: string,
    key: string,
  ): Promise<TranslatorEntry> {
    if (!provider.isSupported()) {
      this.setTranslatorState(key, { state: "unsupported" });
      return { translator: null, retryable: false };
    }
    this.setTranslatorState(key, { state: "checking" });
    let availability;
    try {
      availability = await provider.availability(src, tgt);
    } catch (err) {
      this.setTranslatorState(key, { state: "error", message: String(err) });
      return { translator: null, retryable: true };
    }
    if (availability === "unavailable") {
      this.setTranslatorState(key, { state: "unavailable" });
      return { translator: null, retryable: false };
    }
    if (availability !== "available") {
      this.setTranslatorState(key, { state: "downloading", progress: null });
    }
    try {
      const translator = await provider.create(src, tgt, {
        onProgress: (progress) => this.setTranslatorState(key, { state: "downloading", progress }),
      });
      this.created.add(translator);
      this.setTranslatorState(key, { state: "ready" });
      // Rows that arrived while the language pack was downloading.
      queueMicrotask(() => this.backfill());
      return { translator, retryable: false };
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        this.setTranslatorState(key, { state: "needs-activation" });
      } else {
        this.setTranslatorState(key, {
          state: "error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
      return { translator: null, retryable: true };
    }
  }
}
