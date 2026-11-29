import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { slotKey } from "../core/engine";
import type { LoadProgress, ModelTier, SkillStatus, SkillType } from "../core/types";
import { useAIState, useLocalAIEngine } from "../provider/LocalAIProvider";

export interface UseSkillConfig<TResult> {
  /** Model tier. Default: the provider's `defaultTier`. */
  tier?: ModelTier;
  /** Download the model as soon as the hook mounts. Default: `false`. */
  autoLoad?: boolean;
  onSuccess?: (result: TResult) => void;
  onError?: (error: Error) => void;
  onProgress?: (progress: LoadProgress) => void;
}

/** Send one payload to the skill's model in the worker. */
export type RunFn = <T>(input: unknown, transfer?: Transferable[]) => Promise<T>;

/** State every skill hook exposes. */
export interface SkillState {
  status: SkillStatus;
  /** Model download progress, 0–100. */
  progress: number;
  /** `true` while the model downloads or a call is running. */
  isLoading: boolean;
  /** The model is in memory; calls start immediately. */
  isReady: boolean;
  error: Error | null;
  /** Download and initialise the model now. */
  load: () => Promise<void>;
  /** Ignore the in-flight call (its result is discarded). */
  abort: () => void;
  /** Clear result and error. */
  reset: () => void;
}

export interface UseSkillReturn<TResult> extends SkillState {
  result: TResult | null;
  /**
   * Run a task against the model. Handles loading, status, errors,
   * cancellation and stale results; the latest call wins.
   */
  perform: PerformFn<TResult>;
}

export interface PerformFn<TResult> {
  (task: (run: RunFn, signal: AbortSignal) => Promise<TResult>): Promise<TResult>;
  /** `keepResult`: track status and errors but leave `result` untouched. */
  <R>(
    task: (run: RunFn, signal: AbortSignal) => Promise<R>,
    options: { keepResult: true },
  ): Promise<R>;
}

/** Run a user callback without letting its exceptions change the call's outcome. */
function notify(callback: () => void) {
  try {
    callback();
  } catch (error) {
    queueMicrotask(() => {
      throw error;
    });
  }
}

const isAbort = (error: unknown) => error instanceof Error && error.name === "AbortError";

/** Building block for every skill hook; usable directly for custom skills. */
export function useSkill<TResult>(
  skill: SkillType,
  config: UseSkillConfig<TResult> = {},
): UseSkillReturn<TResult> {
  const engine = useLocalAIEngine();
  const snapshot = useAIState();
  const tier = config.tier ?? snapshot.defaultTier;
  const model = snapshot.models[slotKey(skill, tier)];

  const [result, setResult] = useState<TResult | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [running, setRunning] = useState(false);
  const [settled, setSettled] = useState<"success" | "error" | null>(null);

  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const callbacks = useRef(config);
  callbacks.current = config;

  const load = useCallback(async () => {
    if (!engine) throw new Error("LocalAIProvider has not started yet");
    await engine.load(skill, tier, (p) => callbacks.current.onProgress?.(p));
  }, [engine, skill, tier]);

  const perform = useCallback(
    async (
      task: (run: RunFn, signal: AbortSignal) => Promise<unknown>,
      options?: { keepResult?: boolean },
    ) => {
      if (!engine) throw new Error("LocalAIProvider has not started yet");
      controller.current?.abort();
      const ac = new AbortController();
      controller.current = ac;
      const id = ++generation.current;
      const current = () => id === generation.current;

      setRunning(true);
      setError(null);
      setSettled(null);

      const run: RunFn = (input, transfer) =>
        engine.run(skill, input, {
          tier,
          signal: ac.signal,
          transfer,
          onProgress: (p) => callbacks.current.onProgress?.(p),
        });

      let value: unknown;
      try {
        value = await task(run, ac.signal);
        ac.signal.throwIfAborted?.();
      } catch (raw) {
        const err = raw instanceof Error ? raw : new Error(String(raw));
        if (current()) {
          setRunning(false);
          if (!isAbort(err)) {
            setError(err);
            setSettled("error");
            notify(() => callbacks.current.onError?.(err));
          }
        }
        throw err;
      }
      if (current()) {
        setSettled("success");
        setRunning(false);
        if (!options?.keepResult) {
          setResult(value as TResult);
          notify(() => callbacks.current.onSuccess?.(value as TResult));
        }
      }
      return value;
    },
    [engine, skill, tier],
  ) as PerformFn<TResult>;

  const abort = useCallback(() => {
    controller.current?.abort();
    generation.current++;
    setRunning(false);
  }, []);

  const reset = useCallback(() => {
    abort();
    setResult(null);
    setError(null);
    setSettled(null);
  }, [abort]);

  useEffect(() => {
    if (config.autoLoad && engine) load().catch(() => {});
  }, [config.autoLoad, engine, load]);

  useEffect(() => () => controller.current?.abort(), []);

  return useMemo(() => {
    const isReady = model?.state === "ready";
    const downloading = model?.state === "loading";
    const modelError = model?.state === "error" ? model.error : null;
    let status: SkillStatus;
    if (downloading) status = model.progress?.status === "loading" ? "loading" : "downloading";
    else if (running) status = "running";
    else if (settled) status = settled;
    else if (modelError) status = "error";
    else status = isReady ? "ready" : "idle";

    return {
      status,
      progress: isReady ? 100 : Math.round(model?.progress?.progress ?? 0),
      isLoading: downloading || running,
      isReady,
      error: error ?? modelError,
      result,
      load,
      abort,
      reset,
      perform,
    };
  }, [model, running, settled, error, result, load, abort, reset, perform]);
}
