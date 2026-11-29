import type { SkillState } from "./useSkill";

/** Copy the shared state fields out of a `useSkill` return value. */
export function skillState(s: SkillState): SkillState {
  return {
    status: s.status,
    progress: s.progress,
    isLoading: s.isLoading,
    isReady: s.isReady,
    error: s.error,
    load: s.load,
    abort: s.abort,
    reset: s.reset,
  };
}

/** Longest text accepted by text skills; models truncate far earlier, this guards memory. */
export const MAX_TEXT_LENGTH = 50_000;

export function requireText(text: unknown, name = "text", max = MAX_TEXT_LENGTH): string {
  if (typeof text !== "string" || !text.trim())
    throw new TypeError(`${name} must be a non-empty string`);
  if (text.length > max)
    throw new RangeError(`${name} is ${text.length} characters; the limit is ${max}`);
  return text;
}
