"use client";

import dynamic from "next/dynamic";

const Diagnostics = dynamic(() => import("./Diagnostics"), {
  ssr: false,
  loading: () => <p className="p-8 text-sm text-zinc-500">Checking this browser…</p>,
});

export function DiagnosticsLoader() {
  return <Diagnostics />;
}
