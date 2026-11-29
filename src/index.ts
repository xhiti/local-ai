export {
  LocalAIProvider,
  useAIState,
  useIsAIReady,
  useDeviceCapabilities,
  useAIBackend,
  useMemoryUsage,
  useLocalAIEngine,
} from "./provider/LocalAIProvider";
export type { LocalAIProviderProps } from "./provider/LocalAIProvider";

export * from "./hooks";

export { AIStatus } from "./components/AIStatus";
export type { AIStatusProps } from "./components/AIStatus";

export { LocalAIEngine } from "./core/engine";
export type { EngineSnapshot, ModelState, RunOptions, EngineDeps } from "./core/engine";
export { WorkerBridge, AbortError } from "./core/bridge";
export { MODEL_REGISTRY, SKILLS, TIERS, resolveModel, formatModelSize } from "./core/registry";
export { detectDeviceCapabilities, recommendTier } from "./core/device";
export { createDefaultWorker } from "./core/worker-factory";
export { cosineSimilarity, computeSmartCrop } from "./core/geometry";
export { decodeAudio, toImagePayload } from "./core/media";
export * from "./core/types";
