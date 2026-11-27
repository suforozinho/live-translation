"use client";

import dynamic from "next/dynamic";

/**
 * The app depends on browser-only APIs (microphone, speech, Translator), so
 * it renders in the browser only. The server sends a light placeholder.
 */
const ClientApp = dynamic(() => import("./ClientApp"), {
  ssr: false,
  loading: () => (
    <div className="flex h-dvh items-center justify-center bg-zinc-50 text-sm text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
      Loading Live Translator…
    </div>
  ),
});

export function LiveTranslatorLoader() {
  return <ClientApp />;
}
