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

export function requireText(text: unknown, name = "text"): string {
  if (typeof text !== "string" || !text.trim())
    throw new TypeError(`${name} must be a non-empty string`);
  return text;
}
