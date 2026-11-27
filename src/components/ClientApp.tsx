"use client";

import { useEffect, useState } from "react";
import { createBrowserEngine, detectCapabilities } from "@/lib/engine/create-engine";
import type { InputMode } from "@/lib/engine/types";
import { DEFAULT_SOURCE, DEFAULT_TARGET, isLanguageId } from "@/lib/languages";
import { LiveTranslator } from "./LiveTranslator";

const PREFS_KEY = "live-translator:prefs";

interface Prefs {
  sourceLang: string;
  targetLang: string;
  inputMode: InputMode;
}

function loadPrefs(): Partial<Prefs> {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Record<string, unknown>;
    const prefs: Partial<Prefs> = {};
    if (isLanguageId(raw.sourceLang)) prefs.sourceLang = raw.sourceLang;
    if (isLanguageId(raw.targetLang)) prefs.targetLang = raw.targetLang;
    if (raw.inputMode === "mic" || raw.inputMode === "demo") prefs.inputMode = raw.inputMode;
    if (prefs.sourceLang && prefs.sourceLang === prefs.targetLang) return {};
    return prefs;
  } catch {
    return {};
  }
}

function savePrefs(prefs: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Storage can be blocked (private mode); the app works without it.
  }
}

/** Browser-only: builds the engine from the real adapters. */
export default function ClientApp() {
  const [{ engine, capabilities }] = useState(() => {
    const fake = new URLSearchParams(window.location.search).get("engine") === "fake";
    const prefs = fake ? {} : loadPrefs();
    const caps = detectCapabilities();
    return {
      engine: createBrowserEngine({
        fake,
        initial: {
          sourceLang: prefs.sourceLang ?? DEFAULT_SOURCE,
          targetLang: prefs.targetLang ?? DEFAULT_TARGET,
          inputMode: prefs.inputMode ?? "mic",
        },
      }),
      capabilities: fake
        ? { ...caps, speech: true, translator: true, finalOnly: false, probeOnDevice: false }
        : caps,
    };
  });

  useEffect(() => {
    let last = "";
    const unsubscribe = engine.subscribe(() => {
      const { sourceLang, targetLang, inputMode } = engine.getSnapshot();
      const key = `${sourceLang}|${targetLang}|${inputMode}`;
      if (key === last) return;
      last = key;
      savePrefs({ sourceLang, targetLang, inputMode });
    });
    return () => {
      unsubscribe();
      // Releases the microphone if the page goes away mid-session.
      engine.teardown();
    };
  }, [engine]);

  return <LiveTranslator engine={engine} capabilities={capabilities} />;
}
