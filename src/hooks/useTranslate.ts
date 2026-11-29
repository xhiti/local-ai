import { useCallback } from "react";
import type { TranslateInput, TranslateOutput } from "../core/types";
import { requireText, skillState } from "./state";
import { useSkill, type SkillState, type UseSkillConfig } from "./useSkill";

/** Common NLLB-200 language codes. Any FLORES-200 code works. */
export const LANGUAGE_CODES = {
  albanian: "als_Latn",
  arabic: "arb_Arab",
  bengali: "ben_Beng",
  chinese: "zho_Hans",
  chineseTraditional: "zho_Hant",
  czech: "ces_Latn",
  danish: "dan_Latn",
  dutch: "nld_Latn",
  english: "eng_Latn",
  finnish: "fin_Latn",
  french: "fra_Latn",
  german: "deu_Latn",
  greek: "ell_Grek",
  hebrew: "heb_Hebr",
  hindi: "hin_Deva",
  hungarian: "hun_Latn",
  indonesian: "ind_Latn",
  italian: "ita_Latn",
  japanese: "jpn_Jpan",
  korean: "kor_Hang",
  norwegian: "nob_Latn",
  persian: "pes_Arab",
  polish: "pol_Latn",
  portuguese: "por_Latn",
  romanian: "ron_Latn",
  russian: "rus_Cyrl",
  serbian: "srp_Cyrl",
  spanish: "spa_Latn",
  swahili: "swh_Latn",
  swedish: "swe_Latn",
  thai: "tha_Thai",
  turkish: "tur_Latn",
  ukrainian: "ukr_Cyrl",
  urdu: "urd_Arab",
  vietnamese: "vie_Latn",
} as const;

export interface UseTranslateConfig extends UseSkillConfig<TranslateOutput> {
  /** Source language when a call does not pass one. Default: `eng_Latn`. */
  defaultSourceLang?: string;
}

export interface UseTranslateReturn extends SkillState {
  translate: (text: string, targetLang: string, sourceLang?: string) => Promise<string>;
  translateDetailed: (input: TranslateInput) => Promise<TranslateOutput>;
  translation: string | null;
  result: TranslateOutput | null;
}

const FLORES_CODE = /^[a-z]{3}_[A-Z][a-z]{3}$/;

/**
 * Translation between 200 languages with NLLB-200 (distilled 600M).
 *
 * @example
 * const { translate } = useTranslate();
 * await translate('Good morning', LANGUAGE_CODES.albanian);
 */
export function useTranslate(config: UseTranslateConfig = {}): UseTranslateReturn {
  const { defaultSourceLang = LANGUAGE_CODES.english } = config;
  const skill = useSkill<TranslateOutput>("translate", config);
  const { perform } = skill;

  const translateDetailed = useCallback(
    (input: TranslateInput) =>
      perform(async (run) => {
        const text = requireText(input.text);
        const sourceLang = input.sourceLang ?? defaultSourceLang;
        for (const code of [sourceLang, input.targetLang]) {
          if (!FLORES_CODE.test(code)) {
            throw new TypeError(
              `"${code}" is not an NLLB language code (expected e.g. "fra_Latn")`,
            );
          }
        }
        const { translation } = await run<{ translation: string }>({
          text,
          sourceLang,
          targetLang: input.targetLang,
        });
        return { translation, sourceLang, targetLang: input.targetLang };
      }),
    [perform, defaultSourceLang],
  );

  const translate = useCallback(
    async (text: string, targetLang: string, sourceLang?: string) =>
      (await translateDetailed({ text, targetLang, sourceLang })).translation,
    [translateDetailed],
  );

  return {
    ...skillState(skill),
    translate,
    translateDetailed,
    translation: skill.result?.translation ?? null,
    result: skill.result,
  };
}
