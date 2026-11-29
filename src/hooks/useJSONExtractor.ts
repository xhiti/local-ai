import { useCallback } from "react";
import type { JSONExtractOutput } from "../core/types";
import { requireText, skillState } from "./state";
import { useSkill, type SkillState, type UseSkillConfig } from "./useSkill";

export type FieldType = "string" | "number" | "date";

export interface FieldSpec {
  /** Question asked of the text. Default: "What is the <field name>?" */
  question?: string;
  type?: FieldType;
}

/**
 * Fields to extract: a list of names, or a map of name → type, question, or
 * `FieldSpec`. A string value that is not a type name is used as the question.
 */
export type SchemaDefinition = string[] | Record<string, FieldType | string | FieldSpec>;

export interface UseJSONExtractorConfig extends UseSkillConfig<JSONExtractOutput> {
  schema?: SchemaDefinition;
  /** Answers scoring below this are reported as missing. Default: 0.1. */
  minScore?: number;
}

export interface UseJSONExtractorReturn extends SkillState {
  extract: <T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    schema?: SchemaDefinition,
  ) => Promise<T>;
  extractDetailed: <T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    schema?: SchemaDefinition,
  ) => Promise<JSONExtractOutput<T>>;
  data: Record<string, unknown> | null;
  confidence: number | null;
  missingFields: string[] | null;
  result: JSONExtractOutput | null;
}

const TYPES: readonly string[] = ["string", "number", "date"];

const humanize = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .trim();

/** Normalise a schema into `[field, question, type]` tuples. */
export function normalizeSchema(
  schema: SchemaDefinition,
): Array<{ field: string; question: string; type: FieldType }> {
  const entries: Array<[string, FieldType | string | FieldSpec]> = Array.isArray(schema)
    ? schema.map((f) => [f, "string"])
    : Object.entries(schema);
  return entries.map(([field, value]) => {
    const spec: FieldSpec =
      typeof value === "string"
        ? TYPES.includes(value)
          ? { type: value as FieldType }
          : { question: value }
        : value;
    return {
      field,
      question: spec.question ?? `What is the ${humanize(field)}?`,
      type: spec.type ?? "string",
    };
  });
}

/** Coerce an extracted answer to its field type; `undefined` when it cannot be. */
export function coerce(answer: string, type: FieldType): string | number | undefined {
  const text = answer.trim().replace(/[.,;:]$/, "");
  if (!text) return undefined;
  if (type === "number") {
    const match = text.replace(/(\d)[,\s](?=\d{3}\b)/g, "$1").match(/-?\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : undefined;
  }
  if (type === "date") {
    // A date-only ISO string is a calendar date; Date.parse would read it as UTC midnight.
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) return iso[0];
    const time = Date.parse(text);
    if (Number.isNaN(time)) return undefined;
    const d = new Date(time);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  return text;
}

/**
 * Pull structured fields out of free text with an extractive QA model:
 * one question per field, answered from the text itself (never invented).
 *
 * @example
 * const { extract } = useJSONExtractor();
 * await extract(email, { name: 'string', company: 'string', budget: 'number' });
 */
export function useJSONExtractor(config: UseJSONExtractorConfig = {}): UseJSONExtractorReturn {
  const { schema: defaultSchema, minScore = 0.1 } = config;
  const skill = useSkill<JSONExtractOutput>("answer", config);
  const { perform } = skill;
  const schemaKey = defaultSchema ? JSON.stringify(defaultSchema) : "";

  const extractDetailed = useCallback(
    <T extends Record<string, unknown>>(text: string, schema?: SchemaDefinition) =>
      perform(async (run) => {
        requireText(text);
        const resolved =
          schema ?? (schemaKey ? (JSON.parse(schemaKey) as SchemaDefinition) : undefined);
        if (!resolved) throw new TypeError("Pass a schema to extract() or the hook config");
        const fields = normalizeSchema(resolved);
        if (!fields.length) throw new TypeError("The schema has no fields");
        const { answers } = await run<{ answers: Array<{ answer: string; score: number }> }>({
          questions: fields.map((f) => f.question),
          context: text,
        });
        const data: Record<string, unknown> = {};
        const missingFields: string[] = [];
        const scores: number[] = [];
        fields.forEach((f, i) => {
          const { answer, score } = answers[i];
          const value = score >= minScore ? coerce(answer, f.type) : undefined;
          if (value === undefined) {
            data[f.field] = null;
            missingFields.push(f.field);
          } else {
            data[f.field] = value;
            scores.push(score);
          }
        });
        return {
          data,
          confidence: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0,
          missingFields,
        };
      }) as Promise<JSONExtractOutput<T>>,
    [perform, schemaKey, minScore],
  );

  const extract = useCallback(
    async <T extends Record<string, unknown>>(text: string, schema?: SchemaDefinition) =>
      (await extractDetailed<T>(text, schema)).data,
    [extractDetailed],
  );

  return {
    ...skillState(skill),
    extract,
    extractDetailed,
    data: skill.result?.data ?? null,
    confidence: skill.result?.confidence ?? null,
    missingFields: skill.result?.missingFields ?? null,
    result: skill.result,
  };
}
