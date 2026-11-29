import { useCallback } from "react";
import { toImagePayload } from "../core/media";
import type { ImageInput, OCROutput } from "../core/types";
import { skillState } from "./state";
import { useSkill, type SkillState, type UseSkillConfig } from "./useSkill";

export interface UseOCRConfig extends UseSkillConfig<OCROutput> {
  /** Use the handwriting model instead of the printed-text one. */
  handwriting?: boolean;
}

export interface UseOCRReturn extends SkillState {
  extract: (image: ImageInput) => Promise<string>;
  extractDetailed: (image: ImageInput) => Promise<OCROutput>;
  extractFromFile: (file: File) => Promise<string>;
  text: string | null;
  result: OCROutput | null;
}

/**
 * Text recognition with TrOCR. TrOCR reads **one line of text per image**:
 * crop to a line (a label, a serial number, a receipt total) for best results.
 */
export function useOCR(config: UseOCRConfig = {}): UseOCRReturn {
  const skill = useSkill<OCROutput>(config.handwriting ? "ocr-handwritten" : "ocr", config);
  const { perform } = skill;

  const extractDetailed = useCallback(
    (image: ImageInput) =>
      perform(async (run) => run<OCROutput>({ image: await toImagePayload(image) })),
    [perform],
  );
  const extract = useCallback(
    async (image: ImageInput) => (await extractDetailed(image)).text,
    [extractDetailed],
  );

  return {
    ...skillState(skill),
    extract,
    extractDetailed,
    extractFromFile: extract,
    text: skill.result?.text ?? null,
    result: skill.result,
  };
}
