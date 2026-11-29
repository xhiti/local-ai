import type { ModelSpec, ModelTier, SkillType } from "./types";

/**
 * Every model below exists on the Hugging Face Hub with ONNX weights for the
 * listed precision. Sizes are the sum of the ONNX files transformers.js
 * downloads for that precision (tokenizers and configs are a few hundred KB).
 */
export const MODEL_REGISTRY: Record<SkillType, Record<ModelTier, ModelSpec>> = {
  summarize: {
    lite: { model: "Xenova/distilbart-cnn-6-6", task: "summarization", dtype: "q8", sizeMB: 284 },
    standard: {
      model: "Xenova/distilbart-cnn-12-6",
      task: "summarization",
      dtype: "q8",
      sizeMB: 360,
    },
    pro: { model: "Xenova/bart-large-cnn", task: "summarization", dtype: "q8", sizeMB: 463 },
  },
  translate: {
    lite: {
      model: "Xenova/nllb-200-distilled-600M",
      task: "translation",
      dtype: "q8",
      device: "wasm",
      sizeMB: 895,
    },
    standard: {
      model: "Xenova/nllb-200-distilled-600M",
      task: "translation",
      dtype: "q8",
      device: "wasm",
      sizeMB: 895,
    },
    // The 600M model is the largest NLLB checkpoint that fits a browser tab;
    // fp16 needs WebGPU shader-f16 and fp32 is 2.4 GB, so every tier uses q8 on WASM.
    pro: {
      model: "Xenova/nllb-200-distilled-600M",
      task: "translation",
      dtype: "q8",
      device: "wasm",
      sizeMB: 895,
    },
  },
  embed: {
    lite: { model: "Xenova/all-MiniLM-L6-v2", task: "feature-extraction", dtype: "q8", sizeMB: 23 },
    standard: {
      model: "Xenova/all-mpnet-base-v2",
      task: "feature-extraction",
      dtype: "q8",
      sizeMB: 110,
    },
    pro: {
      model: "Xenova/bge-base-en-v1.5",
      task: "feature-extraction",
      dtype: "fp32",
      sizeMB: 436,
      runOptions: { pooling: "cls" },
    },
  },
  transcribe: {
    lite: {
      model: "Xenova/whisper-tiny",
      task: "automatic-speech-recognition",
      dtype: "q8",
      sizeMB: 41,
    },
    standard: {
      model: "Xenova/whisper-base",
      task: "automatic-speech-recognition",
      dtype: "q8",
      sizeMB: 77,
    },
    pro: {
      model: "Xenova/whisper-small",
      task: "automatic-speech-recognition",
      dtype: "q8",
      sizeMB: 249,
    },
  },
  speak: {
    lite: {
      model: "Xenova/mms-tts-eng",
      task: "text-to-speech",
      dtype: "q8",
      device: "wasm",
      sizeMB: 38,
    },
    standard: {
      model: "Xenova/mms-tts-eng",
      task: "text-to-speech",
      dtype: "fp32",
      device: "wasm",
      sizeMB: 114,
    },
    pro: {
      model: "Xenova/speecht5_tts",
      task: "text-to-speech",
      dtype: "fp32",
      device: "wasm",
      sizeMB: 642,
      runOptions: {
        speaker_embeddings:
          "https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/speaker_embeddings.bin",
      },
    },
  },
  detect: {
    lite: { model: "Xenova/yolos-tiny", task: "object-detection", dtype: "q8", sizeMB: 10 },
    standard: { model: "Xenova/detr-resnet-50", task: "object-detection", dtype: "q8", sizeMB: 43 },
    pro: { model: "Xenova/detr-resnet-101", task: "object-detection", dtype: "q8", sizeMB: 62 },
  },
  ocr: {
    lite: { model: "Xenova/trocr-small-printed", task: "image-to-text", dtype: "q8", sizeMB: 64 },
    standard: {
      model: "Xenova/trocr-base-printed",
      task: "image-to-text",
      dtype: "q8",
      sizeMB: 338,
    },
    pro: { model: "Xenova/trocr-base-printed", task: "image-to-text", dtype: "fp32", sizeMB: 1335 },
  },
  "ocr-handwritten": {
    lite: {
      model: "Xenova/trocr-small-handwritten",
      task: "image-to-text",
      dtype: "q8",
      sizeMB: 64,
    },
    standard: {
      model: "Xenova/trocr-base-handwritten",
      task: "image-to-text",
      dtype: "q8",
      sizeMB: 338,
    },
    pro: {
      model: "Xenova/trocr-base-handwritten",
      task: "image-to-text",
      dtype: "fp32",
      sizeMB: 1335,
    },
  },
  classify: {
    lite: {
      model: "Xenova/nli-deberta-v3-xsmall",
      task: "zero-shot-classification",
      dtype: "q8",
      sizeMB: 87,
    },
    standard: {
      model: "Xenova/deberta-v3-base-tasksource-nli",
      task: "zero-shot-classification",
      dtype: "q8",
      sizeMB: 244,
    },
    pro: {
      model: "Xenova/bart-large-mnli",
      task: "zero-shot-classification",
      dtype: "q8",
      sizeMB: 411,
    },
  },
  answer: {
    lite: {
      model: "Xenova/distilbert-base-cased-distilled-squad",
      task: "question-answering",
      dtype: "q8",
      sizeMB: 66,
    },
    standard: {
      model: "Xenova/distilbert-base-cased-distilled-squad",
      task: "question-answering",
      dtype: "q8",
      sizeMB: 66,
    },
    pro: {
      model: "Xenova/distilbert-base-cased-distilled-squad",
      task: "question-answering",
      dtype: "fp32",
      sizeMB: 261,
    },
  },
  caption: {
    lite: {
      model: "Xenova/vit-gpt2-image-captioning",
      task: "image-to-text",
      dtype: "q8",
      sizeMB: 246,
    },
    standard: {
      model: "Xenova/vit-gpt2-image-captioning",
      task: "image-to-text",
      dtype: "q8",
      sizeMB: 246,
    },
    pro: {
      model: "Xenova/vit-gpt2-image-captioning",
      task: "image-to-text",
      dtype: "fp32",
      sizeMB: 958,
    },
  },
};

export const SKILLS = Object.keys(MODEL_REGISTRY) as SkillType[];
export const TIERS: readonly ModelTier[] = ["lite", "standard", "pro"];

/** Resolve the model for a skill and tier, applying any provider override. */
export function resolveModel(
  skill: SkillType,
  tier: ModelTier,
  override?: Partial<ModelSpec>,
): ModelSpec {
  const base = MODEL_REGISTRY[skill]?.[tier];
  if (!base) throw new Error(`Unknown skill "${skill}" or tier "${tier}"`);
  if (!override) return base;
  // Options such as speaker embeddings or pooling belong to the registry model;
  // a different model only gets the options the override itself provides.
  const replacesModel = override.model !== undefined && override.model !== base.model;
  const { runOptions: _drop, webgpuDtype: _w, device: _d, ...portable } = base;
  return replacesModel ? { ...portable, ...override } : { ...base, ...override };
}

/** Stable key for a loaded model: the same model+precision is only loaded once. */
export function modelKey(spec: ModelSpec, device: string): string {
  return `${spec.task}|${spec.model}|${device}|${device === "webgpu" ? (spec.webgpuDtype ?? "fp32") : spec.dtype}`;
}

/** `1335` → `1.3 GB`, `43` → `43 MB`. */
export function formatModelSize(sizeMB: number): string {
  return sizeMB >= 1000 ? `${(sizeMB / 1000).toFixed(1)} GB` : `${Math.round(sizeMB)} MB`;
}
