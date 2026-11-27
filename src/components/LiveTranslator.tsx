"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { BrowserCapabilities } from "@/lib/engine/create-engine";
import { hasDemoScript } from "@/lib/engine/demo-script";
import {
  median,
  selectCurrentTranslator,
  selectDisplayStatus,
  selectLatencies,
  type DisplayStatus,
} from "@/lib/engine/reducer";
import type { Engine, EngineState, InputMode, TranslatorState } from "@/lib/engine/types";
import { getLanguage, LANGUAGES } from "@/lib/languages";
import { downloadText, transcriptFileName, transcriptToText } from "@/lib/transcript-export";
import { CheckIcon, CopyIcon, DownloadIcon, MicIcon, StopIcon, SwapIcon, TrashIcon } from "./icons";
import { describeError } from "./messages";
import { PrivacyNotice } from "./PrivacyNotice";
import { TranscriptView } from "./TranscriptView";

interface Props {
  engine: Engine;
  capabilities: BrowserCapabilities;
}

export function LiveTranslator({ engine, capabilities }: Props) {
  const state = useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot);
  const [announce, setAnnounce] = useState(false);
  const online = useOnline();

  const active = state.status === "starting" || state.status === "listening" || state.status === "stopping";
  const displayStatus = selectDisplayStatus(state);
  const translator = selectCurrentTranslator(state);
  const segments = state.transcript.segments;
  const speechAvailable = state.inputMode === "demo" || capabilities.speech;
  const canTranslate =
    getLanguage(state.sourceLang).translator === getLanguage(state.targetLang).translator ||
    !translator ||
    translator.state === "ready" ||
    translator.state === "downloading" ||
    translator.state === "checking";

  return (
    <div className="flex h-dvh flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="border-b border-zinc-200 bg-white/80 px-4 py-3 backdrop-blur sm:px-6 dark:border-zinc-800 dark:bg-zinc-900/80">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-lg bg-indigo-600 text-white">
              <MicIcon width={16} height={16} />
            </span>
            <div>
              <h1 className="text-base leading-tight font-semibold">Live Translator</h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Speak, and read the translation while you talk.
              </p>
            </div>
          </div>
          <nav className="flex gap-4 text-sm text-zinc-600 dark:text-zinc-400">
            <a className="hover:text-zinc-900 dark:hover:text-zinc-100" href="#privacy">
              Privacy
            </a>
            <Link className="hover:text-zinc-900 dark:hover:text-zinc-100" href="/diagnostics">
              Diagnostics
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-3 px-4 py-4 sm:px-6">
        <Toolbar
          engine={engine}
          state={state}
          active={active}
          displayStatus={displayStatus}
          announce={announce}
          setAnnounce={setAnnounce}
          speechAvailable={speechAvailable}
        />

        <Notices
          engine={engine}
          state={state}
          translator={translator}
          capabilities={capabilities}
          online={online}
        />

        <TranscriptView
          segments={segments}
          sourceLang={state.sourceLang}
          targetLang={state.targetLang}
          canTranslate={canTranslate}
          empty={<EmptyState state={state} speechAvailable={speechAvailable} engine={engine} />}
        />

        <LatencyLine state={state} />

        <PrivacyNotice
          inputMode={state.inputMode}
          audioPath={state.audioPath}
          translatorKind={
            state.translatorKind ??
            (capabilities.translator ? "chrome" : state.inputMode === "demo" ? "fake" : null)
          }
          sourceLang={state.sourceLang}
          speechSupported={capabilities.speech}
          probeOnDevice={capabilities.probeOnDevice}
          active={active}
        />
      </main>

      <Announcer enabled={announce} state={state} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Toolbar                                                             */
/* ------------------------------------------------------------------ */

function Toolbar({
  engine,
  state,
  active,
  displayStatus,
  announce,
  setAnnounce,
  speechAvailable,
}: {
  engine: Engine;
  state: EngineState;
  active: boolean;
  displayStatus: DisplayStatus;
  announce: boolean;
  setAnnounce: (v: boolean) => void;
  speechAvailable: boolean;
}) {
  const sourceId = useId();
  const targetId = useId();
  const announceId = useId();
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const segments = state.transcript.segments;
  const hasText = segments.length > 0;
  const listening = state.status === "listening" || state.status === "starting";

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(transcriptToText(segments));
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-3 shadow-sm sm:p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void (listening ? engine.stop() : engine.start())}
          disabled={state.status === "stopping" || (!listening && !speechAvailable)}
          className={`inline-flex h-11 min-w-32 items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold text-white shadow-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${
            listening
              ? "bg-rose-600 hover:bg-rose-500 focus-visible:outline-rose-500"
              : "bg-indigo-600 hover:bg-indigo-500 focus-visible:outline-indigo-500"
          }`}
        >
          {listening ? <StopIcon /> : <MicIcon />}
          {listening ? "Stop" : "Start"}
        </button>

        <StatusPill status={displayStatus} mode={state.inputMode} />

        <div className="ml-auto">
          <InputModeSwitch
            mode={state.inputMode}
            disabled={active}
            onChange={(m) => engine.setInputMode(m)}
            sourceLang={state.sourceLang}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
        <div className="flex min-w-0 flex-1 items-end gap-2 sm:flex-none">
          <LanguageSelect
            id={sourceId}
            label="I speak"
            value={state.sourceLang}
            onChange={(v) => void engine.setSourceLang(v)}
          />
          <button
            type="button"
            onClick={() => void engine.swap()}
            aria-label="Swap languages"
            title="Swap languages"
            className="mb-0.5 grid size-10 shrink-0 place-items-center rounded-lg border border-zinc-300 text-zinc-700 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <SwapIcon />
          </button>
          <LanguageSelect
            id={targetId}
            label="Translate to"
            value={state.targetLang}
            onChange={(v) => void engine.setTargetLang(v)}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <label
            htmlFor={announceId}
            className="mr-1 inline-flex cursor-pointer items-center gap-2 text-sm text-zinc-600 select-none dark:text-zinc-400"
          >
            <input
              id={announceId}
              type="checkbox"
              checked={announce}
              onChange={(e) => setAnnounce(e.target.checked)}
              className="size-4 accent-indigo-600"
            />
            Announce translations
          </label>
          <ToolButton onClick={copy} disabled={!hasText} label={copied ? "Copied" : "Copy"}>
            {copied ? <CheckIcon /> : <CopyIcon />}
          </ToolButton>
          <ToolButton
            onClick={() => downloadText(transcriptToText(segments), transcriptFileName())}
            disabled={!hasText}
            label="Download"
          >
            <DownloadIcon />
          </ToolButton>
          <ToolButton onClick={() => engine.clear()} disabled={!hasText} label="Clear">
            <TrashIcon />
          </ToolButton>
        </div>
      </div>
    </div>
  );
}

function ToolButton({
  onClick,
  disabled,
  label,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-300 px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
    >
      {children}
      {label}
    </button>
  );
}

function LanguageSelect({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-none">
      <label htmlFor={id} className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full min-w-0 rounded-lg border border-zinc-300 bg-white px-2.5 text-sm text-zinc-900 focus-visible:outline-2 focus-visible:outline-indigo-500 sm:w-52 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
      >
        {LANGUAGES.map((l) => (
          <option key={l.id} value={l.id}>
            {l.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function InputModeSwitch({
  mode,
  disabled,
  onChange,
  sourceLang,
}: {
  mode: InputMode;
  disabled: boolean;
  onChange: (m: InputMode) => void;
  sourceLang: string;
}) {
  const options: { value: InputMode; label: string }[] = [
    { value: "mic", label: "Microphone" },
    { value: "demo", label: "Demo script" },
  ];
  return (
    <fieldset className="flex items-center gap-2" disabled={disabled}>
      <legend className="sr-only">Input</legend>
      <div className="inline-flex rounded-lg border border-zinc-300 p-0.5 dark:border-zinc-700">
        {options.map((o) => (
          <label
            key={o.value}
            className={`cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-indigo-500 ${
              mode === o.value
                ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            } ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
          >
            <input
              type="radio"
              name="input-mode"
              value={o.value}
              checked={mode === o.value}
              onChange={() => onChange(o.value)}
              className="sr-only"
            />
            {o.label}
          </label>
        ))}
      </div>
      {mode === "demo" && !hasDemoScript(sourceLang) && (
        <span className="hidden text-xs text-zinc-500 lg:inline">Script plays in English</span>
      )}
    </fieldset>
  );
}

/* ------------------------------------------------------------------ */
/* Status                                                              */
/* ------------------------------------------------------------------ */

const STATUS_STYLE: Record<DisplayStatus, { label: string; dot: string }> = {
  idle: { label: "Ready", dot: "bg-zinc-400" },
  starting: { label: "Starting…", dot: "bg-amber-500 animate-pulse" },
  listening: { label: "Listening", dot: "bg-emerald-500 animate-pulse" },
  translating: { label: "Listening", dot: "bg-emerald-500 animate-pulse" },
  stopping: { label: "Stopping…", dot: "bg-amber-500" },
  error: { label: "Error", dot: "bg-rose-500" },
};

function StatusPill({ status, mode }: { status: DisplayStatus; mode: InputMode }) {
  const s = STATUS_STYLE[status];
  const label = status === "starting" && mode === "mic" ? "Waiting for microphone…" : s.label;
  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-zinc-200 px-3 py-1.5 text-sm dark:border-zinc-700">
      <span className={`size-2.5 rounded-full ${s.dot}`} aria-hidden="true" />
      {/* Only the main state is announced; "translating" flips too often. */}
      <span role="status" data-testid="status">
        {label}
      </span>
      <span
        aria-hidden="true"
        className={`text-xs text-indigo-600 transition-opacity duration-300 dark:text-indigo-400 ${
          status === "translating" ? "opacity-100" : "opacity-0"
        }`}
      >
        translating…
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Notices                                                             */
/* ------------------------------------------------------------------ */

function Notices({
  engine,
  state,
  translator,
  capabilities,
  online,
}: {
  engine: Engine;
  state: EngineState;
  translator: TranslatorState | null;
  capabilities: BrowserCapabilities;
  online: boolean;
}) {
  const items: React.ReactNode[] = [];
  const src = getLanguage(state.sourceLang);
  const tgt = getLanguage(state.targetLang);

  if (state.error) {
    const { title, body } = describeError(state.error, state.sourceLang);
    items.push(
      <Banner key="error" tone="error" role="alert" title={title}>
        <p>{body}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {state.error.code === "unsupported-browser" ? (
            <BannerButton
              onClick={() => {
                engine.setInputMode("demo");
              }}
            >
              Use the demo script
            </BannerButton>
          ) : (
            <BannerButton onClick={() => void engine.start()}>Try again</BannerButton>
          )}
          <BannerButton subtle onClick={() => engine.dismissError()}>
            Dismiss
          </BannerButton>
        </div>
      </Banner>,
    );
  }

  if (state.notice) {
    items.push(<Banner key="notice" tone="warn" role="status" title={state.notice} />);
  }

  if (!online && state.inputMode === "mic" && state.audioPath !== "on-device") {
    items.push(
      <Banner key="offline" tone="warn" title="You're offline">
        <p>
          Speech recognition in this browser needs the internet unless on-device recognition is installed.
        </p>
      </Banner>,
    );
  }

  if (translator) {
    const pair = `${src.english} → ${tgt.english}`;
    switch (translator.state) {
      case "downloading":
        items.push(
          <Banner key="tr" tone="info" title={`Downloading the ${pair} language pack`}>
            <p>
              This happens once. Your speech is shown meanwhile and translated as soon as it&apos;s ready.
            </p>
            <ProgressBar value={translator.progress} label={`${pair} download`} />
          </Banner>,
        );
        break;
      case "needs-activation":
        items.push(
          <Banner key="tr" tone="info" title={`The ${pair} language pack needs a click to download`}>
            <div className="mt-2">
              <BannerButton onClick={() => void engine.prepareTranslator()}>
                Download language pack
              </BannerButton>
            </div>
          </Banner>,
        );
        break;
      case "unavailable":
        items.push(
          <Banner key="tr" tone="warn" title={`Chrome can't translate ${pair} on this device`}>
            <p>You&apos;ll still see what was heard. Try another target language.</p>
          </Banner>,
        );
        break;
      case "unsupported":
        if (state.inputMode === "mic" && capabilities.speech) {
          items.push(
            <Banner key="tr" tone="warn" title="This browser has no built-in translator">
              <p>
                Chrome&apos;s Translator API works in desktop Chrome 138 or later. Here you&apos;ll get the
                transcript without a translation.
              </p>
            </Banner>,
          );
        }
        break;
      case "error":
        items.push(
          <Banner key="tr" tone="error" title={`The ${pair} translator failed to load`}>
            <p>{translator.message}</p>
            <div className="mt-2">
              <BannerButton onClick={() => void engine.prepareTranslator()}>Try again</BannerButton>
            </div>
          </Banner>,
        );
        break;
    }
  }

  if (state.status === "listening" && !state.supportsInterim) {
    items.push(
      <Banner key="final-only" tone="info" title="Showing finished sentences only">
        <p>This browser&apos;s live results are unreliable, so each sentence appears when you pause.</p>
      </Banner>,
    );
  }

  if (items.length === 0) return null;
  return <div className="flex flex-col gap-2">{items}</div>;
}

const TONES = {
  error:
    "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-100",
  warn: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100",
  info: "border-indigo-200 bg-indigo-50 text-indigo-950 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-100",
};

function Banner({
  tone,
  title,
  role,
  children,
}: {
  tone: keyof typeof TONES;
  title: string;
  role?: "alert" | "status";
  children?: React.ReactNode;
}) {
  return (
    <div role={role} className={`rounded-xl border px-4 py-3 text-sm ${TONES[tone]}`}>
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-0.5 opacity-90">{children}</div>}
    </div>
  );
}

function BannerButton({
  onClick,
  subtle,
  children,
}: {
  onClick: () => void;
  subtle?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-current ${
        subtle
          ? "hover:bg-black/5 dark:hover:bg-white/10"
          : "bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
      }`}
    >
      {children}
    </button>
  );
}

function ProgressBar({ value, label }: { value: number | null; label: string }) {
  const pct = value === null ? null : Math.round(value * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct ?? undefined}
      className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-indigo-200/70 dark:bg-indigo-900/70"
    >
      <div
        className={`h-full rounded-full bg-indigo-600 transition-[width] duration-300 dark:bg-indigo-400 ${
          pct === null ? "w-1/3 animate-pulse" : ""
        }`}
        style={pct === null ? undefined : { width: `${pct}%` }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Empty state, latency, announcer                                     */
/* ------------------------------------------------------------------ */

function EmptyState({
  state,
  speechAvailable,
  engine,
}: {
  state: EngineState;
  speechAvailable: boolean;
  engine: Engine;
}) {
  const src = getLanguage(state.sourceLang);
  if (!speechAvailable) {
    return (
      <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-base font-medium">Speech recognition isn&apos;t available in this browser</p>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          The free on-device mode needs desktop Chrome (138+) for speech and translation. Firefox doesn&apos;t
          support speech recognition, and Safari has no built-in translator.
        </p>
        <button
          type="button"
          onClick={() => engine.setInputMode("demo")}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
        >
          Play the demo script
        </button>
      </div>
    );
  }
  const listening = state.status === "listening";
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-zinc-500 dark:text-zinc-400">
      {listening ? (
        <p className="text-base">Listening… start speaking in {src.english}.</p>
      ) : state.inputMode === "demo" ? (
        <p className="text-base">Press Start to play a short scripted conversation.</p>
      ) : (
        <>
          <p className="text-base text-zinc-700 dark:text-zinc-300">
            Press Start and speak in {src.english}.
          </p>
          <p className="max-w-md text-sm">
            What you say appears on the left while you talk. The translation follows on the right, one row per
            sentence.
          </p>
        </>
      )}
    </div>
  );
}

function LatencyLine({ state }: { state: EngineState }) {
  const latencies = selectLatencies(state);
  if (latencies.length === 0) return null;
  const last = latencies.at(-1)!;
  const med = median(latencies);
  return (
    <p className="px-1 text-xs text-zinc-500 tabular-nums dark:text-zinc-400" data-testid="latency">
      End of sentence → final translation: last {last} ms · median {med} ms · {latencies.length}{" "}
      {latencies.length === 1 ? "sentence" : "sentences"}
    </p>
  );
}

/** Announces each finished translation to screen readers, when enabled. */
function Announcer({ enabled, state }: { enabled: boolean; state: EngineState }) {
  let message = "";
  if (enabled) {
    const segs = state.transcript.segments;
    for (let i = segs.length - 1; i >= 0; i--) {
      const s = segs[i];
      if (s.status === "final" && s.translation && s.translationRev === s.rev) {
        message = s.translation;
        break;
      }
    }
  }
  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only" data-testid="announcer">
      {message}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

function useOnline() {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}
