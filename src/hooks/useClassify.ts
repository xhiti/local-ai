import { useCallback } from "react";
import type { ClassifyOutput } from "../core/types";
import { requireText, skillState } from "./state";
import { useSkill, type SkillState, type UseSkillConfig } from "./useSkill";

/** Each category costs one model pass, so the list is capped. */
export const MAX_CATEGORIES = 50;

export interface UseClassifyConfig extends UseSkillConfig<ClassifyOutput> {
  /** Labels used when a call does not pass any. */
  categories?: string[];
  /** Score each label independently instead of as one distribution. */
  multiLabel?: boolean;
  /** NLI hypothesis, `{}` is replaced by the label. Default: `This example is {}.` */
  hypothesisTemplate?: string;
}

export interface UseClassifyReturn extends SkillState {
  classify: (text: string, categories?: string[]) => Promise<string>;
  classifyWithScore: (
    text: string,
    categories?: string[],
  ) => Promise<{ category: string; confidence: number }>;
  classifyDetailed: (text: string, categories?: string[]) => Promise<ClassifyOutput>;
  category: string | null;
  confidence: number | null;
  result: ClassifyOutput | null;
}

/**
 * Zero-shot text classification: pick labels at call time, no training.
 *
 * @example
 * const { classify } = useClassify({ categories: ['billing', 'bug', 'feature request'] });
 * await classify('I was charged twice this month'); // "billing"
 */
export function useClassify(config: UseClassifyConfig = {}): UseClassifyReturn {
  const { categories: defaultCategories, multiLabel, hypothesisTemplate } = config;
  const skill = useSkill<ClassifyOutput>("classify", config);
  const { perform } = skill;

  const classifyDetailed = useCallback(
    (text: string, categories = defaultCategories) =>
      perform(async (run) => {
        requireText(text);
        const labels = [...new Set((categories ?? []).map((c) => c.trim()).filter(Boolean))];
        if (labels.length < 2 && !multiLabel) throw new TypeError("Pass at least two categories");
        if (!labels.length) throw new TypeError("Pass at least one category");
        // Zero-shot runs one NLI pass per label.
        if (labels.length > MAX_CATEGORIES)
          throw new RangeError(`Pass at most ${MAX_CATEGORIES} categories`);
        const out = await run<{ labels: string[]; scores: number[] }>({
          text,
          labels,
          multiLabel,
          hypothesisTemplate,
        });
        return {
          category: out.labels[0],
          confidence: out.scores[0],
          allScores: out.labels.map((category, i) => ({ category, score: out.scores[i] })),
        };
      }),
    [perform, defaultCategories, multiLabel, hypothesisTemplate],
  );

  const classifyWithScore = useCallback(
    async (text: string, categories?: string[]) => {
      const { category, confidence } = await classifyDetailed(text, categories);
      return { category, confidence };
    },
    [classifyDetailed],
  );

  const classify = useCallback(
    async (text: string, categories?: string[]) =>
      (await classifyDetailed(text, categories)).category,
    [classifyDetailed],
  );

  return {
    ...skillState(skill),
    classify,
    classifyWithScore,
    classifyDetailed,
    category: skill.result?.category ?? null,
    confidence: skill.result?.confidence ?? null,
    result: skill.result,
  };
}
