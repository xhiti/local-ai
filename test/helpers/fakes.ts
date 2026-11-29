import { createWorkerHost, type TransformersLike } from "../../src/worker/host";
import type { WorkerReply, WorkerRequest } from "../../src/core/protocol";

/** Pipeline behaviour per task, standing in for real models. */
export function fakePipelineFor(task: string, model: string) {
  switch (task) {
    case "summarization":
      return vi.fn(async (text: string) => [{ summary_text: ` ${text.split(".")[0]}. ` }]);
    case "translation":
      return vi.fn(async (text: string, o: { tgt_lang: string }) => [
        { translation_text: `[${o.tgt_lang}] ${text}` },
      ]);
    case "feature-extraction":
      return vi.fn(async (texts: string[]) => ({
        // Bag-of-letters embedding: similar words → similar vectors.
        tolist: () =>
          texts.map((t) => {
            const v = new Array(26).fill(0);
            for (const c of t.toLowerCase()) if (c >= "a" && c <= "z") v[c.charCodeAt(0) - 97]++;
            return v;
          }),
      }));
    case "zero-shot-classification":
      return vi.fn(async (text: string, labels: string[]) => {
        const scored = labels
          .map((l) => ({
            l,
            s: text.toLowerCase().includes(l.toLowerCase()) ? 0.9 : 0.1 / labels.length,
          }))
          .sort((a, b) => b.s - a.s);
        return { sequence: text, labels: scored.map((x) => x.l), scores: scored.map((x) => x.s) };
      });
    case "question-answering":
      return vi.fn(async (question: string, context: string) => {
        if (/name/i.test(question))
          return { answer: context.match(/I am (\w+ \w+)/)?.[1] ?? "", score: 0.92 };
        if (/budget/i.test(question))
          return { answer: context.match(/\$[\d,]+/)?.[0] ?? "", score: 0.81 };
        return { answer: "nothing", score: 0.01 };
      });
    case "automatic-speech-recognition":
      return vi.fn(async (audio: Float32Array) => ({ text: ` um heard ${audio.length} samples` }));
    case "text-to-speech":
      return vi.fn(async () => ({
        audio: new Float32Array([0, 0.5, -0.5, 1]),
        sampling_rate: 16000,
      }));
    case "object-detection":
      return vi.fn(async () => [
        { label: "person", score: 0.98, box: { xmin: 10, ymin: 10, xmax: 50, ymax: 90 } },
        { label: "dog", score: 0.7, box: { xmin: 60, ymin: 40, xmax: 90, ymax: 80 } },
      ]);
    case "image-to-text":
      return vi.fn(async () => [
        { generated_text: model.includes("caption") ? "a dog on a beach" : "TOTAL 12.50" },
      ]);
    default:
      throw new Error(`no fake for ${task}`);
  }
}

export function createFakeTransformers(options: { failModel?: string } = {}) {
  const pipeline = vi.fn(async (task: string, model: string, opts: Record<string, unknown>) => {
    const progress = opts.progress_callback as (info: object) => void;
    progress({ status: "initiate", file: "onnx/model.onnx" });
    progress({ status: "progress", file: "onnx/model.onnx", loaded: 50, total: 100, progress: 50 });
    progress({
      status: "progress",
      file: "onnx/model.onnx",
      loaded: 100,
      total: 100,
      progress: 100,
    });
    progress({ status: "done", file: "onnx/model.onnx" });
    if (model === options.failModel) throw new Error(`Could not locate file for ${model}`);
    return Object.assign(fakePipelineFor(task, model), { dispose: vi.fn(async () => {}) });
  });
  const transformers: TransformersLike = {
    pipeline,
    RawImage: {
      fromBlob: async () => ({ width: 100, height: 100 }),
      fromURL: async () => ({ width: 100, height: 100 }),
    },
    env: { allowLocalModels: true, useBrowserCache: false },
  };
  return { transformers, pipeline };
}

/** A `Worker` that runs the real worker host in the same thread. */
export class InMemoryWorker extends EventTarget {
  readonly host;
  terminated = false;
  constructor(transformers: TransformersLike) {
    super();
    this.host = createWorkerHost(
      async () => transformers,
      (reply: WorkerReply) => {
        if (!this.terminated) this.dispatchEvent(new MessageEvent("message", { data: reply }));
      },
    );
  }
  postMessage(message: WorkerRequest) {
    if (this.terminated) return;
    queueMicrotask(() => void this.host.handle(message));
  }
  terminate() {
    this.terminated = true;
  }
  crash(message = "boom") {
    this.dispatchEvent(new ErrorEvent("error", { message }));
    this.terminated = true;
  }
}

export function createWorkerFactory(options?: { failModel?: string }) {
  const { transformers, pipeline } = createFakeTransformers(options);
  const workers: InMemoryWorker[] = [];
  const createWorker = () => {
    const w = new InMemoryWorker(transformers);
    workers.push(w);
    return w as unknown as Worker;
  };
  return { createWorker, workers, pipeline };
}

export const wasmOnly = async () => ({
  webgpu: false,
  webgpuF16: false,
  wasm: true,
  memoryGB: 8,
  cpuCores: 8,
  recommendedBackend: "wasm" as const,
  recommendedTier: "standard" as const,
});
