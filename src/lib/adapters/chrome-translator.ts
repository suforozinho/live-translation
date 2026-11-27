import type { Translator, TranslatorAvailability, TranslatorProvider } from "@/lib/engine/types";
import { withTimeout } from "@/lib/with-timeout";

const AVAILABILITY_TIMEOUT_MS = 10_000;

/* Typings for Chrome's built-in Translator API (Chrome 138+, desktop). */

interface ChromeDownloadProgressEvent extends Event {
  /** 0 to 1. */
  readonly loaded: number;
}
interface ChromeCreateMonitor {
  addEventListener(type: "downloadprogress", listener: (e: ChromeDownloadProgressEvent) => void): void;
}
interface ChromeTranslatorOptions {
  sourceLanguage: string;
  targetLanguage: string;
}
interface ChromeTranslator {
  translate(input: string, options?: { signal?: AbortSignal }): Promise<string>;
  destroy(): void;
}
export interface ChromeTranslatorStatic {
  availability(options: ChromeTranslatorOptions): Promise<TranslatorAvailability>;
  create(
    options: ChromeTranslatorOptions & {
      monitor?: (m: ChromeCreateMonitor) => void;
      signal?: AbortSignal;
    },
  ): Promise<ChromeTranslator>;
}

export function getChromeTranslator(): ChromeTranslatorStatic | null {
  if (typeof self === "undefined" || !("Translator" in self)) return null;
  return (self as unknown as { Translator: ChromeTranslatorStatic }).Translator;
}

/**
 * Chrome's on-device translator. Language packs download on first use
 * (progress is reported), which needs a recent click, so the engine creates
 * translators from the Start button and the language pickers.
 */
export class ChromeTranslatorProvider implements TranslatorProvider {
  readonly kind = "chrome" as const;

  constructor(private readonly api: ChromeTranslatorStatic | null = getChromeTranslator()) {}

  isSupported(): boolean {
    return this.api !== null;
  }

  async availability(source: string, target: string): Promise<TranslatorAvailability> {
    if (!this.api) return "unavailable";
    return withTimeout(
      this.api.availability({ sourceLanguage: source, targetLanguage: target }),
      AVAILABILITY_TIMEOUT_MS,
      "Chrome's Translator",
    );
  }

  async create(
    source: string,
    target: string,
    options: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
  ): Promise<Translator> {
    if (!this.api) throw new Error("Translator API not available");
    const translator = await this.api.create({
      sourceLanguage: source,
      targetLanguage: target,
      signal: options.signal,
      monitor: (m) => {
        m.addEventListener("downloadprogress", (e) => options.onProgress?.(e.loaded));
      },
    });
    return {
      translate: (text, o) => translator.translate(text, { signal: o?.signal }),
      destroy: () => translator.destroy(),
    };
  }
}
