import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Language } from "@/lib/languages";
import { FakeTranslatorProvider, ScriptedSpeechSource, scriptFromSentences } from "./fakes";
import { PipelineEngine, type PipelineEngineDeps } from "./pipeline-engine";
import { selectCurrentTranslator, selectDisplayStatus } from "./reducer";
import type { EngineError, SpeechHandlers, SpeechSource } from "./types";

/** A speech source the test drives by hand. */
class ManualSpeech implements SpeechSource {
  readonly supportsInterim = true;
  readonly audioPath = "on-device" as const;
  handlers: SpeechHandlers | null = null;
  language: Language | null = null;
  stopped = false;
  constructor(private readonly startError?: EngineError) {}
  async start(language: Language, handlers: SpeechHandlers) {
    if (this.startError) throw this.startError;
    this.language = language;
    this.handlers = handlers;
  }
  async stop() {
    this.stopped = true;
  }
  interim(text: string) {
    this.handlers!.onEvent({ kind: "interim", text, at: Date.now() });
  }
  final(text: string) {
    this.handlers!.onEvent({ kind: "final", text, at: Date.now() });
  }
}

const book = {
  hello: { pt: "olá", es: "hola" },
  "hello world": { pt: "olá mundo", es: "hola mundo" },
  "Hello world.": { pt: "Olá mundo.", es: "Hola mundo." },
  "Second sentence.": { pt: "Segunda frase.", es: "Segunda oración." },
  "Olá.": { en: "Hello." },
};

function setup(overrides: Partial<PipelineEngineDeps> = {}, translatorOpts = {}) {
  const sources: ManualSpeech[] = [];
  const translators = new FakeTranslatorProvider({ phraseBook: book, delayMs: 50, ...translatorOpts });
  const engine = new PipelineEngine(
    {
      createSpeechSource: () => {
        const s = new ManualSpeech();
        sources.push(s);
        return s;
      },
      getTranslatorProvider: () => translators,
      debounceMs: 400,
      maxWaitMs: 1500,
      ...overrides,
    },
    { sourceLang: "en", targetLang: "pt" },
  );
  const rows = () => engine.getSnapshot().transcript.segments.map((s) => [s.source, s.translation, s.status]);
  return { engine, sources, translators, rows, speech: () => sources.at(-1)! };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("PipelineEngine", () => {
  it("goes idle → starting → listening and back on stop", async () => {
    const { engine, speech } = setup();
    const p = engine.start();
    expect(engine.getSnapshot().status).toBe("starting");
    await p;
    expect(engine.getSnapshot().status).toBe("listening");
    await engine.stop();
    expect(engine.getSnapshot().status).toBe("idle");
    expect(speech().stopped).toBe(true);
  });

  it("waits for a pause before translating interim text", async () => {
    const { engine, speech, translators, rows } = setup();
    await engine.start();
    speech().interim("hello");
    await vi.advanceTimersByTimeAsync(200);
    speech().interim("hello world");
    await vi.advanceTimersByTimeAsync(300);
    expect(translators.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(translators.calls.map((c) => c.text)).toEqual(["hello world"]);
    await vi.advanceTimersByTimeAsync(60);
    expect(rows()).toEqual([["hello world", "olá mundo", "interim"]]);
  });

  it("still translates during long uninterrupted speech (max wait)", async () => {
    const { engine, speech, translators } = setup();
    await engine.start();
    const words = "a b c d e f g h i j".split(" ");
    for (let i = 1; i <= words.length; i++) {
      speech().interim(words.slice(0, i).join(" "));
      await vi.advanceTimersByTimeAsync(200);
    }
    expect(translators.calls.length).toBeGreaterThan(0);
  });

  it("translates final text immediately", async () => {
    const { engine, speech, translators, rows } = setup();
    await engine.start();
    speech().interim("hello wor");
    speech().final("Hello world.");
    await vi.advanceTimersByTimeAsync(0);
    expect(translators.calls.map((c) => c.text)).toEqual(["Hello world."]);
    await vi.advanceTimersByTimeAsync(50);
    expect(rows()).toEqual([["Hello world.", "Olá mundo.", "final"]]);
  });

  it("shows 'translating' while a request is in flight", async () => {
    const { engine, speech } = setup();
    await engine.start();
    speech().final("Hello world.");
    await vi.advanceTimersByTimeAsync(10);
    expect(selectDisplayStatus(engine.getSnapshot())).toBe("translating");
    await vi.advanceTimersByTimeAsync(50);
    expect(selectDisplayStatus(engine.getSnapshot())).toBe("listening");
  });

  it("ignores a slow response that comes back after a newer one", async () => {
    // First request is slow (500ms), the second fast (20ms), run in parallel.
    const { engine, speech, rows } = setup(
      { concurrency: 2, maxWaitMs: 100_000 },
      { delayMs: (_: string, call: number) => (call === 0 ? 500 : 20) },
    );
    await engine.start();
    speech().interim("hello");
    await vi.advanceTimersByTimeAsync(450); // debounce fires: request #1 (slow)
    speech().final("Hello world."); // request #2 (fast)
    await vi.advanceTimersByTimeAsync(30);
    expect(rows()).toEqual([["Hello world.", "Olá mundo.", "final"]]);
    await vi.advanceTimersByTimeAsync(600); // the slow "olá" arrives now
    expect(rows()).toEqual([["Hello world.", "Olá mundo.", "final"]]);
  });

  it("puts final text ahead of queued interim and backfill work", async () => {
    const { engine, speech, translators } = setup();
    await engine.start();
    speech().final("Hello world."); // starts running
    speech().interim("hello");
    await vi.advanceTimersByTimeAsync(10);
    speech().final("Second sentence.");
    await vi.advanceTimersByTimeAsync(200);
    expect(translators.calls.map((c) => c.text)).toEqual(["Hello world.", "Second sentence."]);
  });

  it("flushes pending interim text on Stop and translates it", async () => {
    const { engine, speech, rows } = setup();
    await engine.start();
    speech().final("Hello world.");
    speech().interim("hello");
    await engine.stop();
    expect(rows().map((r) => r[2])).toEqual(["final", "final"]);
    await vi.advanceTimersByTimeAsync(200);
    expect(rows()).toEqual([
      ["Hello world.", "Olá mundo.", "final"],
      ["hello", "olá", "final"],
    ]);
  });

  it("retranslates existing rows when the target language changes mid-session", async () => {
    const { engine, speech, rows } = setup();
    await engine.start();
    speech().final("Hello world.");
    await vi.advanceTimersByTimeAsync(60);
    await engine.setTargetLang("es");
    // The Portuguese text stays until the Spanish arrives.
    expect(rows()).toEqual([["Hello world.", "Olá mundo.", "final"]]);
    await vi.advanceTimersByTimeAsync(60);
    expect(rows()).toEqual([["Hello world.", "Hola mundo.", "final"]]);
    expect(engine.getSnapshot().status).toBe("listening");
  });

  it("swap restarts recognition in the new language and keeps old rows as they were", async () => {
    const { engine, sources, speech, rows } = setup();
    await engine.start();
    speech().final("Hello world.");
    await vi.advanceTimersByTimeAsync(60);
    await engine.swap();
    expect(sources).toHaveLength(2);
    expect(sources[0].stopped).toBe(true);
    expect(sources[1].language?.speech).toBe("pt-BR");
    speech().final("Olá.");
    await vi.advanceTimersByTimeAsync(60);
    expect(rows()).toEqual([
      ["Hello world.", "Olá mundo.", "final"],
      ["Olá.", "Hello.", "final"],
    ]);
    const segs = engine.getSnapshot().transcript.segments;
    expect(segs.map((s) => `${s.sourceLang}>${s.targetLang}`)).toEqual(["en>pt", "pt>en"]);
  });

  it("drops in-flight translations on clear", async () => {
    const { engine, speech, rows } = setup();
    await engine.start();
    speech().final("Hello world.");
    await vi.advanceTimersByTimeAsync(10);
    engine.clear();
    speech().final("Second sentence.");
    await vi.advanceTimersByTimeAsync(200);
    expect(rows()).toEqual([["Second sentence.", "Segunda frase.", "final"]]);
  });

  it("reports a microphone error and lets the user dismiss it", async () => {
    const engine = new PipelineEngine({
      createSpeechSource: () => new ManualSpeech({ code: "mic-denied" }),
      getTranslatorProvider: () => new FakeTranslatorProvider(),
    });
    await engine.start();
    expect(engine.getSnapshot()).toMatchObject({ status: "error", error: { code: "mic-denied" } });
    engine.dismissError();
    expect(engine.getSnapshot().status).toBe("idle");
  });

  it("reports an unsupported browser when there is no speech source", async () => {
    const engine = new PipelineEngine({
      createSpeechSource: () => null,
      getTranslatorProvider: () => null,
    });
    await engine.start();
    expect(engine.getSnapshot().error?.code).toBe("unsupported-browser");
  });

  it("keeps the transcript when the source fails mid-session", async () => {
    const { engine, speech, rows } = setup();
    await engine.start();
    speech().interim("hello");
    speech().handlers!.onError({ code: "network" });
    expect(engine.getSnapshot().status).toBe("error");
    await vi.advanceTimersByTimeAsync(100);
    expect(rows()).toEqual([["hello", "olá", "final"]]);
  });

  it("shows download progress, then translates rows that arrived meanwhile", async () => {
    const { engine, speech, rows } = setup({}, { availability: "downloadable", downloadMs: 1000 });
    await engine.start();
    expect(selectCurrentTranslator(engine.getSnapshot())).toEqual({
      state: "downloading",
      progress: null,
    });
    speech().final("Hello world.");
    await vi.advanceTimersByTimeAsync(400);
    const t = selectCurrentTranslator(engine.getSnapshot());
    expect(t?.state).toBe("downloading");
    expect(t?.state === "downloading" && t.progress).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(700);
    expect(selectCurrentTranslator(engine.getSnapshot())).toEqual({ state: "ready" });
    expect(rows()).toEqual([["Hello world.", "Olá mundo.", "final"]]);
  });

  it("asks for a click when the language pack needs a user action, then retries", async () => {
    let allow = false;
    const provider = new FakeTranslatorProvider({ phraseBook: book });
    const create = provider.create.bind(provider);
    provider.create = (...args) =>
      allow
        ? create(...args)
        : Promise.reject(new DOMException("Requires a user gesture", "NotAllowedError"));
    const { engine, speech, rows } = setup({ getTranslatorProvider: () => provider });
    await engine.start();
    speech().final("Hello world.");
    await vi.advanceTimersByTimeAsync(10);
    expect(selectCurrentTranslator(engine.getSnapshot())).toEqual({ state: "needs-activation" });
    allow = true;
    await engine.prepareTranslator();
    await vi.advanceTimersByTimeAsync(10);
    expect(selectCurrentTranslator(engine.getSnapshot())).toEqual({ state: "ready" });
    expect(rows()).toEqual([["Hello world.", "Olá mundo.", "final"]]);
  });

  it("does not translate when source and target share a translator code", async () => {
    const { engine, translators } = setup();
    expect(translators.calls).toHaveLength(0);
    await engine.setTargetLang("en"); // same as source: becomes a swap
    expect(engine.getSnapshot()).toMatchObject({ sourceLang: "pt", targetLang: "en" });
  });

  it("plays a scripted source end to end", async () => {
    const engine = new PipelineEngine(
      {
        createSpeechSource: () =>
          new ScriptedSpeechSource(scriptFromSentences(["Hello world."], { startAt: 10 })),
        getTranslatorProvider: () => new FakeTranslatorProvider({ phraseBook: book, delayMs: 5 }),
      },
      { sourceLang: "en", targetLang: "pt" },
    );
    await engine.start();
    await vi.advanceTimersByTimeAsync(2000);
    const segs = engine.getSnapshot().transcript.segments;
    expect(segs.map((s) => [s.source, s.translation, s.status])).toEqual([
      ["Hello world.", "Olá mundo.", "final"],
    ]);
    expect(segs[0].latencyMs).not.toBeNull();
  });
});
