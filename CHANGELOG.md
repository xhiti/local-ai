# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.2.0] — 2026-11-29

A rewrite of the runtime. The hook names and their main functions are unchanged; the internals,
the model list and several result shapes are new.

### Fixed

- **The worker now loads in apps.** 0.1.0 resolved `../worker/index.js` from a bundled chunk
  (outside `dist/`) and passed the URL indirectly, so bundlers never emitted the worker. The
  provider now uses the inline `new Worker(new URL("./worker.js", import.meta.url))` pattern.
- **Every registry model exists.** Eleven 0.1.0 model IDs (e.g. `Xenova/gpt2-large`,
  `Xenova/m2m100_1.2B`, `Xenova/deepset/roberta-base-squad2`) were not on the Hub. All models were
  re-selected and checked for ONNX weights in the listed precision.
- Inference uses the selected backend (`device`) and precision (`dtype`) instead of the removed
  `quantized` option, and tiers select their own models instead of whichever model of a task
  loaded first.
- Transcription decodes and resamples audio to 16 kHz mono before sending it to Whisper; 0.1.0
  sent encoded file bytes.
- Text-to-speech returns a playable WAV blob; 0.1.0 returned raw samples labelled as audio. The
  `pro` voice gets the speaker embeddings SpeechT5 requires.
- `useJSONExtractor` asks one question per field; 0.1.0 sent `{ text, schema }` to a QA model that
  expects `{ question, context }` and never returned data.
- `useImagePrivacy` blurs on a canvas and returns the processed image; 0.1.0 returned detections
  under keys the hook did not read.
- Embeddings keep one vector per input (0.1.0 flattened batches); bge models use CLS pooling.
- Translation passes `src_lang` (required by NLLB), defaulting to English.
- `useSkill` exposed `eta` from a field that was never set; download progress now aggregates all
  model files.
- A worker crash rejects pending calls instead of leaving them unresolved; model downloads are no
  longer cut off by the 5-minute request timeout.
- `package.json` exports pointed at files the build did not produce (`./worker`, `./styles.css`).

### Changed

- **Models download on demand.** `autoLoad` now defaults to `false`; use `load()`, `autoLoad` or
  the provider's `preload` to fetch early.
- New engine: a framework-agnostic `LocalAIEngine` store behind `useSyncExternalStore`, a small
  `WorkerBridge` with abort and crash handling, and a testable worker host with one runner per skill.
- Every hook returns the same `status`, `progress`, `isLoading`, `isReady`, `error`, `load`,
  `abort` and `reset` fields. Status values: `idle`, `downloading`, `loading`, `ready`, `running`,
  `success`, `error`.
- Skill names are now `summarize`, `translate`, `embed`, `transcribe`, `speak`, `detect`, `ocr`,
  `ocr-handwritten`, `classify`, `answer` and `caption`.
- The worker runs one call at a time per model and unloads only after queued calls finish. A
  crashed worker puts the engine in an `error` state and later calls fail immediately.
- Inputs are validated: text up to 50,000 characters, up to 50 classification categories,
  summary bounds, and positive `batchSize`.
- All translation tiers use NLLB-200 600M (q8, WebAssembly); it is the largest NLLB model that
  fits a browser tab.
- `useA11yAutoAlt` uses an image-captioning model; `useOCR({ handwriting: true })` selects the
  handwriting model.
- Provider config: `backend`, `models` (per-skill overrides), `preload`, `createWorker`, `debug`.
- Single ESM entry (`.`) plus `./worker`; the `core`, `hooks` and `components` subpaths are
  removed. The main entry carries `"use client"`.

### Added

- `useSmartCrop().cropImage()`, `useImagePrivacy` pixelate mode and label selection,
  `useObjectDetection` label filter, `useTranscribe` microphone recording with `stopRecording`,
  `useSemanticSearch().embed()`, `useA11yAutoAlt().applyTo()`.
- Test suite (Vitest + Testing Library), Prettier, CI on Node 18/20/22 × React 18/19.
- Publish workflow with Trusted Publishing support, manual re-runs and idempotent tags/releases.

### Removed

- The unused IndexedDB `ModelCache` (transformers.js caches model files itself), the leftover
  Next.js template page and the agent work log.

## [0.1.0] — 2026-02-19

- Initial release.

[0.2.0]: https://github.com/xhiti/local-ai/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/xhiti/local-ai/releases/tag/v0.1.0
