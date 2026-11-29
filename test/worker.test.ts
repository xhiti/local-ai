import type { WorkerReply } from "../src/core/protocol";
import { MODEL_REGISTRY, modelKey } from "../src/core/registry";
import { createWorkerHost } from "../src/worker/host";
import { runners } from "../src/worker/runners";
import { createFakeTransformers } from "./helpers/fakes";

const readImage = vi.fn(async (_image: Blob | string) => ({ width: 640, height: 480 }));

describe("runners", () => {
  beforeEach(() => readImage.mockClear());

  it("summarize passes generation options and trims", async () => {
    const pipe = vi.fn(async () => [{ summary_text: " Short. " }]);
    const { data } = await runners.summarize({ pipe, readImage }, { text: "long", maxLength: 60 });
    expect(data).toEqual({ summary: "Short." });
    expect(pipe).toHaveBeenCalledWith(
      "long",
      expect.objectContaining({ max_new_tokens: 60, min_new_tokens: 30 }),
    );
  });

  it("translate maps language codes", async () => {
    const pipe = vi.fn(async () => [{ translation_text: "Mirëdita" }]);
    await runners.translate(
      { pipe, readImage },
      { text: "Hi", sourceLang: "eng_Latn", targetLang: "als_Latn" },
    );
    expect(pipe).toHaveBeenCalledWith("Hi", { src_lang: "eng_Latn", tgt_lang: "als_Latn" });
  });

  it("embed returns one vector per text and honours spec options", async () => {
    const pipe = vi.fn(async () => ({
      tolist: () => [
        [1, 0],
        [0, 1],
      ],
    }));
    const { data } = await runners.embed(
      { pipe, readImage, runOptions: { pooling: "cls" } },
      { texts: ["a", "b"] },
    );
    expect(data).toEqual({
      embeddings: [
        [1, 0],
        [0, 1],
      ],
    });
    expect(pipe).toHaveBeenCalledWith(["a", "b"], { pooling: "cls", normalize: true });
  });

  it("transcribe chunks long audio and reports duration", async () => {
    const pipe = vi.fn(async (_audio: unknown, _options: object) => ({ text: " hello " }));
    const { data } = await runners.transcribe(
      { pipe, readImage },
      { audio: new Float32Array(16_000 * 95), language: "en" },
    );
    expect(data).toEqual({ text: "hello", chunks: undefined, duration: 95 });
    expect(pipe.mock.calls[0][1]).toMatchObject({
      chunk_length_s: 30,
      language: "en",
      task: "transcribe",
    });
  });

  it("speak returns a transferable WAV", async () => {
    const pipe = vi.fn(async () => ({ audio: new Float32Array(16_000), sampling_rate: 16_000 }));
    const { data, transfer } = await runners.speak({ pipe, readImage }, { text: "hi" });
    const out = data as { wav: ArrayBuffer; duration: number };
    expect(out.wav.byteLength).toBe(44 + 32_000);
    expect(out.duration).toBe(1);
    expect(transfer).toEqual([out.wav]);
  });

  it("detect returns pixel boxes and image size", async () => {
    const pipe = vi.fn(async (_image: unknown, _options: object) => [
      { label: "cat", score: 0.9, box: { xmin: 1, ymin: 2, xmax: 3, ymax: 4 } },
    ]);
    const { data } = await runners.detect({ pipe, readImage }, { image: "blob:x", threshold: 0.7 });
    expect(data).toMatchObject({
      objects: [{ label: "cat", score: 0.9 }],
      width: 640,
      height: 480,
    });
    expect(pipe.mock.calls[0][1]).toMatchObject({ threshold: 0.7, percentage: false });
  });

  it("answer asks one question per field", async () => {
    const pipe = vi.fn(async (q: string) => ({ answer: ` ${q} `, score: 0.5 }));
    const { data } = await runners.answer(
      { pipe, readImage },
      { questions: ["a?", "b?"], context: "ctx" },
    );
    expect(data).toEqual({
      answers: [
        { answer: "a?", score: 0.5 },
        { answer: "b?", score: 0.5 },
      ],
    });
  });

  it("image-to-text skills read the image first", async () => {
    for (const skill of ["ocr", "ocr-handwritten", "caption"] as const) {
      readImage.mockClear();
      const pipe = vi.fn(async (_image: unknown, _options: object) => [
        { generated_text: "a cat " },
      ]);
      const blob = new Blob(["png"]);
      expect((await runners[skill]({ pipe, readImage }, { image: blob })).data).toEqual({
        text: "a cat",
      });
      expect(readImage).toHaveBeenCalledExactlyOnceWith(blob);
      expect(pipe.mock.calls[0][0]).toBe(await readImage.mock.results[0].value);
    }
  });
});

describe("worker host", () => {
  const spec = MODEL_REGISTRY.summarize.lite;
  const key = modelKey(spec, "wasm");

  function setup(failModel?: string) {
    const replies: WorkerReply[] = [];
    const fake = createFakeTransformers({ failModel });
    const host = createWorkerHost(
      async () => fake.transformers,
      (r) => replies.push(r),
    );
    return { host, replies, ...fake };
  }

  it("loads with device and dtype, reports progress, then runs", async () => {
    const { host, replies, pipeline, transformers } = setup();
    await host.handle({ id: 1, type: "load", key, spec, device: "wasm" });
    expect(pipeline).toHaveBeenCalledWith(
      "summarization",
      spec.model,
      expect.objectContaining({ device: "wasm", dtype: "q8" }),
    );
    expect(transformers.env.allowLocalModels).toBe(false);
    const progress = replies.filter((r) => r.type === "progress");
    expect(progress.at(-1)).toMatchObject({ progress: { status: "ready", progress: 100 } });
    expect(replies.at(-1)).toEqual({ id: 1, type: "result", data: true });

    await host.handle({
      id: 2,
      type: "run",
      key,
      skill: "summarize",
      input: { text: "One. Two." },
    });
    expect(replies.at(-1)).toEqual({ id: 2, type: "result", data: { summary: "One." } });
  });

  it("uses the WebGPU precision on WebGPU", async () => {
    const { host, pipeline } = setup();
    await host.handle({ id: 1, type: "load", key: "k", spec, device: "webgpu" });
    expect(pipeline.mock.calls[0][2]).toMatchObject({ device: "webgpu", dtype: "fp32" });
  });

  it("deduplicates concurrent loads of the same key", async () => {
    const { host, pipeline } = setup();
    await Promise.all([
      host.handle({ id: 1, type: "load", key, spec, device: "wasm" }),
      host.handle({ id: 2, type: "load", key, spec, device: "wasm" }),
    ]);
    expect(pipeline).toHaveBeenCalledTimes(1);
  });

  it("runs one call at a time per model and unloads after queued runs", async () => {
    const { host, replies, pipeline } = setup();
    await host.handle({ id: 1, type: "load", key, spec, device: "wasm" });
    const pipe = await pipeline.mock.results[0].value;
    let active = 0;
    let peak = 0;
    pipe.mockImplementation(async (text: string) => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return [{ summary_text: text }];
    });
    await Promise.all([
      host.handle({ id: 2, type: "run", key, skill: "summarize", input: { text: "a" } }),
      host.handle({ id: 3, type: "run", key, skill: "summarize", input: { text: "b" } }),
      host.handle({ id: 4, type: "unload", key }),
    ]);
    expect(peak).toBe(1);
    expect(replies.filter((r) => r.type === "result").map((r) => r.id)).toEqual([1, 2, 3, 4]);
    expect(pipe.dispose).toHaveBeenCalledTimes(1);
  });

  it("reports errors instead of throwing", async () => {
    const { host, replies } = setup(spec.model);
    await host.handle({ id: 1, type: "load", key, spec, device: "wasm" });
    expect(replies.at(-1)).toEqual({
      id: 1,
      type: "error",
      message: `Could not locate file for ${spec.model}`,
    });
    await host.handle({ id: 2, type: "run", key, skill: "summarize", input: {} });
    expect(replies.at(-1)).toMatchObject({
      id: 2,
      type: "error",
      message: expect.stringMatching(/not loaded/),
    });
  });

  it("unloads (disposing the pipeline) and clears the cache", async () => {
    const { host, replies, pipeline } = setup();
    await host.handle({ id: 1, type: "load", key, spec, device: "wasm" });
    const pipe = await pipeline.mock.results[0].value;
    await host.handle({ id: 2, type: "unload", key });
    expect(replies.at(-1)).toEqual({ id: 2, type: "result", data: true });
    expect(pipe.dispose).toHaveBeenCalledTimes(1);
    await host.handle({ id: 4, type: "run", key, skill: "summarize", input: { text: "A. B." } });
    expect(replies.at(-1)).toMatchObject({ id: 4, type: "error" });
    const del = vi.fn(async () => true);
    vi.stubGlobal("caches", { delete: del });
    await host.handle({ id: 3, type: "clear-cache" });
    expect(del).toHaveBeenCalledWith("transformers-cache");
    vi.unstubAllGlobals();
  });
});
