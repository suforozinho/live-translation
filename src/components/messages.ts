import type { EngineError, EngineErrorCode } from "@/lib/engine/types";
import { getLanguage } from "@/lib/languages";

const ERRORS: Record<EngineErrorCode, { title: string; body: string }> = {
  "unsupported-browser": {
    title: "Speech recognition isn't available in this browser",
    body: "Live translation needs the Web Speech API, which works best in desktop Chrome. You can still play the demo script to see how the app works.",
  },
  "insecure-context": {
    title: "The microphone needs a secure page",
    body: "Browsers only allow the microphone over HTTPS or on localhost. Open the app from one of those addresses.",
  },
  "mic-denied": {
    title: "Microphone access is blocked",
    body: "Allow the microphone for this site (use the icon at the left of the address bar), then press Start again.",
  },
  "mic-not-found": {
    title: "No microphone found",
    body: "Connect a microphone or check your system's input settings, then press Start again.",
  },
  "mic-busy": {
    title: "The microphone can't be used right now",
    body: "Another app or tab may be holding it. Close it and press Start again.",
  },
  network: {
    title: "The connection to the speech service dropped",
    body: "Chrome turns speech into text on a Google server unless on-device recognition is installed. Check your connection and press Start to try again.",
  },
  "language-not-supported": {
    title: "This language isn't supported for speech here",
    body: "Your browser can't recognise speech in the language you picked. Choose another language you speak.",
  },
  "service-not-allowed": {
    title: "The browser refused its speech service",
    body: "The browser blocked speech recognition for this page. Check the site settings, or try again in a normal (not private) window.",
  },
  "speech-failed": {
    title: "Speech recognition stopped",
    body: "Something went wrong with speech recognition. Press Start to try again.",
  },
};

export function describeError(error: EngineError, sourceLang: string): { title: string; body: string } {
  const base = ERRORS[error.code];
  if (error.code === "language-not-supported") {
    const lang = getLanguage(sourceLang).english;
    return {
      ...base,
      body: `Your browser can't recognise speech in ${lang}. Choose another language you speak.`,
    };
  }
  if (error.code === "speech-failed" && error.detail) {
    return { ...base, body: `${error.detail} Press Start to try again.` };
  }
  return base;
}
