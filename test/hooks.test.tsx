import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  AIStatus,
  LANGUAGE_CODES,
  LocalAIProvider,
  useA11yAutoAlt,
  useAIState,
  useClassify,
  useImagePrivacy,
  useJSONExtractor,
  useLocalTTS,
  useObjectDetection,
  useOCR,
  useSemanticSearch,
  useSmartCrop,
  useSummarize,
  useTranscribe,
  useTranslate,
} from "../src";
import { coerce, normalizeSchema } from "../src/hooks/useJSONExtractor";
import { stripFillers } from "../src/hooks/useTranscribe";
import { formatAlt } from "../src/hooks/useA11yAutoAlt";
import { createWorkerFactory } from "./helpers/fakes";

function setup(tier: "lite" | "standard" | "pro" = "lite") {
  const factory = createWorkerFactory();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <LocalAIProvider config={{ defaultTier: tier, createWorker: factory.createWorker }}>
      {children}
    </LocalAIProvider>
  );
  return { wrapper, ...factory };
}

async function ready<T>(hook: () => T, tier?: "lite" | "standard" | "pro") {
  const { wrapper, ...rest } = setup(tier);
  const view = renderHook(() => ({ hook: hook(), state: useAIState() }), { wrapper });
  await waitFor(() => expect(view.result.current.state.status).toBe("ready"));
  return { ...view, ...rest };
}

describe("provider", () => {
  it("throws a helpful error outside the provider", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderHook(() => useSummarize())).toThrow(/inside <LocalAIProvider>/);
    spy.mockRestore();
  });

  it("terminates the worker on unmount", async () => {
    const { result, unmount, workers } = await ready(() => null);
    expect(result.current.state.backend).toBe("wasm");
    unmount();
    expect(workers.every((w) => w.terminated)).toBe(true);
  });
});

describe("useSummarize", () => {
  it("downloads on first call, then reports success", async () => {
    const { result, pipeline } = await ready(() => useSummarize());
    expect(result.current.hook.status).toBe("idle");
    let summary = "";
    await act(async () => {
      summary = await result.current.hook.summarize(
        "Local models are private. They also work offline.",
      );
    });
    expect(summary).toBe("Local models are private.");
    expect(result.current.hook).toMatchObject({
      status: "success",
      isReady: true,
      progress: 100,
      summary,
    });
    expect(result.current.hook.result?.compressionRatio).toBeGreaterThan(1);
    expect(pipeline).toHaveBeenCalledTimes(1);
  });

  it("autoLoad preloads the model", async () => {
    const { result } = await ready(() => useSummarize({ autoLoad: true }));
    await waitFor(() => expect(result.current.hook.isReady).toBe(true));
    expect(result.current.hook.status).toBe("ready");
  });

  it("rejects invalid generation bounds and oversized text", async () => {
    const { result } = await ready(() => useSummarize());
    await act(async () => {
      await expect(
        result.current.hook.summarize("Text.", { maxLength: 5, minLength: 20 }),
      ).rejects.toThrow(/smaller than maxLength/);
      await expect(result.current.hook.summarize("x".repeat(50_001))).rejects.toThrow(/limit/);
    });
  });

  it("validates input and surfaces errors", async () => {
    const onError = vi.fn();
    const { result } = await ready(() => useSummarize({ onError }));
    await act(async () => {
      await expect(result.current.hook.summarize("  ")).rejects.toThrow(/non-empty/);
    });
    expect(result.current.hook.status).toBe("error");
    expect(onError).toHaveBeenCalled();
    act(() => result.current.hook.reset());
    expect(result.current.hook.error).toBeNull();
  });
});

describe("text skills", () => {
  it("translates with NLLB codes", async () => {
    const { result } = await ready(() => useTranslate());
    await act(async () => {
      await result.current.hook.translate("Good morning", LANGUAGE_CODES.albanian);
    });
    expect(result.current.hook.translation).toBe("[als_Latn] Good morning");
    await act(async () => {
      await expect(result.current.hook.translate("x", "fr")).rejects.toThrow(/NLLB language code/);
    });
  });

  it("classifies against config categories", async () => {
    const { result } = await ready(() => useClassify({ categories: ["billing", "bug"] }));
    await act(async () => {
      await result.current.hook.classify("A billing question");
    });
    expect(result.current.hook.category).toBe("billing");
    expect(result.current.hook.result?.allScores).toHaveLength(2);
    await act(async () => {
      await expect(result.current.hook.classify("x", ["one"])).rejects.toThrow(/two categories/);
    });
  });

  it("indexes once and searches by meaning", async () => {
    const { result, pipeline } = await ready(() => useSemanticSearch({ defaultThreshold: 0 }));
    const docs = [{ title: "zebra zoo" }, { title: "apple pie" }, { title: "banana bread" }];
    await act(async () => {
      await result.current.hook.index(docs);
    });
    expect(result.current.hook.indexedCount).toBe(3);
    let hits: Array<{ document: { title: string } }> = [];
    await act(async () => {
      hits = await result.current.hook.search("zoo zebra");
    });
    expect(hits[0].document.title).toBe("zebra zoo");
    await act(async () => {
      await result.current.hook.search("zoo zebra");
    });
    const embedCalls = pipeline.mock.results[0].value as Promise<ReturnType<typeof vi.fn>>;
    expect((await embedCalls).mock.calls).toHaveLength(2); // documents, then the query once
  });

  it("extracts typed fields and reports missing ones", async () => {
    const { result } = await ready(() => useJSONExtractor());
    let data: Record<string, unknown> = {};
    await act(async () => {
      data = await result.current.hook.extract("Hi, I am Ana Hoxha. Our budget is $12,500.", {
        name: "string",
        budget: "number",
        deadline: "date",
      });
    });
    expect(data).toEqual({ name: "Ana Hoxha", budget: 12500, deadline: null });
    expect(result.current.hook.missingFields).toEqual(["deadline"]);
  });
});

describe("audio and image skills", () => {
  it("transcribes samples and strips fillers", async () => {
    const { result } = await ready(() => useTranscribe({ removeFillers: true }));
    await act(async () => {
      await result.current.hook.transcribe(new Float32Array(1600));
    });
    expect(result.current.hook.transcript).toBe("heard 1600 samples");
    expect(result.current.hook.result?.duration).toBeCloseTo(0.1);
  });

  it("speaks to a WAV blob", async () => {
    URL.createObjectURL = vi.fn(() => "blob:tts");
    URL.revokeObjectURL = vi.fn();
    const { result } = await ready(() => useLocalTTS());
    await act(async () => {
      await result.current.hook.speak("Hello");
    });
    expect(result.current.hook.audio?.type).toBe("audio/wav");
    expect(result.current.hook.audioUrl).toBe("blob:tts");
  });

  it("detects, filters labels and crops around the subject", async () => {
    const { result } = await ready(() => ({
      detect: useObjectDetection({ labels: ["person"] }),
      crop: useSmartCrop(),
    }));
    await act(async () => {
      await result.current.hook.detect.detect("https://example.com/a.jpg");
    });
    expect(result.current.hook.detect.objects?.map((o) => o.label)).toEqual(["person"]);
    expect(result.current.hook.detect.dimensions).toEqual({ width: 100, height: 100 });
    await act(async () => {
      await result.current.hook.crop.getCrop(new Blob(), { aspectRatio: 0.5 });
    });
    expect(result.current.hook.crop.crop).toMatchObject({
      subject: "person",
      crop: { width: 50, height: 100 },
    });
  });

  it("reads text and drafts alt text", async () => {
    const { result } = await ready(() => ({ ocr: useOCR(), alt: useA11yAutoAlt() }));
    await act(async () => {
      await result.current.hook.ocr.extract(new Blob());
      await result.current.hook.alt.generate(new Blob());
    });
    expect(result.current.hook.ocr.text).toBe("TOTAL 12.50");
    expect(result.current.hook.alt.altText).toBe("A dog on a beach.");
  });

  it("detects privacy regions without a canvas", async () => {
    const { result } = await ready(() => useImagePrivacy());
    let regions: unknown[] = [];
    await act(async () => {
      regions = await result.current.hook.detect("https://example.com/a.jpg");
    });
    expect(regions).toHaveLength(1);
    expect(result.current.hook.detectedRegions).toHaveLength(1);
    expect(result.current.hook.processedImage).toBeNull();
  });
});

describe("helpers", () => {
  it("normalises schemas and coerces values", () => {
    expect(normalizeSchema(["firstName"])).toEqual([
      { field: "firstName", question: "What is the first name?", type: "string" },
    ]);
    expect(normalizeSchema({ total: "number", city: "Where do they live?" })).toEqual([
      { field: "total", question: "What is the total?", type: "number" },
      { field: "city", question: "Where do they live?", type: "string" },
    ]);
    expect(coerce("$1,250.50.", "number")).toBe(1250.5);
    expect(coerce("March 3, 2026", "date")).toBe("2026-03-03");
    expect(coerce("", "string")).toBeUndefined();
    expect(coerce("2026-03-03", "date")).toBe("2026-03-03");
    expect(coerce("next sprint-ish", "date")).toBeUndefined();
  });

  it("cleans transcripts and alt text", () => {
    expect(stripFillers("So um, I uh think hmm it works")).toBe("So I think it works");
    expect(formatAlt("  a cat   on a mat ")).toBe("A cat on a mat.");
  });
});

describe("AIStatus", () => {
  it("renders runtime and model state", async () => {
    const { wrapper } = setup();
    function Demo() {
      const { load } = useSummarize();
      return (
        <>
          <button onClick={() => void load()}>load</button>
          <AIStatus detailed />
        </>
      );
    }
    render(<Demo />, { wrapper });
    await screen.findByText(/Local AI: Ready/);
    act(() => screen.getByText("load").click());
    await screen.findByText("284 MB");
    expect(screen.getByText(/summarize/)).toBeTruthy();
  });
});
