/**
 * Public types shared by the provider, the hooks and the worker.
 */

/** Model size/quality trade-off. Every skill ships a model for each tier. */
export type ModelTier = "lite" | "standard" | "pro";

/** Where inference runs. `webgpu` is used when available, `wasm` otherwise. */
export type ExecutionBackend = "webgpu" | "wasm";

/** ONNX weight precision, as understood by transformers.js. */
export type ModelDtype = "fp32" | "fp16" | "q8" | "q4";

/** The skills this library ships. Each maps to one transformers.js task. */
export type SkillType =
  | "summarize"
  | "translate"
  | "embed"
  | "transcribe"
  | "speak"
  | "detect"
  | "ocr"
  | "ocr-handwritten"
  | "classify"
  | "answer"
  | "caption";

/** transformers.js pipeline task names used by the skills. */
export type PipelineTask =
  | "summarization"
  | "translation"
  | "feature-extraction"
  | "automatic-speech-recognition"
  | "text-to-speech"
  | "object-detection"
  | "image-to-text"
  | "zero-shot-classification"
  | "question-answering";

/** A concrete model the worker can load. */
export interface ModelSpec {
  /** Hugging Face repository, e.g. `Xenova/whisper-base`. */
  model: string;
  /** transformers.js pipeline task. */
  task: PipelineTask;
  /** Weight precision used on the WASM backend. */
  dtype: ModelDtype;
  /** Weight precision used on WebGPU. Defaults to `fp32`. */
  webgpuDtype?: ModelDtype;
  /** Force a backend (some architectures are unreliable on WebGPU). */
  device?: ExecutionBackend;
  /** Approximate download size in MB for the chosen precision. */
  sizeMB: number;
  /** Extra pipeline-call options merged into every run (e.g. speaker embeddings). */
  runOptions?: Record<string, unknown>;
}

/** Detected capabilities of the current device. */
export interface DeviceCapabilities {
  webgpu: boolean;
  /** WebGPU adapter supports `shader-f16`. */
  webgpuF16: boolean;
  wasm: boolean;
  /** `navigator.deviceMemory` in GB, when the browser exposes it. */
  memoryGB: number | null;
  cpuCores: number;
  recommendedBackend: ExecutionBackend;
  recommendedTier: ModelTier;
}

/** Lifecycle of a skill as seen by a hook. */
export type SkillStatus =
  "idle" | "downloading" | "loading" | "ready" | "running" | "success" | "error";

/** Aggregated model download progress. */
export interface LoadProgress {
  /** 0–100 across every file of the model. */
  progress: number;
  status: "downloading" | "loading" | "ready";
  loaded: number;
  total: number;
  /** File currently being fetched. */
  file?: string;
}

/** Provider configuration. */
export interface LocalAIProviderConfig {
  /** Tier used when a hook does not ask for one. Default: `standard`. */
  defaultTier?: ModelTier;
  /** Backend to use. Default: `auto` (WebGPU when available). */
  backend?: ExecutionBackend | "auto";
  /** Replace the model used for a skill (any tier) — e.g. a multilingual embedder. */
  models?: Partial<Record<SkillType, Partial<ModelSpec>>>;
  /** Skills to download as soon as the provider mounts. */
  preload?: SkillType[];
  /**
   * Custom worker factory. Only needed when your bundler cannot resolve the
   * package's worker (see README → Bundlers).
   */
  createWorker?: () => Worker;
  /** Log worker traffic to the console. */
  debug?: boolean;
}

// ---------------------------------------------------------------------------
// Skill I/O
// ---------------------------------------------------------------------------

/** Anything an image skill accepts. */
export type ImageInput =
  | string
  | Blob
  | ArrayBuffer
  | HTMLImageElement
  | HTMLCanvasElement
  | HTMLVideoElement
  | ImageBitmap
  | OffscreenCanvas;

/** Anything an audio skill accepts. */
export type AudioInput = string | Blob | ArrayBuffer | AudioBuffer | Float32Array;

export interface BoundingBox {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
}

export interface SummarizeInput {
  text: string;
  maxLength?: number;
  minLength?: number;
}
export interface SummarizeOutput {
  summary: string;
  originalLength: number;
  summaryLength: number;
  compressionRatio: number;
}

export interface TranslateInput {
  text: string;
  /** NLLB-200 code, e.g. `fra_Latn`. See `LANGUAGE_CODES`. */
  targetLang: string;
  /** NLLB-200 code. Default: `eng_Latn`. */
  sourceLang?: string;
}
export interface TranslateOutput {
  translation: string;
  sourceLang: string;
  targetLang: string;
}

export interface EmbedInput {
  text: string | string[];
}
export interface EmbedOutput {
  embeddings: number[][];
}

export interface SemanticSearchResult<T = Record<string, unknown>> {
  document: T;
  score: number;
  index: number;
}
export interface SemanticSearchOutput<T = Record<string, unknown>> {
  results: SemanticSearchResult<T>[];
  totalDocuments: number;
  searchTime: number;
}

export interface TranscribeChunk {
  text: string;
  timestamp: [number, number | null];
}
export interface TranscribeOutput {
  text: string;
  chunks?: TranscribeChunk[];
  duration: number;
}

export interface SpeakOutput {
  /** WAV-encoded audio. */
  audio: Blob;
  sampleRate: number;
  duration: number;
}

export interface DetectedObject {
  label: string;
  score: number;
  box: BoundingBox;
}
export interface ObjectDetectionOutput {
  objects: DetectedObject[];
  width: number;
  height: number;
  processingTime: number;
}

export interface OCROutput {
  text: string;
}

export interface CaptionOutput {
  text: string;
}

export interface ClassifyOutput {
  category: string;
  confidence: number;
  allScores: Array<{ category: string; score: number }>;
}

export interface AnswerOutput {
  answer: string;
  score: number;
}

export interface SmartCropOutput {
  crop: { x: number; y: number; width: number; height: number };
  /** Label of the subject the crop is centred on, if one was found. */
  subject?: string;
  confidence: number;
}

export interface PrivacyRegion {
  label: string;
  score: number;
  box: BoundingBox;
}
export interface ImagePrivacyOutput {
  /** PNG data URL of the processed image. */
  processedImage: string;
  detectedRegions: PrivacyRegion[];
  wasProcessed: boolean;
}

export interface JSONExtractOutput<T = Record<string, unknown>> {
  data: T;
  /** Mean score of the fields that were found. */
  confidence: number;
  missingFields: string[];
}
