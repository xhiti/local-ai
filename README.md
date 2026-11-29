# local-ai

**On-device AI for React.** Summarise, translate, transcribe, speak, search, classify, extract and
see — in the browser, with no backend and no API keys. After a one-time model download, the
user's text, audio and images are processed on their device and never sent to a server.

[![npm](https://img.shields.io/npm/v/@xhiti/local-ai.svg)](https://www.npmjs.com/package/@xhiti/local-ai)
[![CI](https://github.com/xhiti/local-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/xhiti/local-ai/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

```tsx
import { LocalAIProvider, useSummarize } from "@xhiti/local-ai";

const article = "Paste or load a long article here…";

export default function App() {
  return (
    <LocalAIProvider>
      <Summary text={article} />
    </LocalAIProvider>
  );
}

function Summary({ text }: { text: string }) {
  const { summarize, summary, status, progress } = useSummarize();
  return (
    <>
      <button onClick={() => summarize(text)} disabled={status === "running"}>
        {status === "downloading" ? `Downloading model… ${progress}%` : "Summarise"}
      </button>
      {summary && <p>{summary}</p>}
    </>
  );
}
```

Models run in a Web Worker through [transformers.js](https://github.com/huggingface/transformers.js)
and ONNX Runtime — on **WebGPU** when the device has it, **WebAssembly** otherwise. They download
once from the Hugging Face Hub and are cached by the browser, so later visits work offline.

## Contents

- [Install](#install)
- [Skills](#skills)
- [Usage](#usage)
- [Provider](#provider)
- [Models and tiers](#models-and-tiers)
- [Bundlers and frameworks](#bundlers-and-frameworks)
- [How it works](#how-it-works)
- [Limitations](#limitations)
- [Development](#development)

## Install

```bash
npm install @xhiti/local-ai
```

React 18 or 19 is a peer dependency. The package is ESM-only and ships its own TypeScript types.

## Skills

| Hook                 | What it does                                         | Model (standard tier)   |
| -------------------- | ---------------------------------------------------- | ----------------------- |
| `useSummarize`       | Abstractive summaries of long text                   | DistilBART CNN 12-6     |
| `useTranslate`       | Translation between 200 languages                    | NLLB-200 distilled 600M |
| `useClassify`        | Zero-shot classification into labels you choose      | DeBERTa-v3 base (NLI)   |
| `useSemanticSearch`  | Meaning-based search over your own documents         | all-mpnet-base-v2       |
| `useJSONExtractor`   | Structured fields from free text, quoted from source | DistilBERT SQuAD        |
| `useTranscribe`      | Speech-to-text from files, blobs or the microphone   | Whisper base            |
| `useLocalTTS`        | English text-to-speech, returned as a WAV blob       | MMS-TTS (VITS)          |
| `useObjectDetection` | 80 COCO object classes, images or live video         | DETR ResNet-50          |
| `useSmartCrop`       | Crops centred on the main subject                    | DETR ResNet-50          |
| `useImagePrivacy`    | Blurs or pixelates people before upload              | DETR ResNet-50          |
| `useOCR`             | Reads a line of printed or handwritten text          | TrOCR base              |
| `useA11yAutoAlt`     | Drafts alt text for images                           | ViT-GPT2 captioning     |
| `useSkill`           | Building block for your own skill hooks              | any of the above        |

Every hook returns the same state alongside its own functions:

| Field       | Type                                                                           |
| ----------- | ------------------------------------------------------------------------------ |
| `status`    | `idle` · `downloading` · `loading` · `ready` · `running` · `success` · `error` |
| `progress`  | Model download progress, 0–100                                                 |
| `isLoading` | `true` while the model downloads or a call runs                                |
| `isReady`   | The model is in memory; calls start immediately                                |
| `error`     | The last error, or `null`                                                      |
| `load()`    | Download the model now (e.g. on hover, before the user clicks)                 |
| `abort()`   | Discard the in-flight call                                                     |
| `reset()`   | Clear result and error                                                         |

Hook options shared by all skills: `tier`, `autoLoad` (default `false`), `onSuccess`, `onError`,
`onProgress`. Calls are "latest wins": starting a new call cancels the previous one's result.

## Usage

### Translate

```tsx
const { translate, translation } = useTranslate();
await translate("Good morning", LANGUAGE_CODES.albanian);
await translate("Bonjour", "deu_Latn", "fra_Latn");
```

Languages use [FLORES-200 codes](https://github.com/facebookresearch/flores/blob/main/flores200/README.md#languages-in-flores-200)
(`eng_Latn`, `fra_Latn`, `als_Latn`, …); `LANGUAGE_CODES` lists the common ones. The source
language defaults to English.

### Semantic search

```tsx
const { index, search } = useSemanticSearch({ defaultTopK: 3 });

await index(products, { searchFields: ["name", "description"] });
const hits = await search("something warm for winter");
// [{ document, score, index }, …] sorted by cosine similarity
```

Embeddings are cached per text, so searching the indexed set only embeds the query. `embed()`
returns raw vectors if you want to store them yourself.

### Classify

```tsx
const { classify, classifyWithScore } = useClassify({
  categories: ["billing", "bug report", "feature request"],
});
await classify("I was charged twice this month"); // "billing"
```

### Extract structured data

```tsx
const { extract, missingFields } = useJSONExtractor();
const lead = await extract(emailBody, {
  name: "string",
  company: "string",
  budget: "number",
  deadline: "date",
  goal: "What does the customer want to achieve?",
});
// { name: "Ana Hoxha", company: "Zeta", budget: 12500, deadline: "2026-03-01", goal: … }
```

One question is asked per field and answered by an extractive QA model, so every answer is a span
of the original text — never invented. `number` fields are parsed from that span (`"$12,500"` →
`12500`) and `date` fields normalised to `YYYY-MM-DD`; `string` fields are returned as found. Fields the model is not confident about are `null`
and listed in `missingFields`.

### Transcribe

```tsx
const { transcribeFromMic, stopRecording, isRecording, transcript } = useTranscribe({
  removeFillers: true,
});

<button onClick={() => (isRecording ? stopRecording() : transcribeFromMic(30_000))}>
  {isRecording ? "Stop" : "Record"}
</button>;
```

`transcribe()` accepts a `File`/`Blob`, a URL, an `AudioBuffer` or 16 kHz `Float32Array` samples.
Audio is decoded and resampled to 16 kHz mono on the main thread, then transferred to the worker.
Long recordings are processed in 30-second chunks. Pass `language` to skip detection, or
`task: "translate"` to get English text from any spoken language.

### Text-to-speech

```tsx
const { speakAndPlay, stop, isPlaying, audio } = useLocalTTS();
await speakAndPlay("Your order has shipped."); // resolves when playback ends or stop() is called
// `audio` is a WAV Blob you can download or upload
```

### Vision

```tsx
const { detect, startWebcam, objects } = useObjectDetection({ labels: ["person", "car"] });
await detect(imgElement); // boxes in pixels: { label, score, box: { xmin, ymin, xmax, ymax } }
startWebcam(videoElement, 2); // up to 2 frames per second

const { cropImage } = useSmartCrop();
const thumbnail = await cropImage(file, { aspectRatio: 16 / 9, outputWidth: 640 });

const { process } = useImagePrivacy({ mode: "pixelate" });
const { processedImage, detectedRegions } = await process(photo);

const { extract } = useOCR({ handwriting: true });
const { applyTo } = useA11yAutoAlt();
await applyTo(imgElement); // sets img.alt
```

Image inputs can be a URL, `File`/`Blob`, `ArrayBuffer`, `<img>`, `<canvas>`, `<video>`,
`ImageBitmap` or `OffscreenCanvas`.

### Status and preloading

```tsx
import { AIStatus, useAIState } from "@xhiti/local-ai";

<AIStatus detailed />; // backend, memory, per-model download bars

const { status, backend, capabilities, models, memoryUsage } = useAIState();
```

Large models are not downloaded until a hook is used. Call `load()` on intent (hover, focus,
route change) or use `autoLoad: true` / the provider's `preload` for skills a page always needs.

## Provider

```tsx
<LocalAIProvider
  config={{
    defaultTier: "standard", // "lite" | "standard" | "pro"
    backend: "auto", // "auto" | "webgpu" | "wasm"
    preload: ["embed"], // download at mount
    models: {
      // swap any skill's model, e.g. multilingual search
      embed: { model: "Xenova/multilingual-e5-small", sizeMB: 118 },
    },
    debug: false,
  }}
>
```

The config is read once on mount; remount the provider (e.g. with a `key`) to change it. The
worker starts in an effect, so server rendering is safe and nothing runs on the server.

## Models and tiers

Each skill has three tiers. Sizes are the ONNX weights downloaded for that tier, verified against
the Hugging Face Hub.

| Skill              | lite                            | standard                        | pro                                  |
| ------------------ | ------------------------------- | ------------------------------- | ------------------------------------ |
| summarize          | distilbart-cnn-6-6 · 284 MB     | distilbart-cnn-12-6 · 360 MB    | bart-large-cnn · 463 MB              |
| translate          | nllb-200 600M q8 · 895 MB       | nllb-200 600M q8 · 895 MB       | nllb-200 600M q8 · 895 MB            |
| embed              | all-MiniLM-L6-v2 · 23 MB        | all-mpnet-base-v2 · 110 MB      | bge-base-en-v1.5 · 436 MB            |
| transcribe         | whisper-tiny · 41 MB            | whisper-base · 77 MB            | whisper-small · 249 MB               |
| speak              | mms-tts-eng q8 · 38 MB          | mms-tts-eng · 114 MB            | speecht5 + HiFi-GAN · 642 MB         |
| detect             | yolos-tiny · 10 MB              | detr-resnet-50 · 43 MB          | detr-resnet-101 · 62 MB              |
| ocr                | trocr-small-printed · 64 MB     | trocr-base-printed · 338 MB     | trocr-base-printed fp32 · 1.3 GB     |
| ocr-handwritten    | trocr-small-handwritten · 64 MB | trocr-base-handwritten · 338 MB | trocr-base-handwritten fp32 · 1.3 GB |
| classify           | nli-deberta-v3-xsmall · 87 MB   | deberta-v3-base NLI · 244 MB    | bart-large-mnli · 411 MB             |
| answer (extractor) | distilbert SQuAD q8 · 66 MB     | distilbert SQuAD q8 · 66 MB     | distilbert SQuAD · 261 MB            |
| caption (alt text) | vit-gpt2 q8 · 246 MB            | vit-gpt2 q8 · 246 MB            | vit-gpt2 · 958 MB                    |

All models are published under the [`Xenova`](https://huggingface.co/Xenova) organisation.
`MODEL_REGISTRY` exports the full table; `detectDeviceCapabilities()` returns a
`recommendedTier` for the current device.

On WebGPU, weights load in fp32 unless a model sets `webgpuDtype`; on WebAssembly, each tier's
listed precision (mostly q8) is used. Text-to-speech and translation always run on WebAssembly, where those architectures are
reliable. NLLB-200 600M is the largest translation model that fits a browser tab, so all three
translation tiers share it.

## Bundlers and frameworks

The provider starts the worker with the standard
`new Worker(new URL("./worker.js", import.meta.url), { type: "module" })` pattern, which Vite,
webpack 5, Rspack, Parcel and Next.js (webpack and Turbopack) detect and bundle automatically.

**Vite** pre-bundles dependencies and loses the worker file, so exclude the package:

```ts
// vite.config.ts
export default defineConfig({
  optimizeDeps: { exclude: ["@xhiti/local-ai", "@huggingface/transformers"] },
});
```

**Next.js App Router**: the package is marked `"use client"`; render the provider in a client
component (or your root layout — it does nothing on the server).

**Anything else**: give the worker a file in your own app and pass a factory in:

```ts
// src/local-ai.worker.ts
import "@xhiti/local-ai/worker";
```

```tsx
<LocalAIProvider
  config={{
    createWorker: () =>
      new Worker(new URL("./local-ai.worker.ts", import.meta.url), { type: "module" }),
  }}
/>
```

**Content Security Policy**: allow `worker-src 'self' blob:`, `connect-src https://huggingface.co
https://*.hf.co` for model downloads, and `'wasm-unsafe-eval'` in `script-src` for WebAssembly.

## How it works

```
React hooks ──► LocalAIEngine ──► WorkerBridge ══ postMessage ══► worker ──► transformers.js ──► ONNX Runtime
   (state)       (models, tiers,     (ids, progress,                (load / run       (WebGPU or WASM)
                  snapshot store)     abort, crash handling)          per skill)
```

- **Inference off the main thread.** Models load and run in one module worker. Media preparation
  stays on the main thread: decoding and resampling audio, encoding `<img>`/`<video>`/`<canvas>`
  inputs, and the canvas work of `useImagePrivacy` and `cropImage`. For very large files,
  downscale first. Audio samples and generated WAV files are transferred, not copied.
- **One copy per model.** Loads are de-duplicated by model, precision and device: two hooks, or two
  tiers that share weights, use a single instance.
- **Honest progress.** Download progress is aggregated across every file of a model, so the bar
  does not jump back to 0 between the encoder and decoder.
- **Failure handling.** A worker crash rejects every pending call instead of leaving promises
  hanging; load failures are reported per model and can be retried.
- **Caching.** transformers.js stores model files in Cache Storage (`transformers-cache`); repeat
  visits load from disk. `engine.clearCache()` (via `useLocalAIEngine()`) deletes them.

## Limitations

- First use downloads the model: tens to hundreds of MB depending on the skill and tier. Choose
  the `lite` tier for mobile and show download progress.
- Running ONNX models cannot be interrupted. `abort()` discards the result immediately, but the
  worker finishes the current call before starting the next.
- `useOCR` uses TrOCR, which reads **one line** of text per image. Crop to the line first (receipt
  totals, labels, serial numbers); it is not a full-page document scanner.
- `useImagePrivacy` redacts whole detected objects. There is no dedicated face or licence-plate
  detector, so `person` blurs the person, not just the face.
- Each text input (including every document embedded by `useSemanticSearch`) is limited to
  50,000 characters, text-to-speech to 10,000, and `useClassify` to 50 categories (each category
  is one model pass).
- Text-to-speech voices are English. Captions and alt text are drafts — review them before
  publishing.
- Requires a browser with module workers and WebAssembly (all current evergreen browsers).
  WebGPU is used in Chrome, Edge and recent Safari when available.

## Development

```bash
npm ci --ignore-scripts   # skip onnxruntime-node's native download
npm run check             # typecheck, format check, tests, build
npm run test:watch
```

Tests run the real worker host in-process against a fake `transformers` module, so the provider,
engine, bridge and every hook are exercised end to end without downloading models. See
[CONTRIBUTING.md](CONTRIBUTING.md) for the branch and release flow and
[CHANGELOG.md](CHANGELOG.md) for release notes.

## License

[MIT](LICENSE) © Mexhit Kurti
