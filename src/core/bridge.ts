import type { DistributiveOmit, WorkerReply, WorkerRequest } from "./protocol";
import type { LoadProgress } from "./types";

export interface RequestOptions {
  signal?: AbortSignal;
  /** Milliseconds before the request is rejected. Default: no timeout. */
  timeout?: number;
  onProgress?: (progress: LoadProgress) => void;
  transfer?: Transferable[];
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onProgress?: (progress: LoadProgress) => void;
  cleanup: () => void;
}

export class AbortError extends Error {
  constructor(message = "The operation was aborted") {
    super(message);
    this.name = "AbortError";
  }
}

/**
 * Promise-based request/response channel to the inference worker.
 *
 * - Every request gets an id; progress events are routed to its callback.
 * - Aborting or timing out rejects the caller immediately. The worker cannot
 *   interrupt a running ONNX session, so its late reply is ignored.
 * - A worker crash rejects every pending request instead of leaving it hanging.
 */
export class WorkerBridge {
  private worker: Worker | null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private deadReason = new Error("The AI worker has been terminated");

  constructor(
    worker: Worker,
    private readonly debug = false,
    /** Called once if the worker crashes; the bridge is unusable afterwards. */
    private readonly onCrash?: (error: Error) => void,
  ) {
    this.worker = worker;
    worker.addEventListener("message", this.onMessage);
    worker.addEventListener("error", this.onError);
    worker.addEventListener("messageerror", this.onMessageError);
  }

  get isAlive(): boolean {
    return this.worker !== null;
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  request<T>(
    message: DistributiveOmit<WorkerRequest, "id">,
    options: RequestOptions = {},
  ): Promise<T> {
    const worker = this.worker;
    if (!worker) return Promise.reject(this.deadReason);
    if (options.signal?.aborted) return Promise.reject(new AbortError());

    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onAbort = () => this.settle(id, new AbortError());
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
      };
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        onProgress: options.onProgress,
        cleanup,
      });
      options.signal?.addEventListener("abort", onAbort, { once: true });
      if (options.timeout !== undefined) {
        timer = setTimeout(
          () => this.settle(id, new Error(`Request timed out after ${options.timeout}ms`)),
          options.timeout,
        );
      }
      this.log("→", message.type, id);
      try {
        worker.postMessage({ ...message, id } as WorkerRequest, options.transfer ?? []);
      } catch (error) {
        // e.g. DataCloneError for an input that cannot be structured-cloned.
        this.settle(id, error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  terminate(): void {
    this.shutdown(new Error("The AI worker has been terminated"));
  }

  private shutdown(reason: Error): void {
    const worker = this.worker;
    if (!worker) return;
    this.worker = null;
    this.deadReason = reason;
    worker.removeEventListener("message", this.onMessage);
    worker.removeEventListener("error", this.onError);
    worker.removeEventListener("messageerror", this.onMessageError);
    worker.terminate();
    this.rejectAll(reason);
  }

  private onMessage = (event: MessageEvent<WorkerReply>) => {
    const reply = event.data;
    if (!reply || typeof reply.id !== "number") return;
    if (reply.type === "progress") {
      this.pending.get(reply.id)?.onProgress?.(reply.progress);
      return;
    }
    this.log("←", reply.type, reply.id);
    if (reply.type === "result") this.settle(reply.id, null, reply.data);
    else this.settle(reply.id, new Error(reply.message));
  };

  /** A reply could not be deserialised. The worker is fine; the affected call is unknown. */
  private onMessageError = () => {
    this.rejectAll(new Error("A reply from the AI worker could not be read"));
  };

  private onError = (event: Event) => {
    const message = (event as ErrorEvent).message || "The AI worker crashed";
    this.log("worker error", message);
    // A crashed worker cannot be trusted with later requests: detach it so they
    // fail immediately instead of waiting for replies that will never come.
    const error = new Error(message);
    this.shutdown(error);
    this.onCrash?.(error);
  };

  private settle(id: number, error: Error | null, value?: unknown) {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    entry.cleanup();
    if (error) entry.reject(error);
    else entry.resolve(value);
  }

  private rejectAll(error: Error) {
    for (const id of [...this.pending.keys()]) this.settle(id, error);
  }

  private log(...args: unknown[]) {
    if (this.debug) console.debug("[local-ai]", ...args);
  }
}
