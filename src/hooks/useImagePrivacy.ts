import { useCallback, useState } from "react";
import { clampBox } from "../core/geometry";
import { toDrawable, toImagePayload } from "../core/media";
import type {
  ImageInput,
  ImagePrivacyOutput,
  ObjectDetectionOutput,
  PrivacyRegion,
} from "../core/types";
import { skillState } from "./state";
import { useSkill, type SkillState, type UseSkillConfig } from "./useSkill";

export interface PrivacyOptions {
  /** COCO labels to redact. Default: `['person']`. */
  labels?: string[];
  /** `blur` (default) or `pixelate`. */
  mode?: "blur" | "pixelate";
  /** Blur radius or pixel size, in px. Default: 24. */
  intensity?: number;
  /** Minimum detection score. Default: 0.6. */
  threshold?: number;
}

export interface UseImagePrivacyConfig extends UseSkillConfig<ImagePrivacyOutput>, PrivacyOptions {}

export interface UseImagePrivacyReturn extends SkillState {
  /** Detect and redact; returns a PNG data URL plus the redacted regions. */
  process: (image: ImageInput, options?: PrivacyOptions) => Promise<ImagePrivacyOutput>;
  /** Detect only. */
  detect: (image: ImageInput, options?: PrivacyOptions) => Promise<PrivacyRegion[]>;
  processedImage: string | null;
  detectedRegions: PrivacyRegion[] | null;
  wasProcessed: boolean;
  result: ImagePrivacyOutput | null;
}

/**
 * Redact people (or any COCO class) in an image before it is uploaded or shared.
 * Detection runs in the worker; blurring runs on a canvas, all on-device.
 *
 * Note: this detects whole objects — there is no dedicated face or
 * licence-plate model, so `person` blurs the whole person.
 */
export function useImagePrivacy(config: UseImagePrivacyConfig = {}): UseImagePrivacyReturn {
  const skill = useSkill<ImagePrivacyOutput>("detect", config);
  const { perform } = skill;
  const [lastRegions, setLastRegions] = useState<PrivacyRegion[] | null>(null);
  const { labels, mode, intensity, threshold } = config;
  const defaults: PrivacyOptions = { labels, mode, intensity, threshold };
  const defaultsKey = JSON.stringify(defaults);

  const findRegions = useCallback(
    async (run: <T>(input: unknown) => Promise<T>, image: ImageInput, opts: PrivacyOptions) => {
      const keep = new Set(opts.labels ?? ["person"]);
      const out = await run<ObjectDetectionOutput>({
        image: await toImagePayload(image),
        threshold: opts.threshold ?? 0.6,
      });
      return out.objects.filter((o) => keep.has(o.label));
    },
    [],
  );

  const process = useCallback(
    (image: ImageInput, options?: PrivacyOptions) =>
      perform(async (run, signal) => {
        const opts = { ...(JSON.parse(defaultsKey) as PrivacyOptions), ...options };
        const regions = await findRegions(run, image, opts);
        const drawable = await toDrawable(image);
        try {
          const canvas = document.createElement("canvas");
          canvas.width = drawable.width;
          canvas.height = drawable.height;
          const ctx = canvas.getContext("2d")!;
          ctx.drawImage(drawable.source, 0, 0);
          const size = Math.max(2, opts.intensity ?? 24);
          for (const region of regions) {
            const b = clampBox(region.box, canvas.width, canvas.height);
            const w = b.xmax - b.xmin;
            const h = b.ymax - b.ymin;
            if (w < 1 || h < 1) continue;
            if (opts.mode === "pixelate") {
              const small = document.createElement("canvas");
              small.width = Math.max(1, Math.round(w / size));
              small.height = Math.max(1, Math.round(h / size));
              small
                .getContext("2d")!
                .drawImage(canvas, b.xmin, b.ymin, w, h, 0, 0, small.width, small.height);
              ctx.imageSmoothingEnabled = false;
              ctx.drawImage(small, 0, 0, small.width, small.height, b.xmin, b.ymin, w, h);
              ctx.imageSmoothingEnabled = true;
            } else {
              ctx.save();
              ctx.beginPath();
              ctx.rect(b.xmin, b.ymin, w, h);
              ctx.clip();
              ctx.filter = `blur(${size}px)`;
              ctx.drawImage(canvas, 0, 0);
              ctx.restore();
            }
          }
          if (!signal.aborted) setLastRegions(regions);
          return {
            processedImage: canvas.toDataURL("image/png"),
            detectedRegions: regions,
            wasProcessed: regions.length > 0,
          };
        } finally {
          drawable.release();
        }
      }),
    [perform, findRegions, defaultsKey],
  );

  const detect = useCallback(
    (image: ImageInput, options?: PrivacyOptions) =>
      perform(
        async (run, signal) => {
          const regions = await findRegions(run, image, {
            ...(JSON.parse(defaultsKey) as PrivacyOptions),
            ...options,
          });
          if (!signal.aborted) setLastRegions(regions);
          return regions;
        },
        { keepResult: true },
      ),
    [perform, findRegions, defaultsKey],
  );

  const { reset: resetSkill } = skill;
  const reset = useCallback(() => {
    resetSkill();
    setLastRegions(null);
  }, [resetSkill]);

  return {
    ...skillState(skill),
    reset,
    process,
    detect,
    processedImage: skill.result?.processedImage ?? null,
    detectedRegions: lastRegions,
    wasProcessed: skill.result?.wasProcessed ?? false,
    result: skill.result,
  };
}
