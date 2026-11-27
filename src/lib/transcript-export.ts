import { getLanguage } from "@/lib/languages";
import type { Segment } from "@/lib/engine/types";

/** Plain-text transcript: each row as "source" then "→ translation". */
export function transcriptToText(segments: Segment[]): string {
  return segments
    .filter((s) => s.source)
    .map((s) => {
      const src = getLanguage(s.sourceLang).english;
      const tgt = getLanguage(s.targetLang).english;
      const lines = [`[${src}] ${s.source}`];
      if (s.translation) lines.push(`[${tgt}] ${s.translation}`);
      return lines.join("\n");
    })
    .join("\n\n");
}

export function transcriptFileName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `transcript_${stamp}.txt`;
}

export function downloadText(text: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
