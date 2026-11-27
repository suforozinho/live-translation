# Stage 0 spike: browser APIs

Written 26 Nov 2026 from the Chrome and MDN docs. The checks that need a real
browser and a microphone are marked **TODO** — run them in desktop Chrome and
fill in the results.

## Web Speech API

- Feature detection: `window.SpeechRecognition ?? window.webkitSpeechRecognition`.
- With `continuous = true` and `interimResults = true`, `onresult` gives a
  `results` list for the whole session and a `resultIndex` for the first
  result that changed. Results before `resultIndex` are final. The app treats
  each final result as one row and joins the non-final ones into the interim text.
- Sessions end on their own (after silence or a time limit), and Chrome for
  Android has no continuous mode. The adapter restarts while the user is still
  listening.
- On-device recognition: `recognition.processLocally = true` before `start()`.
  `SpeechRecognition.available({ langs, processLocally: true })` resolves to
  `available | downloadable | downloading | unavailable`, and
  `SpeechRecognition.install({ langs })` downloads the pack (needs a click). Until
  a site calls `install()`, `available()` says `downloadable` even if the pack is
  already on the device.
- Error codes: `no-speech`, `aborted`, `audio-capture`, `network`, `not-allowed`,
  `service-not-allowed`, `language-not-supported`, `phrases-not-supported`,
  `bad-grammar`.

**TODO:** log interim and final events in desktop Chrome while speaking
Portuguese (Brazil) and English. Use `/?engine=fake` for a baseline, then the real
mic. Note how often interim results arrive and how long after you stop talking
the final arrives.

## Chrome Translator API

- Feature detection: `'Translator' in self`. Desktop Chrome 138+ and Edge 148+
  per the docs. Not in Firefox or Safari, not on mobile, not in workers.
- `Translator.availability({ sourceLanguage, targetLanguage })` →
  `available | downloadable | downloading | unavailable`. A pair reads as
  `downloadable` until the site has created a translator for it.
- `Translator.create({ sourceLanguage, targetLanguage, monitor })` reports
  `downloadprogress` with `e.loaded` from 0 to 1. It needs a user action when a
  download is required, so the app calls it from the Start click and the
  language pickers, and shows a "Download language pack" button if Chrome
  refuses.
- Requests run one at a time. The app translates final text before interim
  text for that reason.
- Language codes in the docs' list (subject to change): ar, bg, bn, cs, da, de,
  el, en, es, fi, fr, he, hi, hr, hu, id, it, ja, kn, ko, lt, mr, nl, no, pl,
  **pt**, ro, ru, sk, sl, sv, ta, te, th, tr, uk, vi, zh, zh-Hant.
  **`pt-BR` is not listed**, so the app recognises speech as `pt-BR` and
  translates with `pt`.
- Hardware listed for Chrome's built-in AI in general: Windows 10/11, macOS 13+,
  Linux or ChromeOS Plus; 22 GB free disk; more than 4 GB VRAM, or 16 GB RAM
  with 4+ cores.

**TODO:** open `/diagnostics` in desktop Chrome and record the availability of
`en → pt` and `pt → en` here, and the on-device speech status for `pt-BR`.

| Pair    | `availability()` before first use | After first use |
| ------- | --------------------------------- | --------------- |
| en → pt | TODO                              | TODO            |
| pt → en | TODO                              | TODO            |

## Defaults

Source **English**, target **Portuguese (Brazil)**. The choice is remembered
per browser.
