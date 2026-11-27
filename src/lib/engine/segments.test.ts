import { describe, expect, it } from "vitest";
import {
  applySpeechEvent,
  applyTranslationResult,
  emptyTranscript,
  flushTranscript,
  markTranslationRequested,
  needsTranslation,
  retarget,
} from "./segments";
import type { SpeechEvent, Transcript } from "./types";

const langs = { sourceLang: "en", targetLang: "pt" };
const interim = (text: string, at = 0): SpeechEvent => ({ kind: "interim", text, at });
const final = (text: string, at = 0): SpeechEvent => ({ kind: "final", text, at });

function play(events: SpeechEvent[], t: Transcript = emptyTranscript()): Transcript {
  return events.reduce((acc, e) => applySpeechEvent(acc, e, langs), t);
}

describe("applySpeechEvent", () => {
  it("replaces earlier interim text instead of appending", () => {
    const t = play([interim("hello"), interim("hello wor"), interim("hello world")]);
    expect(t.segments).toHaveLength(1);
    expect(t.segments[0]).toMatchObject({ source: "hello world", status: "interim", rev: 3 });
    expect(t.openId).toBe(t.segments[0].id);
  });

  it("commits the open segment on final text", () => {
    const t = play([interim("hello wor"), final("Hello world.", 50)]);
    expect(t.segments).toHaveLength(1);
    expect(t.segments[0]).toMatchObject({ source: "Hello world.", status: "final", finalAt: 50 });
    expect(t.openId).toBeNull();
  });

  it("starts a new segment after a final", () => {
    const t = play([interim("one"), final("One."), interim("two")]);
    expect(t.segments.map((s) => [s.source, s.status])).toEqual([
      ["One.", "final"],
      ["two", "interim"],
    ]);
  });

  it("adds a final segment even without interim text (final-only browsers)", () => {
    const t = play([final("Only finals here.")]);
    expect(t.segments).toHaveLength(1);
    expect(t.segments[0].status).toBe("final");
  });

  it("drops the open segment when the final text is empty", () => {
    const t = play([interim("uh"), final("  ")]);
    expect(t.segments).toHaveLength(0);
    expect(t.openId).toBeNull();
  });

  it("ignores empty interim text and repeated identical interim text", () => {
    const a = play([interim("hi")]);
    expect(applySpeechEvent(a, interim("hi"), langs)).toBe(a);
    expect(applySpeechEvent(a, interim("   "), langs)).toBe(a);
  });

  it("does not bump the revision when the final text equals the interim text", () => {
    const t = play([interim("hello world"), final("hello world")]);
    expect(t.segments[0].rev).toBe(1);
  });

  it("normalises whitespace", () => {
    const t = play([final("  hello    world ")]);
    expect(t.segments[0].source).toBe("hello world");
  });
});

describe("flushTranscript (Stop)", () => {
  it("commits pending interim text", () => {
    const t = flushTranscript(play([final("One."), interim("two thr")]), 99);
    expect(t.segments.map((s) => [s.source, s.status])).toEqual([
      ["One.", "final"],
      ["two thr", "final"],
    ]);
    expect(t.segments[1].finalAt).toBe(99);
    expect(t.openId).toBeNull();
  });

  it("is a no-op without pending text", () => {
    const t = play([final("One.")]);
    expect(flushTranscript(t, 1)).toBe(t);
  });
});

describe("applyTranslationResult", () => {
  function translated(
    t: Transcript,
    seq: number,
    text: string,
    extra: Partial<{ rev: number; targetLang: string; at: number }> = {},
  ) {
    const seg = t.segments[0];
    return applyTranslationResult(t, {
      id: seg.id,
      seq,
      rev: extra.rev ?? seg.rev,
      targetLang: extra.targetLang ?? seg.targetLang,
      text,
      at: extra.at ?? 0,
    }).transcript;
  }

  it("applies a translation", () => {
    const t = translated(play([final("Hello.")]), 1, "Olá.");
    expect(t.segments[0]).toMatchObject({ translation: "Olá.", appliedSeq: 1 });
    expect(needsTranslation(t.segments[0])).toBe(false);
  });

  it("ignores a late response older than one already applied", () => {
    let t = play([interim("hello"), interim("hello world")]);
    t = markTranslationRequested(t, t.segments[0].id, 1);
    t = markTranslationRequested(t, t.segments[0].id, 2);
    t = translated(t, 2, "olá mundo", { rev: 2 });
    const late = translated(t, 1, "olá", { rev: 1 });
    expect(late).toBe(t);
    expect(late.segments[0].translation).toBe("olá mundo");
  });

  it("keeps the old translation on screen until the new one arrives", () => {
    let t = translated(play([interim("hello")]), 1, "olá");
    t = play([interim("hello world")], t);
    expect(t.segments[0].translation).toBe("olá");
    expect(needsTranslation(t.segments[0])).toBe(true);
  });

  it("ignores a response for a target language the user switched away from", () => {
    let t = play([final("Hello.")]);
    t = retarget(t, "es");
    const after = translated(t, 1, "Olá.", { targetLang: "pt" });
    expect(after).toBe(t);
  });

  it("ignores a response for a segment that was cleared", () => {
    const t = play([final("Hello.")]);
    const cleared: Transcript = { segments: [], openId: null, nextId: t.nextId };
    const r = applyTranslationResult(cleared, {
      id: t.segments[0].id,
      seq: 1,
      rev: 1,
      targetLang: "pt",
      text: "Olá",
      at: 0,
    });
    expect(r.transcript).toBe(cleared);
  });

  it("records the latency from final text to its translation once", () => {
    let t = play([final("Hello.", 1000)]);
    t = translated(t, 1, "Olá.", { at: 1180 });
    expect(t.segments[0].latencyMs).toBe(180);
    t = retarget(t, "es");
    t = translated(t, 2, "Hola.", { targetLang: "es", at: 9000 });
    expect(t.segments[0].latencyMs).toBe(180);
  });

  it("counts zero latency when the interim translation already matches the final text", () => {
    let t = play([interim("hello world")]);
    t = translated(t, 1, "olá mundo");
    t = play([final("hello world", 500)], t);
    expect(t.segments[0].latencyMs).toBe(0);
  });
});
