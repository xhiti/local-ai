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
    next.memoryUsage = Object.values(next.models)
      .filter((m) => m.state === "ready")
      .reduce((sum, m) => sum + m.sizeMB, 0);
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
        this.bridge = new WorkerBridge(this.deps.createWorker(), this.config.debug);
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
    return spec.device === "wasm" ? "wasm" : backend;
  }

  isLoaded(skill: SkillType, tier: ModelTier = this.snapshot.defaultTier): boolean {
    return this.snapshot.models[slotKey(skill, tier)]?.state === "ready";
  }

  async load(
    skill: SkillType,
    tier: ModelTier = this.snapshot.defaultTier,
    onProgress?: (progress: LoadProgress) => void,
  ): Promise<void> {
    await this.start();
    const slot = slotKey(skill, tier);
    if (this.isLoaded(skill, tier)) return;
    const inflight = this.loads.get(slot);
    if (inflight) {
      if (onProgress) {
        const unsubscribe = this.subscribe(() => {
          const progress = this.snapshot.models[slot]?.progress;
          if (progress) onProgress(progress);
        });
        return inflight.finally(unsubscribe);
      }
      return inflight;
    }

    const spec = this.resolve(skill, tier);
    const device = this.device(spec);
    this.update({
      models: {
        ...this.snapshot.models,
        [slot]: {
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

    const promise = this.requireBridge()
      .request<boolean>(
        { type: "load", key: modelKey(spec, device), spec, device },
        {
          onProgress: (progress) => {
            this.updateModel(slot, { progress });
            onProgress?.(progress);
          },
        },
      )
      .then(
        () =>
          this.updateModel(slot, {
            state: "ready",
            progress: { status: "ready", progress: 100, loaded: 0, total: 0 },
          }),
        (error) => {
          this.updateModel(slot, { state: "error", error: toError(error) });
          throw error;
        },
      )
      .finally(() => this.loads.delete(slot));

    this.loads.set(slot, promise);
    return promise;
  }

  async run<T>(skill: SkillType, input: unknown, options: RunOptions = {}): Promise<T> {
    const tier = options.tier ?? this.snapshot.defaultTier;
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
    if (!this.snapshot.models[slot] || !this.bridge) return;
    const spec = this.resolve(skill, tier);
    const key = modelKey(spec, this.device(spec));
    // Another slot may share the same weights (e.g. two tiers of one model).
    const shared = Object.entries(this.snapshot.models).some(([other, m]) => {
      if (other === slot || m.state !== "ready") return false;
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
    if (!this.bridge)
      throw new Error(
        this.disposed ? "LocalAI engine has been disposed" : "LocalAI engine is not running",
      );
    return this.bridge;
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
