import { useCallback } from "react";
import { computeSmartCrop, padBox } from "../core/geometry";
import { toDrawable, toImagePayload } from "../core/media";
import type { ImageInput, ObjectDetectionOutput, SmartCropOutput } from "../core/types";
import { skillState } from "./state";
import { useSkill, type SkillState, type UseSkillConfig } from "./useSkill";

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

  const getCrop = useCallback(
    (image: ImageInput, options: CropOptions = {}) =>
      perform(async (run) => {
        const out = await run<ObjectDetectionOutput>({
          image: await toImagePayload(image),
          threshold: 0.6,
        });
        const objects = out.objects.map((o) => ({ ...o, box: padBox(o.box, 0.1) }));
        return computeSmartCrop(
          objects,
          out.width,
          out.height,
          options.aspectRatio ?? defaultAspectRatio,
          options.preferLabels,
        );
      }),
    [perform, defaultAspectRatio],
  );

  const cropImage = useCallback(
    async (image: ImageInput, options: CropOptions & { outputWidth?: number } = {}) => {
      const { crop } = await getCrop(image, options);
      const drawable = await toDrawable(image);
      try {
        const scale = options.outputWidth ? options.outputWidth / crop.width : 1;
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(crop.width * scale);
        canvas.height = Math.round(crop.height * scale);
        canvas
          .getContext("2d")!
          .drawImage(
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
        return canvas.toDataURL("image/png");
      } finally {
        drawable.release();
      }
    },
    [getCrop],
  );

  return { ...skillState(skill), getCrop, cropImage, crop: skill.result, result: skill.result };
}
