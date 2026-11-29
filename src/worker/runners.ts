/**
 * One runner per skill: turn a structured-clone-safe payload into pipeline
 * arguments, run the pipeline and shape the output. Runners are pure apart
 * from the pipeline call, so they are unit-tested with a fake pipeline.
 */
import type { SkillType } from "../core/types";
import { encodeWav } from "../core/audio-encode";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Pipeline = (...args: any[]) => Promise<any>;

/** Converts an image payload (Blob or URL) into whatever the pipeline accepts. */
export type ImageReader = (image: Blob | string) => Promise<{ width: number; height: number }>;

export interface RunContext {
  pipe: Pipeline;
  readImage: ImageReader;
  /** Options from the model spec, merged into every pipeline call. */
  runOptions?: Record<string, unknown>;
}

export interface RunResult {
  data: unknown;
  transfer?: Transferable[];
}

type Runner = (ctx: RunContext, input: any) => Promise<RunResult>; // eslint-disable-line @typescript-eslint/no-explicit-any

const first = <T>(value: T | T[]): T => (Array.isArray(value) ? value[0] : value);

export const runners: Record<SkillType, Runner> = {
  async summarize(
    { pipe, runOptions },
    input: { text: string; maxLength?: number; minLength?: number },
  ) {
    const out = await pipe(input.text, {
      max_new_tokens: input.maxLength ?? 150,
      min_new_tokens: Math.min(input.minLength ?? 30, (input.maxLength ?? 150) - 1),
      do_sample: false,
      ...runOptions,
    });
    return { data: { summary: String(first(out)?.summary_text ?? "").trim() } };
  },

  async translate(
    { pipe, runOptions },
    input: { text: string; sourceLang: string; targetLang: string },
  ) {
    const out = await pipe(input.text, {
      src_lang: input.sourceLang,
      tgt_lang: input.targetLang,
      ...runOptions,
    });
    return { data: { translation: String(first(out)?.translation_text ?? "").trim() } };
  },

  async embed({ pipe, runOptions }, input: { texts: string[] }) {
    const tensor = await pipe(input.texts, { pooling: "mean", normalize: true, ...runOptions });
    const embeddings: number[][] = tensor.tolist();
    return { data: { embeddings } };
  },

  async transcribe(
    { pipe, runOptions },
    input: {
      audio: Float32Array;
      language?: string;
      task?: "transcribe" | "translate";
      timestamps?: boolean;
    },
  ) {
    const out = first(
      await pipe(input.audio, {
        language: input.language,
        task: input.task ?? "transcribe",
        return_timestamps: input.timestamps ?? false,
        chunk_length_s: 30,
        stride_length_s: 5,
        ...runOptions,
      }),
    );
    return {
      data: {
        text: String(out?.text ?? "").trim(),
        chunks: out?.chunks,
        duration: input.audio.length / 16_000,
      },
    };
  },

  async speak({ pipe, runOptions }, input: { text: string }) {
    const out = await pipe(input.text, { ...runOptions });
    const samples: Float32Array = out.audio;
    const sampleRate: number = out.sampling_rate;
    const wav = encodeWav(samples, sampleRate);
    return {
      data: { wav, sampleRate, duration: samples.length / sampleRate },
      transfer: [wav],
    };
  },

  async detect(
    { pipe, readImage, runOptions },
    input: { image: Blob | string; threshold?: number },
  ) {
    const image = await readImage(input.image);
    const started = performance.now();
    const out: Array<{ label: string; score: number; box: Record<string, number> }> = await pipe(
      image,
      {
        threshold: input.threshold ?? 0.5,
        percentage: false,
        ...runOptions,
      },
    );
    return {
      data: {
        objects: out.map(({ label, score, box }) => ({
          label,
          score,
          box: { xmin: box.xmin, ymin: box.ymin, xmax: box.xmax, ymax: box.ymax },
        })),
        width: image.width,
        height: image.height,
        processingTime: performance.now() - started,
      },
    };
  },

  async ocr(ctx, input: { image: Blob | string }) {
    return imageToText(ctx, input.image);
  },

  async "ocr-handwritten"(ctx, input: { image: Blob | string }) {
    return imageToText(ctx, input.image);
  },

  async caption(ctx, input: { image: Blob | string }) {
    return imageToText(ctx, input.image);
  },

  async classify(
    { pipe, runOptions },
    input: { text: string; labels: string[]; multiLabel?: boolean; hypothesisTemplate?: string },
  ) {
    const out = await pipe(input.text, input.labels, {
      multi_label: input.multiLabel ?? false,
      ...(input.hypothesisTemplate ? { hypothesis_template: input.hypothesisTemplate } : {}),
      ...runOptions,
    });
    const labels: string[] = out.labels;
    const scores: number[] = out.scores;
    return { data: { labels, scores } };
  },

  async answer({ pipe, runOptions }, input: { questions: string[]; context: string }) {
    const answers: Array<{ answer: string; score: number }> = [];
    for (const question of input.questions) {
      const out = first(await pipe(question, input.context, { ...runOptions }));
      answers.push({ answer: String(out?.answer ?? "").trim(), score: Number(out?.score ?? 0) });
    }
    return { data: { answers } };
  },
};

async function imageToText(
  { pipe, readImage, runOptions }: RunContext,
  source: Blob | string,
): Promise<RunResult> {
  const image = await readImage(source);
  const out = await pipe(image, { max_new_tokens: 64, ...runOptions });
  return { data: { text: String(first(out)?.generated_text ?? "").trim() } };
}
