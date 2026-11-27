import type { Language } from "@/lib/languages";
import type { AudioPath, EngineError, SpeechHandlers, SpeechSource } from "@/lib/engine/types";
import { checkMicrophone } from "./microphone";

/* Minimal typings: the Web Speech API isn't fully in lib.dom, and Chrome
   still ships it under the webkit prefix. */

interface RecognitionAlternative {
  readonly transcript: string;
}
interface RecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: RecognitionAlternative;
}
interface RecognitionResultList {
  readonly length: number;
  readonly [index: number]: RecognitionResult;
}
export interface RecognitionResultEvent {
  readonly resultIndex: number;
  readonly results: RecognitionResultList;
}
export interface RecognitionErrorEvent {
  readonly error: string;
  readonly message?: string;
}

export interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  /** Chrome: keep audio on the device. Must be set before start(). */
  processLocally?: boolean;
  onstart: (() => void) | null;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type OnDeviceAvailability = "available" | "downloadable" | "downloading" | "unavailable";

export interface RecognitionCtor {
  new (): RecognitionLike;
  available?(options: { langs: string[]; processLocally?: boolean }): Promise<OnDeviceAvailability>;
  install?(options: { langs: string[] }): Promise<boolean>;
}

export function getRecognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** iOS Safari reports interim results unreliably, so we only use finals there. */
export function isIOS(nav: Navigator | undefined = globalThis.navigator): boolean {
  if (!nav) return false;
  return /iP(hone|ad|od)/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
}

/** Chrome for Android doesn't support continuous mode; the restart loop covers it. */
export function isAndroid(nav: Navigator | undefined = globalThis.navigator): boolean {
  return !!nav && /Android/.test(nav.userAgent);
}

export async function onDeviceSpeechStatus(
  language: Language,
  ctor: RecognitionCtor | null = getRecognitionCtor(),
): Promise<OnDeviceAvailability | "unsupported"> {
  if (!ctor?.available) return "unsupported";
  try {
    return await ctor.available({ langs: [language.speech], processLocally: true });
  } catch {
    return "unsupported";
  }
}

/** Downloads the on-device speech model. Must be called from a click. */
export async function installOnDeviceSpeech(
  language: Language,
  ctor: RecognitionCtor | null = getRecognitionCtor(),
): Promise<boolean> {
  if (!ctor?.install) return false;
  return ctor.install({ langs: [language.speech] });
}

export interface WebSpeechOptions {
  ctor: RecognitionCtor;
  checkMic?: () => Promise<void>;
  finalOnly?: boolean;
  continuous?: boolean;
  /** Use on-device recognition when the browser has it installed. */
  preferOnDevice?: boolean;
  restartDelayMs?: number;
  stopTimeoutMs?: number;
  maxNetworkRetries?: number;
  now?: () => number;
}

const RECONNECTING = "Lost the connection to the speech service. Reconnecting…";

/**
 * Speech source backed by the browser's Web Speech API.
 *
 * Browsers end recognition sessions on their own (after silence, after a
 * time limit, or after every sentence on Android). While the user is still
 * "listening" this adapter opens a new session each time, so to the engine
 * it looks like one continuous stream.
 */
export class WebSpeechSource implements SpeechSource {
  readonly supportsInterim: boolean;
  audioPath: AudioPath = "browser-service";

  private rec: RecognitionLike | null = null;
  private handlers: SpeechHandlers | null = null;
  private language: Language | null = null;
  private useOnDevice = false;
  private wanted = false;
  private stopped = false;
  private pendingInterim = "";
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private lastError: string | null = null;
  private networkFailures = 0;
  private gotResult = false;
  private emptyEnds: number[] = [];
  private noticeShown = false;
  private startWaiter: { resolve(): void; reject(e: EngineError): void } | null = null;
  private endWaiter: (() => void) | null = null;

  constructor(private readonly opts: WebSpeechOptions) {
    this.supportsInterim = !opts.finalOnly;
  }

  private get now() {
    return this.opts.now ?? Date.now;
  }

  async start(language: Language, handlers: SpeechHandlers): Promise<void> {
    this.language = language;
    this.handlers = handlers;
    this.stopped = false;
    await (this.opts.checkMic ?? checkMicrophone)();
    if (this.stopped) return;

    if (this.opts.preferOnDevice !== false) {
      const status = await onDeviceSpeechStatus(language, this.opts.ctor);
      this.useOnDevice = status === "available";
    }
    this.audioPath = this.useOnDevice ? "on-device" : "browser-service";
    if (this.stopped) return;

    this.wanted = true;
    await new Promise<void>((resolve, reject) => {
      this.startWaiter = { resolve, reject };
      this.openSession();
    });
  }

  private openSession() {
    this.restartTimer = null;
    if (!this.wanted || !this.language) return;
    const rec = new this.opts.ctor();
    rec.lang = this.language.speech;
    rec.continuous = this.opts.continuous ?? true;
    rec.interimResults = !this.opts.finalOnly;
    rec.maxAlternatives = 1;
    if (this.useOnDevice) rec.processLocally = true;
    rec.onstart = () => {
      this.startWaiter?.resolve();
      this.startWaiter = null;
    };
    rec.onresult = (e) => this.onResult(e);
    rec.onerror = (e) => this.onError(e);
    rec.onend = () => this.onEnd(rec);
    this.rec = rec;
    this.gotResult = false;
    this.lastError = null;
    try {
      rec.start();
    } catch (err) {
      this.fail({ code: "speech-failed", detail: err instanceof Error ? err.message : String(err) });
    }
  }

  private emit(kind: "interim" | "final", text: string) {
    this.handlers?.onEvent({ kind, text, at: this.now() });
  }

  private onResult(e: RecognitionResultEvent) {
    this.gotResult = true;
    this.networkFailures = 0;
    this.emptyEnds = [];
    if (this.noticeShown) {
      this.noticeShown = false;
      this.handlers?.onNotice(null);
    }
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const result = e.results[i];
      const text = result[0]?.transcript ?? "";
      if (result.isFinal) {
        this.pendingInterim = "";
        this.emit("final", text);
      } else {
        interim += text;
      }
    }
    if (interim.trim()) {
      this.pendingInterim = interim;
      this.emit("interim", interim);
    }
  }

  private onError(e: RecognitionErrorEvent) {
    this.lastError = e.error;
    switch (e.error) {
      case "no-speech":
      case "aborted":
        return; // "end" follows and we restart
      case "network":
        this.networkFailures++;
        return; // retried with backoff in onEnd
      case "not-allowed":
        return this.fail({ code: "mic-denied" });
      case "audio-capture":
        return this.fail({ code: "mic-not-found" });
      case "service-not-allowed":
        return this.fail({ code: "service-not-allowed" });
      case "language-not-supported":
        return this.fail({ code: "language-not-supported", detail: this.language?.speech });
      default:
        return this.fail({ code: "speech-failed", detail: e.message || e.error });
    }
  }

  private onEnd(rec: RecognitionLike) {
    if (rec !== this.rec) return;
    this.rec = null;
    // The session ended mid-sentence: keep what it heard.
    if (this.pendingInterim) {
      const text = this.pendingInterim;
      this.pendingInterim = "";
      this.emit("final", text);
    }
    if (!this.wanted) {
      this.endWaiter?.();
      this.endWaiter = null;
      return;
    }

    let delay = this.opts.restartDelayMs ?? 250;
    if (this.lastError === "network") {
      if (this.networkFailures > (this.opts.maxNetworkRetries ?? 3)) {
        return this.fail({ code: "network" });
      }
      this.noticeShown = true;
      this.handlers?.onNotice(RECONNECTING);
      delay = 1000 * 2 ** (this.networkFailures - 1);
    } else if (!this.gotResult && this.lastError !== "no-speech") {
      // Guard against a loop where every session dies straight away.
      const now = this.now();
      this.emptyEnds = [...this.emptyEnds.filter((t) => now - t < 10_000), now];
      if (this.emptyEnds.length >= 6) {
        return this.fail({ code: "speech-failed", detail: "Speech recognition keeps stopping." });
      }
    }
    this.restartTimer = setTimeout(() => this.openSession(), delay);
  }

  private fail(error: EngineError) {
    this.wanted = false;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const rec = this.rec;
    this.rec = null;
    if (rec) {
      rec.onend = rec.onresult = rec.onerror = rec.onstart = null;
      try {
        rec.abort();
      } catch {}
    }
    if (this.startWaiter) {
      this.startWaiter.reject(error);
      this.startWaiter = null;
    } else {
      this.handlers?.onError(error);
    }
    this.handlers = null;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.wanted = false;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this.startWaiter?.resolve();
    this.startWaiter = null;
    const rec = this.rec;
    if (rec) {
      // stop() lets the recogniser deliver its last final result, then "end".
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          try {
            rec.abort();
          } catch {}
          resolve();
        }, this.opts.stopTimeoutMs ?? 1500);
        this.endWaiter = () => {
          clearTimeout(timeout);
          resolve();
        };
        try {
          rec.stop();
        } catch {
          this.endWaiter();
        }
      });
      rec.onend = rec.onresult = rec.onerror = rec.onstart = null;
      this.rec = null;
    }
    if (this.pendingInterim) {
      const text = this.pendingInterim;
      this.pendingInterim = "";
      this.emit("final", text);
    }
    this.handlers = null;
  }
}
