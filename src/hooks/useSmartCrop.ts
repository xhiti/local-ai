import { useCallback } from "react";
import { computeSmartCrop, padBox } from "../core/geometry";
import { toDrawable, toImagePayload } from "../core/media";
import type { ImageInput, ObjectDetectionOutput, SmartCropOutput } from "../core/types";
import { skillState } from "./state";
import { useSkill, type RunFn, type SkillState, type UseSkillConfig } from "./useSkill";

export interface CropOptions {
  /** Width / height of the crop. Default: the hook's `defaultAspectRatio` (1). */
  aspectRatio?: number;
  /** Prefer subjects with these labels, e.g. `['person']`. */
  preferLabels?: string[];
}

export interface UseSmartCropConfig extends UseSkillConfig<SmartCropOutput> {
  defaultAspectRatio?: number;
}

export interface UseSmartCropReturn extends SkillState {
  /** Find the crop rectangle centred on the main subject. */
  getCrop: (image: ImageInput, options?: CropOptions) => Promise<SmartCropOutput>;
  /** Crop the image and return a PNG data URL, optionally resized to `outputWidth`. */
  cropImage: (
    image: ImageInput,
    options?: CropOptions & { outputWidth?: number },
  ) => Promise<string>;
  crop: SmartCropOutput | null;
  result: SmartCropOutput | null;
}

/**
 * Subject-aware cropping: detect objects, then fit the requested aspect ratio
 * around the most prominent one (score × area). Falls back to a centre crop.
 */
export function useSmartCrop(config: UseSmartCropConfig = {}): UseSmartCropReturn {
  const { defaultAspectRatio = 1 } = config;
  const skill = useSkill<SmartCropOutput>("detect", config);
  const { perform } = skill;

  const findCrop = useCallback(
    async (run: RunFn, payload: Blob | string, options: CropOptions) => {
      const out = await run<ObjectDetectionOutput>({ image: payload, threshold: 0.6 });
      const objects = out.objects.map((o) => ({ ...o, box: padBox(o.box, 0.1) }));
      return computeSmartCrop(
        objects,
        out.width,
        out.height,
        options.aspectRatio ?? defaultAspectRatio,
        options.preferLabels,
      );
    },
    [defaultAspectRatio],
  );

  const getCrop = useCallback(
    (image: ImageInput, options: CropOptions = {}) =>
      perform(async (run) => findCrop(run, await toImagePayload(image), options)),
    [perform, findCrop],
  );

  const cropImage = useCallback(
    async (image: ImageInput, options: CropOptions & { outputWidth?: number } = {}) => {
      const { outputWidth } = options;
      if (outputWidth !== undefined && !(Number.isFinite(outputWidth) && outputWidth > 0)) {
        throw new RangeError("outputWidth must be a positive number");
      }
      let dataUrl = "";
      // One snapshot is used for detection and drawing, so a playing video
      // cannot move between the two; failures surface through the hook state.
      await perform(async (run) => {
        const payload = await toImagePayload(image);
        const result = await findCrop(run, payload, options);
        const { crop } = result;
        const drawable = await toDrawable(payload);
        try {
          const scale = outputWidth ? outputWidth / crop.width : 1;
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(crop.width * scale));
          canvas.height = Math.max(1, Math.round(crop.height * scale));
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("Canvas 2D is not available");
          ctx.drawImage(
            drawable.source,
            crop.x,
            crop.y,
            crop.width,
            crop.height,
            0,
            0,
            canvas.width,
            canvas.height,
          );
          dataUrl = canvas.toDataURL("image/png");
        } finally {
          drawable.release();
        }
        return result;
      });
      return dataUrl;
    },
    [perform, findCrop],
  );

  return { ...skillState(skill), getCrop, cropImage, crop: skill.result, result: skill.result };
}
