import { useCallback } from "react";
import { toImagePayload } from "../core/media";
import type { CaptionOutput, ImageInput } from "../core/types";
import { skillState } from "./state";
import { useSkill, type SkillState, type UseSkillConfig } from "./useSkill";

export interface UseA11yAutoAltConfig extends UseSkillConfig<CaptionOutput> {
  /** Capitalise and end with a full stop. Default: true. */
  format?: boolean;
}

export interface UseA11yAutoAltReturn extends SkillState {
  generate: (image: ImageInput) => Promise<string>;
  /** Generate and set `alt` on the element in one step. */
  applyTo: (img: HTMLImageElement) => Promise<string>;
  altText: string | null;
  result: CaptionOutput | null;
}

export function formatAlt(text: string): string {
  const t = text.trim().replace(/\s+/g, " ");
  if (!t) return t;
  const sentence = t[0].toUpperCase() + t.slice(1);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

/**
 * Draft alt text for images with a ViT-GPT2 captioning model.
 * Review drafts before publishing — captions describe, they do not interpret.
 */
export function useA11yAutoAlt(config: UseA11yAutoAltConfig = {}): UseA11yAutoAltReturn {
  const { format = true } = config;
  const skill = useSkill<CaptionOutput>("caption", config);
  const { perform } = skill;

  const generate = useCallback(
    async (image: ImageInput) =>
      (
        await perform(async (run) => {
          const out = await run<CaptionOutput>({ image: await toImagePayload(image) });
          return { text: format ? formatAlt(out.text) : out.text };
        })
      ).text,
    [perform, format],
  );

  const applyTo = useCallback(
    async (img: HTMLImageElement) => {
      const alt = await generate(img);
      img.alt = alt;
      return alt;
    },
    [generate],
  );

  return {
    ...skillState(skill),
    generate,
    applyTo,
    altText: skill.result?.text ?? null,
    result: skill.result,
  };
}
