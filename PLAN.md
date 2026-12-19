# Listen v2 plan (free only)

Goal: drop in a PDF, Word doc or anything else and hear a very human voice, fast, at no cost. No robotic browser voice.

## Voices (all free tiers)
> Update 2026-12-09: Azure for Students could not verify the user's student status, and a normal Azure account needs a card. Main voice is now Kokoro on a free Hugging Face Space; Edge "Natural" browser voices (never the robotic ones) as the instant laptop option. Azure only if verification later works.

1. **Main: Azure Speech, free F0 tier.** 0.5M neural characters a month (about three 50-page PDFs). Top-quality female voices (Ava, Emma, Jenny) plus male ones, real word timings, fast. Account: Azure for Students with a school email (normally no card). Key lives in Vercel env vars only.
2. **Unlimited backup: Kokoro on a free Hugging Face Space (CPU).** Same af_heart voice as v1, run on a server instead of the laptop. Used when the Azure month runs out. Speed to be measured; generate ahead while listening.
3. Optional later: Kaggle free GPU (30 h a week) to render a whole big document in minutes.
- Browser speechSynthesis removed completely.
- Stretch the free quota: generate only what you are about to listen to, cache every clip (browser + MP3), never generate the same text twice.

## Status 2026-12-09
Step 1 done and live: private ZeroGPU Space `Achelz/listen-voice` (voice-server/), `/api/tts` with HF_TOKEN, batched sentences, real word timings, browser voice removed. GPU about 40x real time; processor fallback about 1x.

## Status 2026-12-17: build order 2-7 done
- **Fixed: "corrupted" PDFs.** pdf.js 6 (modern build) needs Map.getOrInsert, Math.sumPrecise, Uint8Array.toHex: browsers from 2025+. Every PDF failed elsewhere and was reported as damaged (25 of 25 real PDFs failed in Node 24). Now the legacy build (has its own copies); only a truly invalid file is called damaged, other errors say what happened, one bad page is skipped.
- 2: blind test in Settings (4 voices, same sentence from your document, names hidden until you choose).
- 3: iPhone streaming (ManagedMediaSource, iOS 17.1+), lock-screen progress bar and scrubbing, MP3 export asks 30 ahead (full batches).
- 4: Word (.docx: headings, bold-line headings, numbered lists, tables), PowerPoint (.pptx + speaker notes), EPUB, OpenDocument, HTML, web links via /api/fetch (public addresses only, same-origin only, 20 MB), photos; Share to Listen on Android (link, text or file).
- 5: `npm run test:accuracy` (125 cases: money incl. cedis/naira, phone numbers, day-first dates, decades, law citations). Long-press / right-click a word to hear it and fix its pronunciation.
- 6: long books open at once: spoken text worked out lazily, maths rules skipped when no maths (2.5 s → 0.18 s for 12.6k sentences), page drawn in pieces, page no longer redrawn on every word.
- 7: OCR (Tesseract in the browser) for scanned PDFs and photos.
- Still to do by hand: real-phone test (Android screen off, iPhone lock screen, Share to Listen).
- Tests: `npm run test:accuracy`, `npm run test:formats`, `node --experimental-strip-types scripts/sweep.ts`.

## Build order
1. Server route `/api/tts` (key on server), paragraph-sized pieces, several at a time, cache. Remove browser voice.
2. Blind voice test on the user's own material; default to a female voice.
3. Continuous playback that survives the phone screen turning off, lock-screen controls, fast MP3.
4. Inputs: DOCX, EPUB, PPTX, web links.
5. Accuracy test set and tap-a-word pronunciation fixes.
6. Speed and polish (instant open for long docs), real-phone test.
7. OCR for scanned PDFs (free, in the browser) last.

## Accounts the user creates (Claude never types passwords)
- Azure for Students → Speech resource, Free F0 → key + region into Vercel env.
- Hugging Face → duplicate a Kokoro API Space.

## Speech to text (added 2026-12-17)
- Whisper large-v3-turbo runs on the same ZeroGPU Space (`voice-server/app.py`, Gradio API `transcribe`), with processor fallback. Needs `transformers` and `accelerate` in requirements.txt.
- `/api/stt` passes up to 3 pieces of audio per request (base64 WAV, 16 kHz mono, 30 s or less each) to the Space using HF_TOKEN.
- `src/lib/stt.ts`: decodes any audio or video the browser can play, cuts it at pauses (18–29.5 s pieces), skips silent pieces, sends 2 requests at a time, and puts the text back in order. Live recording sends a piece at each pause after 12 s, so words appear while you speak. Exports text, SRT and VTT, plus the recording as WAV.
- `src/ui/Transcribe.tsx` at `#/transcribe`: Speak or Upload, language choice, live text, times view that plays from a line, editing, and auto-save to the shelf (source `audio`). Audio files opened or shared from Home go here.
- Tests: `npm run test:stt`. Browser flow tested with a stand-in server.
- 2026-12-17: Space updated and running. Test clip (Windows voice, 11.7 s) came back word for word in 2.3 s on the graphics card; the reading voice still works. TODO: deploy the site to production and try a real recording on a phone.

### Speech to text, round 2 (2026-12-17): accuracy, capacity, data
- Engines: Groq whisper-large-v3 first (about 8 h of audio a day free; needs GROQ_API_KEY in Vercel, production), then the Space: whisper-large-v3 with 5-beam search on the graphics card, turbo on the processor. Pieces no engine can take come back as `retry` and are re-sent with a countdown.
- Accuracy: word list ("Names and words to expect") sent as Whisper's prompt, plus the last 30 words of the previous piece; language locked once two pieces agree; Groq segments dropped when no_speech_prob > 0.6 with low confidence, or compression ratio > 2.6.
  Measured on the Space (Kokoro reading a sentence with Ghanaian names): without words "Asant / KNUSD / Kejisha"; with words every name right.
- Data and allowance: silences over 1 s cut to 0.4 s before sending (times mapped back); audio sent as FLAC (`src/lib/flac.ts`, ~50% of WAV, verified lossless in Chrome) as multipart, not base64: about 38% of the old upload size. Up to 6 pieces per request.
- Space test calls from the browser hit the anonymous ZeroGPU "runs limit"; the app's own calls use HF_TOKEN and the owner's quota.

## Listen for laptops (added 2026-12-19): desktop-v0.1.0 released
- `desktop/`: native Rust tray app, Windows/Mac/Linux, 1.1-1.8 MB downloads, ~12 MB memory, no processor use while waiting.
  Hold the hotkey (Ctrl+Win / Fn / Ctrl+Super), speak, let go: text pasted where the cursor is, clipboard put back.
  Double tap = hands-free, Esc cancels. Opus 24 kbit/s, pieces sent at pauses after 4 s. Tray: hotkey, style, language, word list, start with computer.
- `/api/dictate`: last piece transcribed + tidied in one trip (server ~0.3 s + 0.3-0.45 s). On this laptop's slow upload, text ~1.8-2.2 s after letting go for 12 s of speech, ~0.5 s for a 75 s dictation.
- Download page `#/desktop`; GitHub Actions builds all three; tag `desktop-vX.Y.Z` publishes a release.
- Tests: `listen --try file.wav out.txt` (real pipeline on a recording); `LISTEN_TEST=1 LISTEN_SERVER=...` lets a script press the hotkey.
- Not yet tested: Mac and Linux on real machines, a real person speaking into the microphone. Next: voice editing of selected text, snippets, learning dictionary, per-app tone.
