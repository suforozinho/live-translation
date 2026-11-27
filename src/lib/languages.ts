/**
 * Languages the app offers in both pickers.
 *
 * Each entry pairs the BCP 47 tag that the Web Speech API expects for
 * recognition (`speech`) with the code Chrome's Translator API expects
 * (`translator`). Chrome's Translator docs list `pt` but not `pt-BR`, so
 * Brazilian Portuguese is recognised as `pt-BR` and translated as `pt`.
 *
 * Only languages that appear in Chrome's Translator language list are here.
 * Whether a pair actually works on a given device is checked at runtime with
 * `Translator.availability()`.
 */
export interface Language {
  id: string;
  label: string;
  /** English name, used in the transcript export. */
  english: string;
  speech: string;
  translator: string;
}

export const LANGUAGES: readonly Language[] = [
  { id: "en", label: "English", english: "English", speech: "en-US", translator: "en" },
  {
    id: "pt",
    label: "Português (Brasil)",
    english: "Portuguese (Brazil)",
    speech: "pt-BR",
    translator: "pt",
  },
  { id: "es", label: "Español", english: "Spanish", speech: "es-ES", translator: "es" },
  { id: "fr", label: "Français", english: "French", speech: "fr-FR", translator: "fr" },
  { id: "de", label: "Deutsch", english: "German", speech: "de-DE", translator: "de" },
  { id: "it", label: "Italiano", english: "Italian", speech: "it-IT", translator: "it" },
  { id: "nl", label: "Nederlands", english: "Dutch", speech: "nl-NL", translator: "nl" },
  { id: "pl", label: "Polski", english: "Polish", speech: "pl-PL", translator: "pl" },
  { id: "sv", label: "Svenska", english: "Swedish", speech: "sv-SE", translator: "sv" },
  { id: "tr", label: "Türkçe", english: "Turkish", speech: "tr-TR", translator: "tr" },
  { id: "uk", label: "Українська", english: "Ukrainian", speech: "uk-UA", translator: "uk" },
  { id: "ru", label: "Русский", english: "Russian", speech: "ru-RU", translator: "ru" },
  { id: "ar", label: "العربية", english: "Arabic", speech: "ar-SA", translator: "ar" },
  { id: "hi", label: "हिन्दी", english: "Hindi", speech: "hi-IN", translator: "hi" },
  { id: "ja", label: "日本語", english: "Japanese", speech: "ja-JP", translator: "ja" },
  { id: "ko", label: "한국어", english: "Korean", speech: "ko-KR", translator: "ko" },
  { id: "zh", label: "中文（简体）", english: "Chinese (Simplified)", speech: "zh-CN", translator: "zh" },
  { id: "vi", label: "Tiếng Việt", english: "Vietnamese", speech: "vi-VN", translator: "vi" },
  { id: "id", label: "Bahasa Indonesia", english: "Indonesian", speech: "id-ID", translator: "id" },
];

const byId = new Map(LANGUAGES.map((l) => [l.id, l]));

export function getLanguage(id: string): Language {
  const lang = byId.get(id);
  if (!lang) throw new Error(`Unknown language id: ${id}`);
  return lang;
}

export function isLanguageId(id: unknown): id is string {
  return typeof id === "string" && byId.has(id);
}

export const DEFAULT_SOURCE = "en";
export const DEFAULT_TARGET = "pt";
