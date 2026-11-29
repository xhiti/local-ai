import { AbortError, WorkerBridge } from "../src/core/bridge";
import { LocalAIEngine } from "../src/core/engine";
import {
  InMemoryWorker,
  createFakeTransformers,
  createWorkerFactory,
  wasmOnly,
} from "./helpers/fakes";

describe("WorkerBridge", () => {
  class EchoWorker extends EventTarget {
    terminate = vi.fn();
    postMessage(msg: { id: number; type: string }) {
      if (msg.type === "clear-cache") {
        queueMicrotask(() => {
          this.dispatchEvent(
            new MessageEvent("message", {
              data: { id: msg.id, type: "progress", progress: { progress: 50 } },
            }),
          );
          this.dispatchEvent(
            new MessageEvent("message", { data: { id: msg.id, type: "result", data: "ok" } }),
          );
        });
      }
      if (msg.type === "unload") {
        queueMicrotask(() =>
          this.dispatchEvent(
            new MessageEvent("message", { data: { id: msg.id, type: "error", message: "nope" } }),
          ),
        );
      }
    }
  }

  it("resolves results and routes progress", async () => {
    const bridge = new WorkerBridge(new EchoWorker() as unknown as Worker);
    const onProgress = vi.fn();
    await expect(bridge.request({ type: "clear-cache" }, { onProgress })).resolves.toBe("ok");
    expect(onProgress).toHaveBeenCalledWith({ progress: 50 });
    await expect(bridge.request({ type: "unload", key: "x" })).rejects.toThrow("nope");
    expect(bridge.pendingCount).toBe(0);
  });

  it("aborts, times out and rejects everything when the worker crashes", async () => {
    const worker = new EchoWorker();
    const bridge = new WorkerBridge(worker as unknown as Worker);
    const ac = new AbortController();
    const aborted = bridge.request(
      { type: "load", key: "a", spec: {} as never, device: "wasm" },
      { signal: ac.signal },
    );
    ac.abort();
    await expect(aborted).rejects.toBeInstanceOf(AbortError);

    await expect(
      bridge.request({ type: "load", key: "b", spec: {} as never, device: "wasm" }, { timeout: 5 }),
    ).rejects.toThrow(/timed out/);

    const hanging = bridge.request({ type: "load", key: "c", spec: {} as never, device: "wasm" });
    const hanging2 = bridge.request({ type: "load", key: "d", spec: {} as never, device: "wasm" });
    expect(bridge.pendingCount).toBe(2);
    worker.dispatchEvent(new ErrorEvent("error", { message: "worker exploded" }));
    await expect(hanging).rejects.toThrow("worker exploded");
    await expect(hanging2).rejects.toThrow("worker exploded");
    expect(bridge.pendingCount).toBe(0);

    // The crashed worker is detached: later calls fail fast with the crash reason.
    expect(worker.terminate).toHaveBeenCalled();
    expect(bridge.isAlive).toBe(false);
    await expect(bridge.request({ type: "clear-cache" })).rejects.toThrow("worker exploded");
  });
});

describe("LocalAIEngine", () => {
  it("loads once, tracks state and runs", async () => {
    const { createWorker, pipeline } = createWorkerFactory();
    const engine = new LocalAIEngine({ defaultTier: "lite" }, { createWorker, detect: wasmOnly });
    const seen: string[] = [];
    engine.subscribe(() =>
      seen.push(
        engine.getSnapshot().models["summarize:lite"]?.state ?? engine.getSnapshot().status,
      ),
    );

    const [a, b] = await Promise.all([
      engine.run<{ summary: string }>("summarize", { text: "First. Second." }),
      engine.run<{ summary: string }>("summarize", { text: "Other. Text." }),
    ]);
    expect(a.summary).toBe("First.");
    expect(b.summary).toBe("Other.");
    expect(pipeline).toHaveBeenCalledTimes(1);

    const snap = engine.getSnapshot();
    expect(snap).toMatchObject({ status: "ready", backend: "wasm" });
    expect(snap.models["summarize:lite"]).toMatchObject({
      state: "ready",
      model: "Xenova/distilbart-cnn-6-6",
    });
    expect(snap.memoryUsage).toBe(284);
    expect(seen).toContain("loading");
    expect(seen.at(-1)).toBe("ready");
  });

  it("shares weights between tiers that use the same model", async () => {
    const { createWorker, pipeline } = createWorkerFactory();
    const engine = new LocalAIEngine({}, { createWorker, detect: wasmOnly });
    await engine.load("translate", "lite");
    await engine.load("translate", "standard");
    expect(pipeline).toHaveBeenCalledTimes(1);
    await engine.unload("translate", "lite");
    expect(engine.isLoaded("translate", "standard")).toBe(true);
    expect(
      await engine.run(
        "translate",
        { text: "hi", sourceLang: "eng_Latn", targetLang: "fra_Latn" },
        { tier: "standard" },
      ),
    ).toEqual({
      translation: "[fra_Latn] hi",
    });
  });

  it("records load failures and lets the caller retry", async () => {
    const { createWorker, pipeline } = createWorkerFactory({ failModel: "Xenova/whisper-tiny" });
    const engine = new LocalAIEngine({}, { createWorker, detect: wasmOnly });
    await expect(engine.load("transcribe", "lite")).rejects.toThrow(/Could not locate/);
    expect(engine.getSnapshot().models["transcribe:lite"]).toMatchObject({ state: "error" });
    await expect(engine.load("transcribe", "lite")).rejects.toThrow(/Could not locate/);
    expect(pipeline).toHaveBeenCalledTimes(2); // the failure was not cached
  });

  it("applies model overrides and preloads", async () => {
    const { createWorker, pipeline } = createWorkerFactory();
    const engine = new LocalAIEngine(
      {
        preload: ["embed"],
        models: { embed: { model: "Xenova/multilingual-e5-small", sizeMB: 118 } },
      },
      { createWorker, detect: wasmOnly },
    );
    await engine.start();
    await vi.waitFor(() => expect(engine.isLoaded("embed")).toBe(true));
    expect(pipeline.mock.calls[0][1]).toBe("Xenova/multilingual-e5-small");
  });

  it("fails clearly on unsupported browsers", async () => {
    const engine = new LocalAIEngine(
      {},
      {
        createWorker: () =>
          new InMemoryWorker(createFakeTransformers().transformers) as unknown as Worker,
        detect: async () => ({ ...(await wasmOnly()), wasm: false }),
      },
    );
    await expect(engine.start()).rejects.toThrow(/neither WebGPU nor WebAssembly/);
    expect(engine.getSnapshot().status).toBe("error");
  });

  it("rejects pending work on dispose", async () => {
    const { createWorker, pipeline } = createWorkerFactory();
    pipeline.mockImplementationOnce(() => new Promise(() => {})); // download never finishes
    const engine = new LocalAIEngine({}, { createWorker, detect: wasmOnly });
    await engine.start();
    const pending = engine.load("detect");
    await vi.waitFor(() => expect(pipeline).toHaveBeenCalled());
    engine.dispose();
    await expect(pending).rejects.toThrow(/terminated/);
  });
});

describe("hardening", () => {
  it("marks the engine failed and fails fast after a worker crash", async () => {
    const { createWorker, workers } = createWorkerFactory();
    const engine = new LocalAIEngine({}, { createWorker, detect: wasmOnly });
    await engine.load("detect", "lite");
    workers[0].crash("out of memory");
    expect(engine.getSnapshot()).toMatchObject({ status: "error", memoryUsage: 0 });
    expect(engine.getSnapshot().error?.message).toMatch(/crashed: out of memory/);
    await expect(engine.run("detect", {}, { tier: "lite" })).rejects.toThrow(/crashed/);
  });

  it("settles a request whose message cannot be posted", async () => {
    const worker = Object.assign(new EventTarget(), {
      terminate: vi.fn(),
      postMessage: () => {
        throw new DOMException("could not be cloned", "DataCloneError");
      },
    });
    const bridge = new WorkerBridge(worker as unknown as Worker);
    await expect(bridge.request({ type: "clear-cache" })).rejects.toThrow(/cloned/);
    expect(bridge.pendingCount).toBe(0);
  });

  it("does not download for an already-aborted run", async () => {
    const { createWorker, pipeline } = createWorkerFactory();
    const engine = new LocalAIEngine({}, { createWorker, detect: wasmOnly });
    const ac = new AbortController();
    ac.abort();
    await expect(engine.run("summarize", { text: "x" }, { signal: ac.signal })).rejects.toThrow();
    expect(pipeline).not.toHaveBeenCalled();
  });

  it("counts shared weights once in memory usage", async () => {
    const { createWorker } = createWorkerFactory();
    const engine = new LocalAIEngine({}, { createWorker, detect: wasmOnly });
    await engine.load("translate", "lite");
    await engine.load("translate", "pro");
    expect(engine.getSnapshot().memoryUsage).toBe(895);
  });

  it("waits for an in-flight load before unloading", async () => {
    const { createWorker } = createWorkerFactory();
    const engine = new LocalAIEngine({}, { createWorker, detect: wasmOnly });
    const loading = engine.load("embed", "lite");
    await engine.unload("embed", "lite");
    await loading;
    expect(engine.isLoaded("embed", "lite")).toBe(false);
    expect(engine.getSnapshot().models["embed:lite"]).toBeUndefined();
  });
});
