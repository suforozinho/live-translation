import type { Segment, SpeechEvent, Transcript } from "./types";

/**
 * Pure functions that turn a stream of speech events and translation
 * responses into a list of segments. No timers, no browser APIs.
 */

export const emptyTranscript = (): Transcript => ({ segments: [], openId: null, nextId: 1 });

export function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function replaceSegment(t: Transcript, id: string, patch: Partial<Segment>): Segment[] {
  return t.segments.map((s) => (s.id === id ? { ...s, ...patch } : s));
}

function newSegment(
  t: Transcript,
  text: string,
  status: Segment["status"],
  langs: { sourceLang: string; targetLang: string },
  at: number,
): Segment {
  return {
    id: `s${t.nextId}`,
    source: text,
    status,
    rev: 1,
    sourceLang: langs.sourceLang,
    targetLang: langs.targetLang,
    translation: "",
    translationRev: -1,
    translationTarget: null,
    requestedSeq: 0,
    appliedSeq: 0,
    translationError: null,
    startedAt: at,
    finalAt: status === "final" ? at : null,
    latencyMs: null,
  };
}

export function getOpenSegment(t: Transcript): Segment | null {
  if (!t.openId) return null;
  return t.segments.find((s) => s.id === t.openId) ?? null;
}

/**
 * Applies one speech event.
 * - interim text replaces the open segment's text, or opens a new segment
 * - final text commits the open segment, or adds a committed one
 * - an empty final drops the open segment
 */
export function applySpeechEvent(
  t: Transcript,
  event: SpeechEvent,
  langs: { sourceLang: string; targetLang: string },
): Transcript {
  const text = normalizeText(event.text);
  const open = getOpenSegment(t);

  if (event.kind === "interim") {
    if (!text) return t;
    if (open) {
      if (open.source === text) return t;
      return { ...t, segments: replaceSegment(t, open.id, { source: text, rev: open.rev + 1 }) };
    }
    const seg = newSegment(t, text, "interim", langs, event.at);
    return { segments: [...t.segments, seg], openId: seg.id, nextId: t.nextId + 1 };
  }

  if (open) {
    if (!text) {
      return { ...t, segments: t.segments.filter((s) => s.id !== open.id), openId: null };
    }
    const changed = open.source !== text;
    const committed: Segment = {
      ...open,
      source: text,
      status: "final",
      rev: changed ? open.rev + 1 : open.rev,
      finalAt: event.at,
    };
    // The interim translation already matches the final text: zero wait.
    if (!needsTranslation(committed)) committed.latencyMs = 0;
    return {
      ...t,
      openId: null,
      segments: t.segments.map((s) => (s.id === open.id ? committed : s)),
    };
  }
  if (!text) return t;
  const seg = newSegment(t, text, "final", langs, event.at);
  return { segments: [...t.segments, seg], openId: null, nextId: t.nextId + 1 };
}

/** Commits whatever interim text is pending, e.g. on Stop. */
export function flushTranscript(t: Transcript, at: number): Transcript {
  const open = getOpenSegment(t);
  if (!open) return t;
  return applySpeechEvent(t, { kind: "final", text: open.source, at }, open);
}

export function markTranslationRequested(t: Transcript, id: string, seq: number): Transcript {
  const seg = t.segments.find((s) => s.id === id);
  if (!seg || seq <= seg.requestedSeq) return t;
  return { ...t, segments: replaceSegment(t, id, { requestedSeq: seq }) };
}

export interface TranslationResult {
  id: string;
  seq: number;
  /** The `rev` of the source text that was translated. */
  rev: number;
  targetLang: string;
  text: string;
  /** When the response arrived, used for the latency measurement. */
  at: number;
}

/**
 * Applies a translation response, unless it is stale:
 * - the segment is gone (cleared)
 * - a newer response for this segment was already applied
 * - it is in a target language the user has since switched away from
 * The previous translation stays on screen until a newer one arrives.
 */
export function applyTranslationResult(
  t: Transcript,
  r: TranslationResult,
): { transcript: Transcript; applied: Segment | null } {
  const seg = t.segments.find((s) => s.id === r.id);
  if (!seg || r.seq <= seg.appliedSeq || r.targetLang !== seg.targetLang) {
    return { transcript: t, applied: null };
  }
  const patch: Partial<Segment> = {
    translation: normalizeText(r.text),
    translationRev: r.rev,
    translationTarget: r.targetLang,
    appliedSeq: r.seq,
    translationError: null,
  };
  if (seg.status === "final" && seg.finalAt !== null && seg.latencyMs === null && r.rev === seg.rev) {
    patch.latencyMs = Math.max(0, r.at - seg.finalAt);
  }
  const applied = { ...seg, ...patch };
  return { transcript: { ...t, segments: replaceSegment(t, r.id, patch) }, applied };
}

export function applyTranslationFailure(
  t: Transcript,
  r: { id: string; seq: number; message: string },
): Transcript {
  const seg = t.segments.find((s) => s.id === r.id);
  if (!seg || r.seq <= seg.appliedSeq) return t;
  return {
    ...t,
    segments: replaceSegment(t, r.id, { appliedSeq: r.seq, translationError: r.message }),
  };
}

/** Points every segment at a new target language; they get retranslated. */
export function retarget(t: Transcript, targetLang: string): Transcript {
  return {
    ...t,
    segments: t.segments.map((s) => (s.targetLang === targetLang ? s : { ...s, targetLang })),
  };
}

/** True when the translation on screen doesn't match the current text and target. */
export function needsTranslation(s: Segment): boolean {
  return s.translationRev !== s.rev || s.translationTarget !== s.targetLang;
}

/** True while a request for this segment is in flight. */
export function isTranslationInFlight(s: Segment): boolean {
  return s.requestedSeq > s.appliedSeq;
}
