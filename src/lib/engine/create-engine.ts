import { ChromeTranslatorProvider } from "@/lib/adapters/chrome-translator";
import { getRecognitionCtor, isAndroid, isIOS, WebSpeechSource } from "@/lib/adapters/web-speech";
import { DEMO_PHRASE_BOOK, demoScriptFor } from "./demo-script";
import { FakeTranslatorProvider, ScriptedSpeechSource } from "./fakes";
import { PipelineEngine } from "./pipeline-engine";
import type { EngineState } from "./types";

export interface BrowserCapabilities {
  speech: boolean;
  translator: boolean;
  secureContext: boolean;
  finalOnly: boolean;
  /**
   * Whether to ask the browser about on-device speech on page load. Off in
   * the fake engine: headless Chromium crashes on SpeechRecognition.available().
   */
  probeOnDevice: boolean;
}

export function detectCapabilities(): BrowserCapabilities {
  const chrome = new ChromeTranslatorProvider();
  return {
    speech: getRecognitionCtor() !== null,
    translator: chrome.isSupported(),
    secureContext: typeof window !== "undefined" && window.isSecureContext,
    finalOnly: isIOS(),
    probeOnDevice: true,
  };
}

/**
 * Wires the real browser adapters, with the scripted source for "demo" input.
 * `fake: true` (the `?engine=fake` URL flag) swaps everything for fakes, so
 * Playwright can run the full UI without a microphone or Chrome's models.
 */
export function createBrowserEngine({
  fake = false,
  initial = {},
}: { fake?: boolean; initial?: Partial<EngineState> } = {}) {
  const chrome = new ChromeTranslatorProvider();
  const phraseBookTranslator = new FakeTranslatorProvider({
    phraseBook: DEMO_PHRASE_BOOK,
    delayMs: fake ? 80 : 120,
  });

  return new PipelineEngine(
    {
      createSpeechSource: (mode) => {
        if (fake || mode === "demo") {
          return new ScriptedSpeechSource(demoScriptFor, { startDelayMs: 150 });
        }
        const ctor = getRecognitionCtor();
        if (!ctor) return null;
        return new WebSpeechSource({
          ctor,
          finalOnly: isIOS(),
          continuous: !isAndroid(),
        });
      },
      getTranslatorProvider: (mode) => {
        if (fake) return phraseBookTranslator;
        if (chrome.isSupported()) return chrome;
        // Demo input still reads well in browsers without the Translator API.
        return mode === "demo" ? phraseBookTranslator : null;
      },
      onLatency: (ms, seg) => {
        console.info(`[latency] final → translation: ${ms} ms`, { id: seg.id, text: seg.source });
      },
    },
    initial,
  );
}
