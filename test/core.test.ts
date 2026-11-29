import { encodeWav } from "../src/core/audio-encode";
import { recommendTier, resolveBackend } from "../src/core/device";
import { clampBox, computeSmartCrop, cosineSimilarity, padBox } from "../src/core/geometry";
import { mixDown } from "../src/core/media";
import {
  MODEL_REGISTRY,
  SKILLS,
  TIERS,
  formatModelSize,
  modelKey,
  resolveModel,
} from "../src/core/registry";

describe("registry", () => {
  it("defines every tier for every skill", () => {
    for (const skill of SKILLS) {
      for (const tier of TIERS) {
        const spec = MODEL_REGISTRY[skill][tier];
        expect(spec.model).toMatch(/^[\w-]+\/[\w.-]+$/);
        expect(spec.sizeMB).toBeGreaterThan(0);
      }
    }
  });

  it("never lists a bigger model on a lower tier", () => {
    for (const skill of SKILLS) {
      const [lite, standard, pro] = TIERS.map((t) => MODEL_REGISTRY[skill][t].sizeMB);
      expect(lite).toBeLessThanOrEqual(standard);
      expect(standard).toBeLessThanOrEqual(pro);
    }
  });

  it("applies overrides and rejects unknown skills", () => {
    expect(resolveModel("embed", "lite", { model: "Xenova/multilingual-e5-small" }).model).toBe(
      "Xenova/multilingual-e5-small",
    );
    expect(() => resolveModel("nope" as never, "lite")).toThrow(/Unknown skill/);
    // A different model must not inherit the registry model's options.
    expect(
      resolveModel("speak", "pro", { model: "Xenova/mms-tts-eng" }).runOptions,
    ).toBeUndefined();
    expect(resolveModel("speak", "pro", { sizeMB: 1 }).runOptions).toBeDefined();
  });

  it("keys models by weights, device and precision", () => {
    const spec = MODEL_REGISTRY.summarize.lite;
    expect(modelKey(spec, "wasm")).toBe("summarization|Xenova/distilbart-cnn-6-6|wasm|q8");
    expect(modelKey(spec, "webgpu")).toBe("summarization|Xenova/distilbart-cnn-6-6|webgpu|fp32");
    expect(modelKey(MODEL_REGISTRY.translate.lite, "wasm")).toBe(
      modelKey(MODEL_REGISTRY.translate.standard, "wasm"),
    );
  });

  it("formats sizes", () => {
    expect(formatModelSize(43)).toBe("43 MB");
    expect(formatModelSize(1335)).toBe("1.3 GB");
  });
});

describe("device", () => {
  it("recommends a tier from memory and cores", () => {
    expect(recommendTier({ webgpu: false, memoryGB: 2, cpuCores: 8 })).toBe("lite");
    expect(recommendTier({ webgpu: true, memoryGB: 16, cpuCores: 8 })).toBe("pro");
    expect(recommendTier({ webgpu: false, memoryGB: null, cpuCores: 8 })).toBe("standard");
  });

  it("falls back to wasm without WebGPU", () => {
    const both = { webgpu: true, wasm: true };
    expect(resolveBackend("auto", { webgpu: false, wasm: true })).toBe("wasm");
    expect(resolveBackend("webgpu", { webgpu: false, wasm: true })).toBe("wasm");
    expect(resolveBackend("auto", both)).toBe("webgpu");
    expect(resolveBackend("wasm", both)).toBe("wasm");
    expect(resolveBackend("wasm", { webgpu: true, wasm: false })).toBe("webgpu");
  });
});

describe("geometry", () => {
  it("computes cosine similarity", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
    expect(() => cosineSimilarity([1], [1, 2])).toThrow(/mismatch/);
  });

  it("clamps and pads boxes", () => {
    expect(clampBox({ xmin: 150, ymin: 120, xmax: 180, ymax: 140 }, 100, 100)).toEqual({
      xmin: 100,
      ymin: 100,
      xmax: 100,
      ymax: 100,
    });
    expect(clampBox({ xmin: -5, ymin: 2.4, xmax: 120, ymax: 50.2 }, 100, 100)).toEqual({
      xmin: 0,
      ymin: 2,
      xmax: 100,
      ymax: 51,
    });
    expect(padBox({ xmin: 10, ymin: 10, xmax: 20, ymax: 30 }, 0.5)).toEqual({
      xmin: 5,
      ymin: 0,
      xmax: 25,
      ymax: 40,
    });
  });

  it("centres the crop on the most prominent subject and stays inside the image", () => {
    const objects = [
      { label: "cup", score: 0.99, box: { xmin: 0, ymin: 0, xmax: 10, ymax: 10 } },
      { label: "person", score: 0.9, box: { xmin: 700, ymin: 100, xmax: 900, ymax: 500 } },
    ];
    const { crop, subject } = computeSmartCrop(objects, 1000, 600, 1);
    expect(subject).toBe("person");
    expect(crop).toEqual({ x: 400, y: 0, width: 600, height: 600 });
    expect(computeSmartCrop(objects, 1000, 600, 1, ["cup"]).crop.x).toBe(0);
  });

  it("keeps rounded crops inside the image", () => {
    const edge = [{ label: "x", score: 1, box: { xmin: 95, ymin: 0, xmax: 100, ymax: 3 } }];
    const { crop } = computeSmartCrop(edge, 101, 3, 1.5);
    expect(crop.x + crop.width).toBeLessThanOrEqual(101);
    expect(crop.width).toBeGreaterThan(0);
    expect(computeSmartCrop([], 10, 10, 1000).crop.height).toBe(1);
  });

  it("falls back to a centre crop", () => {
    expect(computeSmartCrop([], 1000, 500, 16 / 9).crop).toEqual({
      x: 56,
      y: 0,
      width: 889,
      height: 500,
    });
    expect(() => computeSmartCrop([], 10, 10, 0)).toThrow(RangeError);
  });
});

describe("audio", () => {
  it("encodes a valid 16-bit mono WAV", () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 2]), 22050);
    const view = new DataView(wav);
    const text = (o: number) => String.fromCharCode(...new Uint8Array(wav, o, 4));
    expect(text(0)).toBe("RIFF");
    expect(text(8)).toBe("WAVE");
    expect(view.getUint32(24, true)).toBe(22050);
    expect(view.getUint32(40, true)).toBe(8);
    expect([1, 2, 3].map((i) => view.getInt16(44 + i * 2, true))).toEqual([32767, -32768, 32767]);
  });

  it("mixes channels down to mono", () => {
    expect(Array.from(mixDown([new Float32Array([1, 0]), new Float32Array([0, 1])]))).toEqual([
      0.5, 0.5,
    ]);
  });
});
