import type { ExecutionBackend, LoadProgress, ModelSpec, SkillType } from "./types";

/** Messages the main thread sends to the worker. */
export type WorkerRequest =
  | { id: number; type: "load"; key: string; spec: ModelSpec; device: ExecutionBackend }
  | { id: number; type: "run"; key: string; skill: SkillType; input: unknown }
  | { id: number; type: "unload"; key: string }
  | { id: number; type: "clear-cache" };

/** Messages the worker sends back. */
export type WorkerReply =
  | { id: number; type: "progress"; progress: LoadProgress }
  | { id: number; type: "result"; data: unknown }
  | { id: number; type: "error"; message: string };

/** Distributes `Omit` over a union so each request variant keeps its own fields. */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Name of the Cache Storage bucket transformers.js keeps model files in. */
export const MODEL_CACHE_NAME = "transformers-cache";
