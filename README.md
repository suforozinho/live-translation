# Live Translator

Speak into your microphone. What you say appears on the left while you're still
talking, and its translation appears on the right, one row per sentence.
It runs entirely in the browser, with no server and no API key.

**Live demo:** https://live-translation-ten-self.vercel.app/ ([browser diagnostics](https://live-translation-ten-self.vercel.app/diagnostics)) · **Video:** _TODO: 30-second GIF or video here_

> Using Firefox, Safari or a phone? The free on-device mode needs desktop Chrome.
> Pick **Demo script** in the app to see it work with a scripted speaker.

## What it does

- One Start/Stop button with a visible status: ready, waiting for microphone, listening (translating), error
- "I speak" and "Translate to" pickers and a swap button, all usable mid-session
- Two aligned columns. Text that's still changing is lighter than final text
- Copy, download (`.txt`) and clear
- Clear messages for a blocked or missing microphone, an unsupported browser, a dropped connection, and a missing language pack (with download progress)
- A privacy notice that says where audio and text go in the current mode
- An optional screen-reader announcement of each finished translation (off by default)
- A `/diagnostics` page that shows which language pairs this browser can translate

## Browser support

| Browser             | Speech to text                                 | Translation              | Result               |
| ------------------- | ---------------------------------------------- | ------------------------ | -------------------- |
| Chrome 138+ desktop | Web Speech API (Google's server, or on-device) | Built-in Translator API  | Works                |
| Edge desktop        | Web Speech API (Microsoft's service)           | Translator API from 148+ | Should work. Test it |
| Safari desktop      | Web Speech API                                 | None                     | Transcript only      |
| Safari iOS          | Web Speech API, final sentences only           | None                     | Transcript only      |
| Chrome Android      | Web Speech API, no continuous mode (restarted) | None (desktop only)      | Transcript only      |
| Firefox             | Off by default                                 | None                     | Demo script only     |

Sources: [Chrome Translator API](https://developer.chrome.com/docs/ai/translator-api),
[Can I use: speech recognition](https://caniuse.com/speech-recognition). Browser
support changes often. The rows for Edge, Safari and Android come from those docs, not my own testing.

## How it works

```
mic ─▶ SpeechSource ─▶ interim/final events ─▶ segment logic ─▶ rows
                                                    │
                                   Translator ◀─ scheduler (debounce, queue, request numbers)
```

A `SpeechSource` emits two kinds of events. **Interim** events carry the sentence
so far, which keeps changing. A **final** event means the sentence is done. The
segment logic ([`segments.ts`](src/lib/engine/segments.ts)) is a set of pure
functions: interim text replaces the open row's text, and final text commits the
row and opens space for the next one. Because a row holds both the source and its
translation, the columns can't drift apart.

The engine ([`pipeline-engine.ts`](src/lib/engine/pipeline-engine.ts)) decides
when to translate:

- **Interim text** waits for a 400 ms pause in the changes, or 1.5 s at most
  while someone talks without pausing.
- **Final text** goes straight to the front of the queue.
- After a language change, the earlier rows are translated again, newest first.

All state lives in one reducer ([`reducer.ts`](src/lib/engine/reducer.ts)) with
typed actions. React reads it through `useSyncExternalStore`.

## Engines

The UI talks to an `Engine` interface. The current engine is a `SpeechSource`
plus a `Translator`, each behind its own small interface, so a cloud provider
that returns speech and translation in one stream can be added as another
`Engine`.

| Engine                | Speech                  | Translation                          | Where audio goes                                                           | Cost |
| --------------------- | ----------------------- | ------------------------------------ | -------------------------------------------------------------------------- | ---- |
| Browser (default)     | Web Speech API          | Chrome Translator API, on the device | To Google's speech service in Chrome, unless on-device speech is installed | Free |
| Demo script           | Scripted, no microphone | Chrome Translator, or a phrase book  | Nowhere                                                                    | Free |
| Fake (`?engine=fake`) | Scripted                | Phrase book                          | Nowhere (tests and CI)                                                     | Free |

The cloud streaming engine (stage 5 of the plan) isn't built yet.

## Hard problems

- **Flicker and stale answers.** Every translation request gets a number. The
  reducer drops a response if a newer one for that row was already applied, if
  the row was cleared, or if the response is in a target language the user
  switched away from. The old translation stays on screen until the new one
  arrives, and stale text is shown lighter instead of being removed.
- **Sessions that end on their own.** Browsers end recognition after silence or
  a time limit (and after every sentence on Android). The Web Speech adapter
  ([`web-speech.ts`](src/lib/adapters/web-speech.ts)) restarts while the user
  is still listening. It keeps any unfinished sentence, backs off on network
  errors (1 s, 2 s, 4 s) with a "reconnecting" notice, and gives up if sessions
  keep dying straight away.
- **Vague microphone errors.** Before recognition starts, a quick `getUserMedia`
  check tells "blocked", "no device" and "in use" apart. The stream is closed
  right away, so the mic indicator only shows while recognition runs.
- **Language packs.** Chrome downloads a pack on first use and needs a click to
  do it. The translator is created from the Start click and the pickers, and the
  download progress is shown. If Chrome still refuses, a "Download language
  pack" button appears. Rows spoken in the meantime are translated once the
  pack is ready.
- **Chrome translates one request at a time.** A priority queue puts final text
  ahead of interim text and of re-translations.
- **Portuguese.** Chrome's Translator lists `pt`, not `pt-BR`, so speech is
  recognised as `pt-BR` and translated as `pt` ([`languages.ts`](src/lib/languages.ts)).

## Measured latency

_TODO: measure in desktop Chrome and fill in._

The app measures the time from a **final** speech result to its translation on
screen. It shows the last value and the median under the transcript and logs
each one to the console (`[latency] final → translation`). If the interim
translation already matched the final text, the wait counts as 0 ms. That time
doesn't include the recogniser's own delay between the end of your speech and
its final result.

| Setup                          | Median | Sentences |
| ------------------------------ | ------ | --------- |
| Chrome ___, en → pt, laptop __ | ___ ms | __        |

## Privacy

- No server, no accounts, no analytics. Transcripts aren't stored. They stay
  in the tab until you clear or close it.
- **Audio:** in Chrome, the Web Speech API sends audio to Google's speech service
  unless on-device recognition is installed. The privacy notice says which applies,
  and offers a button to install on-device speech when Chrome supports it.
- **Text:** Chrome's Translator runs on the device. Nothing is sent.
- Only your language and input choice are saved, in `localStorage`.

## Known limitations

- Effectively desktop Chrome for the full experience. Other browsers get a
  transcript only, or the demo script.
- You choose the spoken language. Browser speech recognition doesn't detect it.
- Chrome's built-in AI needs a reasonably strong machine (see the Chrome docs)
  and a one-time language pack download.
- Swapping languages mid-session restarts recognition, so a word said exactly at
  that moment can be lost.

## What's next

1. Cloud streaming engine with a token route, session cap and rate limit (plan stage 5–6)
2. Auto-detect the spoken language with a provider that supports it
3. Spoken output of the translation

## Run it locally

```bash
npm install
npm run dev          # http://localhost:3000 (the mic works on localhost)
```

```bash
npm test             # Vitest: segment logic, engine, Web Speech adapter, UI
npm run test:e2e     # Playwright with the scripted source (?engine=fake)
npm run lint && npm run typecheck
```

Open `http://localhost:3000/?engine=fake` to run the whole UI without a
microphone, and `/diagnostics` to see what your browser supports.

### Project layout

```
src/lib/engine/      types, pure segment logic, reducer, pipeline engine, fakes, demo script
src/lib/adapters/    Web Speech, Chrome Translator, microphone check
src/components/      UI (client-only; loaded with next/dynamic ssr:false)
e2e/                 Playwright flow
docs/spike.md        Stage 0 notes on the browser APIs
```
