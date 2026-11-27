import type { Language } from "@/lib/languages";
import { scriptFromSentences, type PhraseBook, type ScriptStep } from "./fakes";

/**
 * Sentences for the "demo script" input, with hand-written translations so
 * the demo still reads well in browsers without Chrome's Translator API.
 */
const DEMO: Record<string, { sentence: string; translations: Record<string, string> }[]> = {
  en: [
    {
      sentence: "Hi, thanks for joining the call today",
      translations: {
        pt: "Oi, obrigado por participar da chamada hoje",
        es: "Hola, gracias por unirte a la llamada hoy",
        fr: "Bonjour, merci de vous joindre à l'appel aujourd'hui",
        de: "Hallo, danke, dass du heute beim Anruf dabei bist",
      },
    },
    {
      sentence: "I want to show you how the live translation works",
      translations: {
        pt: "Quero mostrar como funciona a tradução ao vivo",
        es: "Quiero mostrarte cómo funciona la traducción en vivo",
        fr: "Je veux vous montrer comment fonctionne la traduction en direct",
        de: "Ich möchte dir zeigen, wie die Live-Übersetzung funktioniert",
      },
    },
    {
      sentence: "The text on the left appears while I am still speaking",
      translations: {
        pt: "O texto à esquerda aparece enquanto ainda estou falando",
        es: "El texto de la izquierda aparece mientras sigo hablando",
        fr: "Le texte à gauche apparaît pendant que je parle encore",
        de: "Der Text links erscheint, während ich noch spreche",
      },
    },
    {
      sentence: "And the translation on the right follows a moment later",
      translations: {
        pt: "E a tradução à direita vem um instante depois",
        es: "Y la traducción de la derecha llega un momento después",
        fr: "Et la traduction à droite suit un instant plus tard",
        de: "Und die Übersetzung rechts folgt einen Moment später",
      },
    },
  ],
  pt: [
    {
      sentence: "Olá, tudo bem com você",
      translations: { en: "Hello, how are you doing", es: "Hola, ¿cómo estás?" },
    },
    {
      sentence: "Este aplicativo traduz a sua fala em tempo real",
      translations: {
        en: "This app translates your speech in real time",
        es: "Esta aplicación traduce tu voz en tiempo real",
      },
    },
    {
      sentence: "Tudo acontece no navegador, sem servidor",
      translations: {
        en: "Everything happens in the browser, with no server",
        es: "Todo ocurre en el navegador, sin servidor",
      },
    },
  ],
  es: [
    {
      sentence: "Buenos días a todos",
      translations: { en: "Good morning, everyone", pt: "Bom dia a todos" },
    },
    {
      sentence: "Hoy vamos a hablar del nuevo proyecto",
      translations: {
        en: "Today we are going to talk about the new project",
        pt: "Hoje vamos falar sobre o novo projeto",
      },
    },
  ],
};

export const DEMO_PHRASE_BOOK: PhraseBook = Object.fromEntries(
  Object.values(DEMO)
    .flat()
    .map((d) => [d.sentence, d.translations]),
);

export function hasDemoScript(languageId: string): boolean {
  return languageId in DEMO;
}

export function demoScriptFor(language: Language): ScriptStep[] {
  const lines = DEMO[language.id] ?? DEMO.en;
  return scriptFromSentences(lines.map((l) => l.sentence));
}
