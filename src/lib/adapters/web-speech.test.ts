import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLanguage } from "@/lib/languages";
import type { EngineError, SpeechEvent, SpeechHandlers } from "@/lib/engine/types";
import { micErrorFrom } from "./microphone";
import {
  WebSpeechSource,
  type OnDeviceAvailability,
  type RecognitionCtor,
  type RecognitionLike,
} from "./web-speech";

/** A fake SpeechRecognition that records instances and lets tests drive them. */
function makeCtor(opts: { available?: OnDeviceAvailability; autoStart?: boolean } = {}) {
  const instances: FakeRec[] = [];
  class FakeRec implements RecognitionLike {
    lang = "";
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    processLocally?: boolean;
    onstart: (() => void) | null = null;
    onresult: RecognitionLike["onresult"] = null;
    onerror: RecognitionLike["onerror"] = null;
    onend: (() => void) | null = null;
    started = false;
    stopCalled = false;
    private results: { transcript: string; isFinal: boolean }[] = [];
    constructor() {
      instances.push(this);
    }
    start() {
      this.started = true;
      if (opts.autoStart !== false) queueMicrotask(() => this.onstart?.());
    }
    stop() {
      this.stopCalled = true;
      queueMicrotask(() => this.onend?.());
    }
    abort() {
      queueMicrotask(() => this.onend?.());
    }
    /** Replace the trailing non-final results and emit, like Chrome does. */
    say(text: string, isFinal = false) {
      const firstOpen = this.results.findIndex((r) => !r.isFinal);
      const index = firstOpen === -1 ? this.results.length : firstOpen;
      this.results = [...this.results.slice(0, index), { transcript: text, isFinal }];
      const list = this.results.map((r) =>
        Object.assign([{ transcript: r.transcript }], { isFinal: r.isFinal }),
      );
      this.onresult?.({ resultIndex: index, results: list });
    }
    fail(error: string) {
      this.onerror?.({ error });
      this.onend?.();
    }
    end() {
      this.onend?.();
    }
  }
  const ctor = FakeRec as unknown as RecognitionCtor;
  if (opts.available) ctor.available = async () => opts.available!;
  return { ctor, instances, last: () => instances.at(-1)! };
}

function recorder() {
  const events: SpeechEvent[] = [];
  const errors: EngineError[] = [];
  const notices: (string | null)[] = [];
  const handlers: SpeechHandlers = {
    onEvent: (e) => events.push(e),
    onError: (e) => errors.push(e),
    onNotice: (n) => notices.push(n),
  };
  const texts = () => events.map((e) => `${e.kind}:${e.text}`);
  return { handlers, events, errors, notices, texts };
}

const en = getLanguage("en");
const okMic = async () => {};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("WebSpeechSource", () => {
  it("configures continuous recognition with interim results", async () => {
    const { ctor, last } = makeCtor();
    const src = new WebSpeechSource({ ctor, checkMic: okMic });
    await src.start(en, recorder().handlers);
    expect(last()).toMatchObject({ lang: "en-US", continuous: true, interimResults: true });
    expect(src.audioPath).toBe("browser-service");
  });

  it("uses on-device recognition when it is installed", async () => {
    const { ctor, last } = makeCtor({ available: "available" });
    const src = new WebSpeechSource({ ctor, checkMic: okMic });
    await src.start(en, recorder().handlers);
    expect(last().processLocally).toBe(true);
    expect(src.audioPath).toBe("on-device");
  });

  it("maps results to interim and final events", async () => {
    const { ctor, last } = makeCtor();
    const r = recorder();
    const src = new WebSpeechSource({ ctor, checkMic: okMic });
    await src.start(en, r.handlers);
    last().say("hello");
    last().say("hello world");
    last().say("Hello world.", true);
    last().say("next");
    expect(r.texts()).toEqual(["interim:hello", "interim:hello world", "final:Hello world.", "interim:next"]);
  });

  it("restarts when the browser ends the session while listening", async () => {
    const { ctor, instances, last } = makeCtor();
    const r = recorder();
    const src = new WebSpeechSource({ ctor, checkMic: okMic, restartDelayMs: 100 });
    await src.start(en, r.handlers);
    last().say("Hi.", true);
    last().end();
    await vi.advanceTimersByTimeAsync(100);
    expect(instances).toHaveLength(2);
    expect(instances[1].started).toBe(true);
    last().say("Again.", true);
    expect(r.texts()).toEqual(["final:Hi.", "final:Again."]);
  });

  it("keeps unfinished text when a session ends mid-sentence", async () => {
    const { ctor, last } = makeCtor();
    const r = recorder();
    const src = new WebSpeechSource({ ctor, checkMic: okMic });
    await src.start(en, r.handlers);
    last().say("half a sen");
    last().end();
    expect(r.texts()).toEqual(["interim:half a sen", "final:half a sen"]);
  });

  it("treats no-speech as a normal restart", async () => {
    const { ctor, instances, last } = makeCtor();
    const r = recorder();
    const src = new WebSpeechSource({ ctor, checkMic: okMic, restartDelayMs: 10 });
    await src.start(en, r.handlers);
    for (let i = 0; i < 10; i++) {
      last().fail("no-speech");
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(r.errors).toEqual([]);
    expect(instances.length).toBe(11);
  });

  it("retries network errors with a notice, then gives up", async () => {
    const { ctor, instances, last } = makeCtor();
    const r = recorder();
    const src = new WebSpeechSource({ ctor, checkMic: okMic, maxNetworkRetries: 2 });
    await src.start(en, r.handlers);
    last().fail("network");
    expect(r.notices.at(-1)).toMatch(/Reconnecting/);
    await vi.advanceTimersByTimeAsync(1000);
    expect(instances).toHaveLength(2);
    last().fail("network");
    await vi.advanceTimersByTimeAsync(2000);
    expect(instances).toHaveLength(3);
    last().fail("network");
    expect(r.errors).toEqual([{ code: "network" }]);
  });

  it("clears the reconnecting notice once results flow again", async () => {
    const { ctor, last } = makeCtor();
    const r = recorder();
    const src = new WebSpeechSource({ ctor, checkMic: okMic });
    await src.start(en, r.handlers);
    last().fail("network");
    await vi.advanceTimersByTimeAsync(1000);
    last().say("back");
    expect(r.notices).toEqual([expect.stringMatching(/Reconnecting/), null]);
  });

  it("rejects start with mic-denied when recognition is not allowed", async () => {
    const { ctor, last } = makeCtor({ autoStart: false });
    const src = new WebSpeechSource({ ctor, checkMic: okMic });
    const started = src.start(en, recorder().handlers);
    await vi.advanceTimersByTimeAsync(0);
    last().onerror?.({ error: "not-allowed" });
    await expect(started).rejects.toEqual({ code: "mic-denied" });
  });

  it("reports mid-session errors through onError and stops restarting", async () => {
    const { ctor, instances, last } = makeCtor();
    const r = recorder();
    const src = new WebSpeechSource({ ctor, checkMic: okMic });
    await src.start(en, r.handlers);
    last().fail("audio-capture");
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.errors).toEqual([{ code: "mic-not-found" }]);
    expect(instances).toHaveLength(1);
  });

  it("stop waits for the last final result and does not restart", async () => {
    const { ctor, instances, last } = makeCtor();
    const r = recorder();
    const src = new WebSpeechSource({ ctor, checkMic: okMic });
    await src.start(en, r.handlers);
    last().say("almost done");
    await src.stop();
    expect(last().stopCalled).toBe(true);
    expect(r.texts()).toEqual(["interim:almost done", "final:almost done"]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(instances).toHaveLength(1);
  });

  it("uses final results only when asked (iOS Safari)", async () => {
    const { ctor, last } = makeCtor();
    const src = new WebSpeechSource({ ctor, checkMic: okMic, finalOnly: true });
    await src.start(en, recorder().handlers);
    expect(last().interimResults).toBe(false);
    expect(src.supportsInterim).toBe(false);
  });

  it("passes microphone errors through from the permission check", async () => {
    const { ctor } = makeCtor();
    const src = new WebSpeechSource({
      ctor,
      checkMic: async () => {
        throw micErrorFrom(new DOMException("denied", "NotAllowedError"));
      },
    });
    await expect(src.start(en, recorder().handlers)).rejects.toEqual({ code: "mic-denied" });
  });
});

describe("micErrorFrom", () => {
  it.each([
    ["NotAllowedError", "mic-denied"],
    ["NotFoundError", "mic-not-found"],
    ["NotReadableError", "mic-busy"],
  ])("%s → %s", (name, code) => {
    expect(micErrorFrom(new DOMException("x", name)).code).toBe(code);
  });
});
