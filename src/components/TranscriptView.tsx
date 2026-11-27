"use client";

import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { isTranslationInFlight, needsTranslation } from "@/lib/engine/segments";
import type { Segment } from "@/lib/engine/types";
import { getLanguage } from "@/lib/languages";
import { ArrowDownIcon } from "./icons";

interface Props {
  segments: Segment[];
  sourceLang: string;
  targetLang: string;
  /** False when translations can't happen (no translator for this pair). */
  canTranslate: boolean;
  empty: ReactNode;
}

const STICK_THRESHOLD_PX = 48;

/**
 * Source and translation, one row per segment, so the two columns stay
 * lined up. Follows new text unless the user has scrolled up.
 */
export function TranscriptView({ segments, sourceLang, targetLang, canTranslate, empty }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [scrolledUp, setScrolledUp] = useState(false);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [segments]);

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD_PX;
    stick.current = atBottom;
    setScrolledUp(!atBottom);
  }

  function jumpToLatest() {
    const el = scroller.current;
    if (!el) return;
    stick.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }

  const src = getLanguage(sourceLang);
  const tgt = getLanguage(targetLang);

  return (
    <section
      aria-label="Transcript"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="grid grid-cols-2 gap-4 border-b border-zinc-200 px-4 py-2.5 text-xs font-medium tracking-wide text-zinc-500 uppercase sm:gap-8 sm:px-6 dark:border-zinc-800 dark:text-zinc-400">
        <div>
          Heard <span className="normal-case">· {src.label}</span>
        </div>
        <div>
          Translation <span className="normal-case">· {tgt.label}</span>
        </div>
      </div>

      <div
        ref={scroller}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        data-testid="transcript-scroller"
      >
        {segments.length === 0 ? (
          empty
        ) : (
          <ol className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {segments.map((s) => (
              <Row
                key={s.id}
                segment={s}
                showPair={s.sourceLang !== sourceLang || s.targetLang !== targetLang}
                canTranslate={canTranslate}
              />
            ))}
          </ol>
        )}
      </div>

      {scrolledUp && segments.length > 0 && (
        <button
          type="button"
          onClick={jumpToLatest}
          className="absolute bottom-4 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-zinc-900 px-3.5 py-1.5 text-sm font-medium text-white shadow-lg hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
        >
          <ArrowDownIcon width={16} height={16} />
          Jump to latest
        </button>
      )}
    </section>
  );
}

const Row = memo(function Row({
  segment: s,
  showPair,
  canTranslate,
}: {
  segment: Segment;
  showPair: boolean;
  canTranslate: boolean;
}) {
  const interim = s.status === "interim";
  const stale = needsTranslation(s);
  const pending = isTranslationInFlight(s) || (stale && canTranslate && !s.translationError);
  const src = getLanguage(s.sourceLang);
  const tgt = getLanguage(s.targetLang);

  let translation: ReactNode;
  if (s.translation) {
    translation = s.translation;
  } else if (s.translationError) {
    translation = (
      <span className="text-sm text-red-600 dark:text-red-400">Couldn&apos;t translate this line.</span>
    );
  } else if (pending) {
    translation = (
      <span className="inline-flex gap-1 pt-2" aria-label="Translating">
        <Dot delay="0ms" />
        <Dot delay="150ms" />
        <Dot delay="300ms" />
      </span>
    );
  } else {
    translation = <span className="text-zinc-300 dark:text-zinc-600">—</span>;
  }

  return (
    <li
      className="grid grid-cols-2 gap-4 px-4 py-3 sm:gap-8 sm:px-6"
      data-testid="segment"
      data-status={s.status}
      data-translation-current={!stale}
    >
      <div>
        {showPair && (
          <span className="mb-1 inline-block rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
            {src.id.toUpperCase()} → {tgt.id.toUpperCase()}
          </span>
        )}
        <p
          lang={src.speech}
          data-testid="segment-source"
          className={`text-[15px] leading-relaxed break-words transition-colors sm:text-base ${
            interim ? "text-zinc-400 dark:text-zinc-500" : "text-zinc-900 dark:text-zinc-100"
          }`}
        >
          {s.source}
          {interim && (
            <span
              aria-hidden="true"
              className="ml-0.5 inline-block h-[1.05em] w-[2px] translate-y-[3px] animate-pulse bg-indigo-400"
            />
          )}
        </p>
      </div>
      <p
        lang={tgt.translator}
        data-testid="segment-translation"
        className={`text-[15px] leading-relaxed break-words transition-colors duration-200 sm:text-base ${
          showPair ? "pt-[22px]" : ""
        } ${stale || interim ? "text-zinc-400 dark:text-zinc-500" : "text-zinc-900 dark:text-zinc-100"}`}
      >
        {translation}
      </p>
    </li>
  );
});

function Dot({ delay }: { delay: string }) {
  return (
    <span
      className="size-1.5 animate-bounce rounded-full bg-zinc-300 dark:bg-zinc-600"
      style={{ animationDelay: delay }}
    />
  );
}
