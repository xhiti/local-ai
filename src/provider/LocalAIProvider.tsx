import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { LocalAIEngine, type EngineSnapshot } from "../core/engine";
import { createDefaultWorker } from "../core/worker-factory";
import type { DeviceCapabilities, ExecutionBackend, LocalAIProviderConfig } from "../core/types";

/** `undefined` = no provider in the tree; `null` = provider not mounted yet. */
const LocalAIContext = createContext<LocalAIEngine | null | undefined>(undefined);

const IDLE_SNAPSHOT: EngineSnapshot = {
  status: "idle",
  capabilities: null,
  backend: null,
  defaultTier: "standard",
  models: {},
  memoryUsage: 0,
  error: null,
};
const noopSubscribe = () => () => {};

export interface LocalAIProviderProps {
  children: ReactNode;
  /** Read once on mount. Remount the provider (e.g. with a `key`) to apply a new config. */
  config?: LocalAIProviderConfig;
}

/**
 * Starts the inference worker on the client and shares it with every hook
 * below. Nothing runs during server rendering.
 */
export function LocalAIProvider({ children, config }: LocalAIProviderProps) {
  const [initialConfig] = useState<LocalAIProviderConfig>(() => config ?? {});
  const [engine, setEngine] = useState<LocalAIEngine | null>(null);

  useEffect(() => {
    const instance = new LocalAIEngine(initialConfig, {
      createWorker: initialConfig.createWorker ?? createDefaultWorker,
    });
    setEngine(instance);
    instance.start().catch((error) => {
      if (initialConfig.debug) console.error("[local-ai] failed to start", error);
    });
    return () => {
      instance.dispose();
      setEngine((current) => (current === instance ? null : current));
    };
  }, [initialConfig]);

  return <LocalAIContext.Provider value={engine}>{children}</LocalAIContext.Provider>;
}

/** The engine, or `null` before the provider has mounted on the client. */
export function useLocalAIEngine(): LocalAIEngine | null {
  const engine = useContext(LocalAIContext);
  if (engine === undefined) {
    throw new Error("local-ai hooks must be used inside <LocalAIProvider>");
  }
  return engine;
}

/** Reactive engine state: status, backend, capabilities and loaded models. */
export function useAIState(): EngineSnapshot {
  const engine = useLocalAIEngine();
  return useSyncExternalStore(
    engine?.subscribe ?? noopSubscribe,
    engine?.getSnapshot ?? (() => IDLE_SNAPSHOT),
    () => IDLE_SNAPSHOT,
  );
}

export function useIsAIReady(): boolean {
  return useAIState().status === "ready";
}

export function useDeviceCapabilities(): DeviceCapabilities | null {
  return useAIState().capabilities;
}

export function useAIBackend(): ExecutionBackend | null {
  return useAIState().backend;
}

/** Approximate MB of model weights loaded in the worker. */
export function useMemoryUsage(): number {
  return useAIState().memoryUsage;
}
