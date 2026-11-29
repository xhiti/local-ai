import { WorkerBridge } from "./bridge";
import { detectDeviceCapabilities, resolveBackend } from "./device";
import { modelKey, resolveModel } from "./registry";
import type {
  DeviceCapabilities,
  ExecutionBackend,
  LoadProgress,
  LocalAIProviderConfig,
  ModelSpec,
  ModelTier,
  SkillType,
} from "./types";

export interface ModelState {
  /** Worker-side identity of the weights; slots that share it share memory. */
  key: string;
  skill: SkillType;
  tier: ModelTier;
  model: string;
  sizeMB: number;
  backend: ExecutionBackend;
  state: "loading" | "ready" | "error";
  progress: LoadProgress | null;
  error: Error | null;
}

export interface EngineSnapshot {
  status: "idle" | "initializing" | "ready" | "error";
  capabilities: DeviceCapabilities | null;
  backend: ExecutionBackend | null;
  defaultTier: ModelTier;
  /** Keyed by `skill:tier`. */
  models: Readonly<Record<string, ModelState>>;
  /** Approximate MB of model weights loaded in the worker. */
  memoryUsage: number;
  error: Error | null;
}

export interface RunOptions {
  tier?: ModelTier;
  signal?: AbortSignal;
  transfer?: Transferable[];
  onProgress?: (progress: LoadProgress) => void;
}

export interface EngineDeps {
  createWorker: () => Worker;
  detect?: () => Promise<DeviceCapabilities>;
}

export const slotKey = (skill: SkillType, tier: ModelTier) => `${skill}:${tier}`;

/**
 * Framework-agnostic core: owns the worker, tracks which models are loaded and
 * exposes an immutable snapshot for `useSyncExternalStore`.
 */
export class LocalAIEngine {
  private snapshot: EngineSnapshot;
  private listeners = new Set<() => void>();
  private bridge: WorkerBridge | null = null;
  private ready: Promise<void> | null = null;
  private loads = new Map<string, Promise<void>>();
  private disposed = false;

  constructor(
    private readonly config: LocalAIProviderConfig,
    private readonly deps: EngineDeps,
  ) {
    this.snapshot = {
      status: "idle",
      capabilities: null,
      backend: null,
      defaultTier: config.defaultTier ?? "standard",
      models: {},
      memoryUsage: 0,
      error: null,
    };
  }

  // ---- store ------------------------------------------------------------

  getSnapshot = (): EngineSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(patch: Partial<EngineSnapshot>) {
    if (this.disposed) return;
    const next = { ...this.snapshot, ...patch };
    const unique = new Map<string, number>();
    for (const m of Object.values(next.models)) {
      if (m.state === "ready") unique.set(m.key, m.sizeMB);
    }
    next.memoryUsage = [...unique.values()].reduce((sum, mb) => sum + mb, 0);
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }

  private updateModel(key: string, patch: Partial<ModelState>) {
    const current = this.snapshot.models[key];
    if (!current) return;
    this.update({ models: { ...this.snapshot.models, [key]: { ...current, ...patch } } });
  }

  // ---- lifecycle --------------------------------------------------------

  start(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      this.update({ status: "initializing", error: null });
      try {
        const capabilities = await (this.deps.detect ?? detectDeviceCapabilities)();
        if (this.disposed) return;
        if (!capabilities.wasm && !capabilities.webgpu) {
          throw new Error("This browser supports neither WebGPU nor WebAssembly");
        }
        const backend = resolveBackend(this.config.backend ?? "auto", capabilities);
        this.bridge = new WorkerBridge(this.deps.createWorker(), this.config.debug, (error) => {
          this.bridge = null;
          this.update({
            status: "error",
            error: new Error(`The AI worker crashed: ${error.message}`),
            models: {},
          });
        });
        this.update({ status: "ready", capabilities, backend });
      } catch (error) {
        this.update({ status: "error", error: toError(error) });
        throw error;
      }
    })();
    const preload = this.config.preload ?? [];
    if (preload.length) {
      this.ready
        .then(() => Promise.allSettled(preload.map((skill) => this.load(skill))))
        .catch(() => {});
    }
    return this.ready;
  }

  dispose(): void {
    this.disposed = true;
    this.bridge?.terminate();
    this.bridge = null;
    this.listeners.clear();
  }

  // ---- models -----------------------------------------------------------

  resolve(skill: SkillType, tier: ModelTier = this.snapshot.defaultTier): ModelSpec {
    return resolveModel(skill, tier, this.config.models?.[skill]);
  }

  private device(spec: ModelSpec): ExecutionBackend {
    const backend = this.snapshot.backend ?? "wasm";
    if (spec.device === "wasm") return "wasm";
    // An explicit WebGPU request is honoured whenever the device supports it.
    if (spec.device === "webgpu" && this.snapshot.capabilities?.webgpu) return "webgpu";
    return backend;
  }

  isLoaded(skill: SkillType, tier: ModelTier = this.snapshot.defaultTier): boolean {
    return this.snapshot.models[slotKey(skill, tier)]?.state === "ready";
  }

  load(
    skill: SkillType,
    tier: ModelTier = this.snapshot.defaultTier,
    onProgress?: (progress: LoadProgress) => void,
  ): Promise<void> {
    const slot = slotKey(skill, tier);
    if (this.isLoaded(skill, tier)) return Promise.resolve();
    const inflight = this.loads.get(slot);
    if (inflight) {
      if (!onProgress) return inflight;
      const unsubscribe = this.subscribe(() => {
        const progress = this.snapshot.models[slot]?.progress;
        if (progress) onProgress(progress);
      });
      return inflight.finally(unsubscribe);
    }

    // Registered synchronously so a concurrent load or unload sees it immediately.
    const promise = this.startLoad(slot, skill, tier, onProgress).finally(() =>
      this.loads.delete(slot),
    );
    this.loads.set(slot, promise);
    return promise;
  }

  private async startLoad(
    slot: string,
    skill: SkillType,
    tier: ModelTier,
    onProgress?: (progress: LoadProgress) => void,
  ): Promise<void> {
    await this.start();
    if (this.isLoaded(skill, tier)) return;
    const spec = this.resolve(skill, tier);
    const device = this.device(spec);
    this.update({
      models: {
        ...this.snapshot.models,
        [slot]: {
          key: modelKey(spec, device),
          skill,
          tier,
          model: spec.model,
          sizeMB: spec.sizeMB,
          backend: device,
          state: "loading",
          progress: null,
          error: null,
        },
      },
    });

    try {
      await this.requireBridge().request<boolean>(
        { type: "load", key: modelKey(spec, device), spec, device },
        {
          onProgress: (progress) => {
            this.updateModel(slot, { progress });
            onProgress?.(progress);
          },
        },
      );
      this.updateModel(slot, {
        state: "ready",
        progress: { status: "ready", progress: 100, loaded: 0, total: 0 },
      });
    } catch (error) {
      this.updateModel(slot, { state: "error", error: toError(error) });
      throw error;
    }
  }

  async run<T>(skill: SkillType, input: unknown, options: RunOptions = {}): Promise<T> {
    const tier = options.tier ?? this.snapshot.defaultTier;
    options.signal?.throwIfAborted?.();
    await this.load(skill, tier, options.onProgress);
    options.signal?.throwIfAborted?.();
    const spec = this.resolve(skill, tier);
    return this.requireBridge().request<T>(
      { type: "run", key: modelKey(spec, this.device(spec)), skill, input },
      { signal: options.signal, transfer: options.transfer },
    );
  }

  async unload(skill: SkillType, tier: ModelTier = this.snapshot.defaultTier): Promise<void> {
    const slot = slotKey(skill, tier);
    // Never unload underneath a download in progress.
    await this.loads.get(slot)?.catch(() => {});
    if (!this.snapshot.models[slot] || !this.bridge) return;
    const spec = this.resolve(skill, tier);
    const key = modelKey(spec, this.device(spec));
    // Another slot may share the same weights (e.g. two tiers of one model).
    const shared = Object.entries(this.snapshot.models).some(([other, m]) => {
      // Loading slots count too: they will use the same worker pipeline.
      if (other === slot || m.state === "error") return false;
      const otherSpec = this.resolve(m.skill, m.tier);
      return modelKey(otherSpec, this.device(otherSpec)) === key;
    });
    if (!shared) await this.bridge.request({ type: "unload", key });
    const models = { ...this.snapshot.models };
    delete models[slot];
    this.update({ models });
  }

  /** Delete downloaded model files from Cache Storage. Loaded models stay in memory. */
  async clearCache(): Promise<boolean> {
    await this.start();
    return this.requireBridge().request<boolean>({ type: "clear-cache" });
  }

  private requireBridge(): WorkerBridge {
    if (!this.bridge) {
      if (this.disposed) throw new Error("LocalAI engine has been disposed");
      throw this.snapshot.error ?? new Error("LocalAI engine is not running");
    }
    return this.bridge;
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
