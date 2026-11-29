/**
 * Worker-side message handling, independent of the global scope so it can be
 * tested with a fake `transformers` module and a fake `postMessage`.
 */
import type { WorkerReply, WorkerRequest } from "../core/protocol";
import { MODEL_CACHE_NAME } from "../core/protocol";
import type { LoadProgress, ModelSpec } from "../core/types";
import { runners, type Pipeline } from "./runners";

/** The subset of `@huggingface/transformers` the worker relies on. */
export interface TransformersLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pipeline: (task: string, model: string, options: Record<string, unknown>) => Promise<any>;
  RawImage: {
    fromBlob(blob: Blob): Promise<{ width: number; height: number }>;
    fromURL(url: string): Promise<{ width: number; height: number }>;
  };
  env: { allowLocalModels: boolean; useBrowserCache: boolean };
}

interface Loaded {
  pipe: Pipeline;
  spec: ModelSpec;
}

export interface WorkerHost {
  handle(request: WorkerRequest): Promise<void>;
}

export function createWorkerHost(
  loadTransformers: () => Promise<TransformersLike>,
  post: (reply: WorkerReply, transfer?: Transferable[]) => void,
  debug = false,
): WorkerHost {
  const loaded = new Map<string, Loaded>();
  const loading = new Map<string, Promise<Loaded>>();
  // ONNX sessions are not re-entrant: run and unload for one model are queued.
  const queues = new Map<string, Promise<unknown>>();
  const serial = <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const previous = queues.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(task);
    const tail = next.catch(() => {});
    queues.set(key, tail);
    void tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key);
    });
    return next;
  };
  let transformers: Promise<TransformersLike> | null = null;

  const log = (...args: unknown[]) => debug && console.debug("[local-ai worker]", ...args);

  const getTransformers = () => {
    transformers ??= loadTransformers().then((t) => {
      t.env.allowLocalModels = false;
      t.env.useBrowserCache = true;
      return t;
    });
    return transformers;
  };

  async function load(id: number, key: string, spec: ModelSpec, device: string): Promise<Loaded> {
    const existing = loaded.get(key);
    if (existing) return existing;
    const pending = loading.get(key);
    if (pending) return pending;

    const files = new Map<string, { loaded: number; total: number }>();
    let lastSent = 0;
    const report = (progress: LoadProgress, force = false) => {
      const now = Date.now();
      if (!force && now - lastSent < 100) return;
      lastSent = now;
      post({ id, type: "progress", progress });
    };

    const promise = (async () => {
      const t = await getTransformers();
      const dtype = device === "webgpu" ? (spec.webgpuDtype ?? "fp32") : spec.dtype;
      log("load", spec.model, device, dtype);
      const pipe = await t.pipeline(spec.task, spec.model, {
        device,
        dtype,
        progress_callback: (info: {
          status: string;
          file?: string;
          loaded?: number;
          total?: number;
        }) => {
          if (info.status === "progress" && info.file) {
            files.set(info.file, { loaded: info.loaded ?? 0, total: info.total ?? 0 });
            let done = 0;
            let total = 0;
            for (const f of files.values()) {
              done += f.loaded;
              total += f.total;
            }
            report({
              status: "downloading",
              progress: total ? Math.min(99, (done / total) * 100) : 0,
              loaded: done,
              total,
              file: info.file,
            });
          } else if (
            info.status === "done" &&
            [...files.values()].every((f) => f.loaded >= f.total)
          ) {
            report({ status: "loading", progress: 99, loaded: 0, total: 0 }, true);
          }
        },
      });
      const entry = { pipe: pipe as Pipeline, spec };
      loaded.set(key, entry);
      report({ status: "ready", progress: 100, loaded: 0, total: 0 }, true);
      return entry;
    })();

    loading.set(key, promise);
    try {
      return await promise;
    } finally {
      loading.delete(key);
    }
  }

  async function readImage(image: Blob | string) {
    const t = await getTransformers();
    return typeof image === "string" ? t.RawImage.fromURL(image) : t.RawImage.fromBlob(image);
  }

  return {
    async handle(request) {
      const { id } = request;
      try {
        switch (request.type) {
          case "load": {
            await load(id, request.key, request.spec, request.device);
            post({ id, type: "result", data: true });
            return;
          }
          case "run": {
            const runner = runners[request.skill];
            if (!runner) throw new Error(`Unknown skill "${request.skill}"`);
            const { data, transfer } = await serial(request.key, async () => {
              const entry = loaded.get(request.key) ?? (await loading.get(request.key));
              if (!entry) throw new Error(`Model "${request.key}" is not loaded`);
              return runner(
                { pipe: entry.pipe, readImage, runOptions: entry.spec.runOptions },
                request.input,
              );
            });
            post({ id, type: "result", data }, transfer);
            return;
          }
          case "unload": {
            // Let a pending load finish first so it cannot re-register afterwards,
            // and wait for queued runs on this model before disposing it.
            await loading.get(request.key)?.catch(() => {});
            const removed = await serial(request.key, async () => {
              const entry = loaded.get(request.key);
              loaded.delete(request.key);
              await (entry?.pipe as unknown as { dispose?: () => Promise<void> })?.dispose?.();
              return Boolean(entry);
            });
            post({ id, type: "result", data: removed });
            return;
          }
          case "clear-cache": {
            const deleted =
              typeof caches !== "undefined" ? await caches.delete(MODEL_CACHE_NAME) : false;
            post({ id, type: "result", data: deleted });
            return;
          }
          default:
            throw new Error(`Unknown request type "${(request as { type: string }).type}"`);
        }
      } catch (error) {
        log("error", error);
        post({
          id,
          type: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}
