"use client";

import { useEffect, useState } from "react";
import {
  installOnDeviceSpeech,
  onDeviceSpeechStatus,
  type OnDeviceAvailability,
} from "@/lib/adapters/web-speech";
import type { AudioPath, InputMode, TranslatorProvider } from "@/lib/engine/types";
import { getLanguage } from "@/lib/languages";
import { ShieldIcon } from "./icons";

interface Props {
  inputMode: InputMode;
  /** Known while listening; otherwise we describe what will happen. */
  audioPath: AudioPath | null;
  translatorKind: TranslatorProvider["kind"] | null;
  sourceLang: string;
  speechSupported: boolean;
  /** False in the fake engine, which must not touch the real speech APIs. */
  probeOnDevice: boolean;
  active: boolean;
}

function speechVendor(): string {
  if (typeof navigator === "undefined") return "the browser maker";
  if (/Edg\//.test(navigator.userAgent)) return "Microsoft";
  if (/Chrome\//.test(navigator.userAgent)) return "Google";
  if (/Safari\//.test(navigator.userAgent)) return "Apple";
  return "the browser maker";
}

export function PrivacyNotice({
  inputMode,
  audioPath,
  translatorKind,
  sourceLang,
  speechSupported,
  probeOnDevice,
  active,
}: Props) {
  const [onDevice, setOnDevice] = useState<{
    lang: string;
    status: OnDeviceAvailability | "unsupported";
  } | null>(null);
  const [installing, setInstalling] = useState(false);
  const lang = getLanguage(sourceLang);

  useEffect(() => {
    if (inputMode !== "mic" || !speechSupported || !probeOnDevice) return;
    let cancelled = false;
    void onDeviceSpeechStatus(lang).then((status) => {
      if (!cancelled) setOnDevice({ lang: lang.id, status });
    });
    return () => {
      cancelled = true;
    };
  }, [inputMode, speechSupported, probeOnDevice, lang]);

  const deviceStatus = onDevice?.lang === lang.id ? onDevice.status : null;

  async function install() {
    setInstalling(true);
    try {
      const ok = await installOnDeviceSpeech(lang);
      setOnDevice({ lang: lang.id, status: ok ? "available" : "unavailable" });
    } catch {
      setOnDevice({ lang: lang.id, status: "unavailable" });
    } finally {
      setInstalling(false);
    }
  }

  const willBeLocal = audioPath ? audioPath === "on-device" : deviceStatus === "available";

  let audio: string;
  if (inputMode === "demo") {
    audio = "Demo mode doesn't use the microphone. It plays a prepared script.";
  } else if (!speechSupported) {
    audio = "This browser can't capture speech, so no audio is recorded.";
  } else if (willBeLocal) {
    audio = `Your voice is turned into text on this device by the browser's on-device speech model. Audio doesn't leave your computer.`;
  } else {
    audio = `Your browser sends the microphone audio to ${speechVendor()}'s speech service to turn it into text. That's how the Web Speech API works unless on-device recognition is installed.`;
  }

  let text: string;
  if (translatorKind === "chrome") {
    text = "Translation runs on this device with Chrome's built-in Translator. The text isn't sent anywhere.";
  } else if (translatorKind === "fake") {
    text = "Demo translations come from a small phrase book inside the page.";
  } else {
    text = "This browser has no built-in translator, so nothing is translated or sent.";
  }

  const canInstall =
    inputMode === "mic" &&
    !active &&
    !willBeLocal &&
    (deviceStatus === "downloadable" || deviceStatus === "downloading");

  return (
    <section
      id="privacy"
      aria-labelledby="privacy-title"
      className="rounded-2xl border border-zinc-200 bg-white/60 p-4 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400"
    >
      <h2
        id="privacy-title"
        className="mb-2 flex items-center gap-2 font-medium text-zinc-900 dark:text-zinc-100"
      >
        <ShieldIcon width={16} height={16} />
        Where your audio and text go
      </h2>
      <ul className="space-y-1.5">
        <li>
          <span className="font-medium text-zinc-800 dark:text-zinc-200">Audio: </span>
          {audio}
        </li>
        <li>
          <span className="font-medium text-zinc-800 dark:text-zinc-200">Translation: </span>
          {text}
        </li>
        <li>
          <span className="font-medium text-zinc-800 dark:text-zinc-200">Storage: </span>
          This app has no server and saves no transcripts. The text stays in this tab until you clear or close
          it. Only your language choice is remembered in this browser.
        </li>
      </ul>
      {canInstall && (
        <button
          type="button"
          onClick={install}
          disabled={installing}
          className="mt-3 rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          {installing ? "Downloading speech model…" : `Use on-device speech for ${lang.english}`}
        </button>
      )}
    </section>
  );
}
