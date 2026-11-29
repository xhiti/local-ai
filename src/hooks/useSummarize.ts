import { useCallback } from "react";
import type { SummarizeInput, SummarizeOutput } from "../core/types";
import { requireText, skillState } from "./state";
import { useSkill, type SkillState, type UseSkillConfig } from "./useSkill";

export type UseSummarizeConfig = UseSkillConfig<SummarizeOutput>;

export interface SummarizeOptions {
  /** Maximum new tokens in the summary. Default: 150. */
  maxLength?: number;
  /** Minimum new tokens in the summary. Default: 30. */
  minLength?: number;
}

export interface UseSummarizeReturn extends SkillState {
  summarize: (text: string, options?: SummarizeOptions) => Promise<string>;
  summarizeDetailed: (input: SummarizeInput) => Promise<SummarizeOutput>;
  summary: string | null;
  result: SummarizeOutput | null;
}

/**
 * Abstractive summarisation with DistilBART / BART-CNN.
 *
 * @example
 * const { summarize, summary, isLoading } = useSummarize();
 * await summarize(article, { maxLength: 80 });
 */
export function useSummarize(config: UseSummarizeConfig = {}): UseSummarizeReturn {
  const skill = useSkill<SummarizeOutput>("summarize", config);
  const { perform } = skill;

  const summarizeDetailed = useCallback(
    (input: SummarizeInput) =>
      perform(async (run) => {
        const text = requireText(input.text);
        const { maxLength, minLength } = input;
        for (const [name, value] of [
          ["maxLength", maxLength],
          ["minLength", minLength],
        ] as const) {
          if (value !== undefined && !(Number.isInteger(value) && value > 0))
            throw new RangeError(`${name} must be a positive integer`);
        }
        if ((minLength ?? 30) >= (maxLength ?? 150))
          throw new RangeError("minLength must be smaller than maxLength");
        const { summary } = await run<{ summary: string }>({
          text,
          maxLength: input.maxLength,
          minLength: input.minLength,
        });
        return {
          summary,
          originalLength: text.length,
          summaryLength: summary.length,
          compressionRatio: summary.length ? text.length / summary.length : 0,
        };
      }),
    [perform],
  );

  const summarize = useCallback(
    async (text: string, options?: SummarizeOptions) =>
      (await summarizeDetailed({ text, ...options })).summary,
    [summarizeDetailed],
  );

  return {
    ...skillState(skill),
    summarize,
    summarizeDetailed,
    summary: skill.result?.summary ?? null,
    result: skill.result,
  };
}
