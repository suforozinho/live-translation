import type { EngineError } from "@/lib/engine/types";

/**
 * Asks for microphone access up front, then releases it straight away.
 *
 * The Web Speech API captures audio itself, but its errors are vague
 * ("not-allowed" covers several cases). getUserMedia tells us exactly what
 * went wrong, so each case gets its own message. The browser remembers the
 * grant, so recognition starts without a second prompt.
 */
export async function checkMicrophone(
  mediaDevices: MediaDevices | undefined = globalThis.navigator?.mediaDevices,
): Promise<void> {
  if (typeof window !== "undefined" && !window.isSecureContext) {
    throw { code: "insecure-context" } satisfies EngineError;
  }
  if (!mediaDevices?.getUserMedia) {
    throw { code: "unsupported-browser", detail: "getUserMedia is missing" } satisfies EngineError;
  }
  let stream: MediaStream;
  try {
    stream = await mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    throw micErrorFrom(err);
  }
  for (const track of stream.getTracks()) track.stop();
}

export function micErrorFrom(err: unknown): EngineError {
  const name = err instanceof DOMException || err instanceof Error ? err.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
    case "PermissionDeniedError":
      return { code: "mic-denied" };
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return { code: "mic-not-found" };
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return { code: "mic-busy" };
    default:
      return { code: "speech-failed", detail: err instanceof Error ? err.message : String(err) };
  }
}
