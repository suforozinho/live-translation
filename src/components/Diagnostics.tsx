"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { getChromeTranslator } from "@/lib/adapters/chrome-translator";
import { getRecognitionCtor, onDeviceSpeechStatus } from "@/lib/adapters/web-speech";
import { LANGUAGES } from "@/lib/languages";
import { TimeoutError, withTimeout } from "@/lib/with-timeout";

type Row = { id: string; label: string; translator: string; speech: string };

/**
 * Checks what this browser supports: speech recognition, on-device speech
 * per language, and Chrome's Translator for each pair from one source.
 * Used for the Stage 0 spike (docs/spike.md) and for support questions.
 */
const CHECK_TIMEOUT_MS = 5_000;

async function settle(promise: Promise<string>, what: string): Promise<string> {
  try {
    return await withTimeout(promise, CHECK_TIMEOUT_MS, what);
  } catch (e) {
    return e instanceof TimeoutError ? "timed out" : `error: ${e instanceof Error ? e.message : String(e)}`;
  }
}

async function checkAll(source: string): Promise<Row[]> {
  const api = getChromeTranslator();
  const from = LANGUAGES.find((l) => l.id === source)!;
  return Promise.all(
    LANGUAGES.map(async (l): Promise<Row> => {
      let translator = "no API";
      if (l.id === source) translator = "—";
      else if (api) {
        translator = await settle(
          api.availability({ sourceLanguage: from.translator, targetLanguage: l.translator }),
          "Translator",
        );
      }
      const speech = await settle(onDeviceSpeechStatus(l), "Speech");
      return { id: l.id, label: `${l.label} (${l.speech} / ${l.translator})`, translator, speech };
    }),
  );
}

/**
 * Checks what this browser supports: speech recognition, on-device speech
 * per language, and Chrome's Translator for each pair from one source.
 * Used for the Stage 0 spike (docs/spike.md) and for support questions.
 *
 * The per-language checks run on a click, not on load: they call browser AI
 * APIs that can hang, or crash the tab in headless Chromium.
 */
export default function Diagnostics() {
  const [source, setSource] = useState("en");
  const [rows, setRows] = useState<Row[] | "idle" | "checking">("idle");
  const hasSpeech = typeof window !== "undefined" && getRecognitionCtor() !== null;
  const hasTranslator = typeof window !== "undefined" && getChromeTranslator() !== null;
  const run = useRef(0);

  async function runChecks() {
    const id = ++run.current;
    setRows("checking");
    const result = await checkAll(source);
    if (id === run.current) setRows(result);
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 text-zinc-900 dark:text-zinc-100">
      <Link href="/" className="text-sm text-indigo-600 hover:underline dark:text-indigo-400">
        ← Back to the app
      </Link>
      <h1 className="mt-3 text-2xl font-semibold">Browser diagnostics</h1>
      <ul className="mt-4 space-y-1 text-sm">
        <li>
          Speech recognition (Web Speech API): <strong>{hasSpeech ? "yes" : "no"}</strong>
        </li>
        <li>
          Chrome Translator API: <strong>{hasTranslator ? "yes" : "no"}</strong>
        </li>
        <li>
          Secure context:{" "}
          <strong>{typeof window !== "undefined" && window.isSecureContext ? "yes" : "no"}</strong>
        </li>
        <li className="break-all text-zinc-500">
          User agent: {typeof navigator !== "undefined" ? navigator.userAgent : ""}
        </li>
      </ul>

      <div className="mt-6 flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor="diag-source">Translate from</label>
        <select
          id="diag-source"
          value={source}
          onChange={(e) => {
            run.current++;
            setRows("idle");
            setSource(e.target.value);
          }}
          className="rounded-lg border border-zinc-300 bg-white px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
        >
          {LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void runChecks()}
          disabled={rows === "checking"}
          className="ml-2 rounded-lg bg-indigo-600 px-3 py-1 font-medium text-white hover:bg-indigo-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 disabled:opacity-60"
        >
          {rows === "checking" ? "Checking…" : "Run checks"}
        </button>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-zinc-100 text-xs text-zinc-600 uppercase dark:bg-zinc-900 dark:text-zinc-400">
            <tr>
              <th className="px-3 py-2">Language (speech / translator code)</th>
              <th className="px-3 py-2">Translator availability</th>
              <th className="px-3 py-2">On-device speech</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {typeof rows === "string" ? (
              <tr>
                <td className="px-3 py-3 text-zinc-500" colSpan={3}>
                  {rows === "checking"
                    ? "Checking…"
                    : "Press “Run checks” to ask this browser about each language."}
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2">{r.label}</td>
                  <td className="px-3 py-2 font-mono text-xs">{r.translator}</td>
                  <td className="px-3 py-2 font-mono text-xs">{r.speech}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-zinc-500">
        Chrome reports a pair as &quot;downloadable&quot; until this site creates a translator for it, even if
        the pack is already on the device. The same applies to on-device speech until it is installed for this
        site.
      </p>
    </main>
  );
}
