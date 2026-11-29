import { useCallback, useRef, useState } from "react";
import { cosineSimilarity } from "../core/geometry";
import type { SemanticSearchOutput, SemanticSearchResult } from "../core/types";
import { MAX_TEXT_LENGTH, requireText, skillState } from "./state";
import { useSkill, type RunFn, type SkillState, type UseSkillConfig } from "./useSkill";

type Doc = Record<string, unknown> | string;

export interface SearchOptions {
  /** Maximum results. Default: the hook's `defaultTopK` (5). */
  topK?: number;
  /** Minimum cosine similarity, -1…1. Default: the hook's `defaultThreshold` (0.3). */
  threshold?: number;
  /** Object fields to embed. Default: every string field. */
  searchFields?: string[];
}

export interface UseSemanticSearchConfig extends UseSkillConfig<SemanticSearchOutput<Doc>> {
  defaultTopK?: number;
  defaultThreshold?: number;
  /** Documents embedded per worker call. Default: 32. */
  batchSize?: number;
}

export interface UseSemanticSearchReturn extends SkillState {
  /** Search `documents`, or the indexed documents when omitted. */
  search: <T extends Doc>(
    query: string,
    documents?: T[],
    options?: SearchOptions,
  ) => Promise<SemanticSearchResult<T>[]>;
  searchDetailed: <T extends Doc>(
    query: string,
    documents?: T[],
    options?: SearchOptions,
  ) => Promise<SemanticSearchOutput<T>>;
  /** Embed documents once so later searches only embed the query. */
  index: (documents: Doc[], options?: Pick<SearchOptions, "searchFields">) => Promise<void>;
  clearIndex: () => void;
  /** Raw embeddings, e.g. to store them yourself. */
  embed: (texts: string[]) => Promise<number[][]>;
  indexedCount: number;
  results: SemanticSearchResult<Doc>[] | null;
  result: SemanticSearchOutput<Doc> | null;
}

/** Text used to embed a document. */
export function documentText(doc: Doc, fields?: string[]): string {
  if (typeof doc === "string") return doc;
  const keys = fields ?? Object.keys(doc);
  return keys
    .map((k) => doc[k])
    .filter((v): v is string | number => typeof v === "string" || typeof v === "number")
    .join(" \n")
    .trim();
}

/**
 * Meaning-based search over your own data with sentence embeddings.
 * Embeddings are cached per text, so repeated searches are cheap.
 *
 * @example
 * const { index, search } = useSemanticSearch();
 * await index(products);
 * const hits = await search('something warm for winter');
 */
export function useSemanticSearch(config: UseSemanticSearchConfig = {}): UseSemanticSearchReturn {
  const { defaultTopK = 5, defaultThreshold = 0.3, batchSize = 32 } = config;
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new RangeError("batchSize must be a positive integer");
  }
  const skill = useSkill<SemanticSearchOutput<Doc>>("embed", config);
  const { perform, abort } = skill;
  const indexGeneration = useRef(0);
  const cache = useRef(new Map<string, number[]>());
  const indexed = useRef<{ docs: Doc[]; vectors: number[][] } | null>(null);
  const [indexedCount, setIndexedCount] = useState(0);

  const embedWith = useCallback(
    async (run: RunFn, texts: string[]): Promise<number[][]> => {
      for (const t of texts) {
        if (t.length > MAX_TEXT_LENGTH)
          throw new RangeError(`A text is ${t.length} characters; the limit is ${MAX_TEXT_LENGTH}`);
      }
      const missing = [...new Set(texts.filter((t) => !cache.current.has(t)))];
      for (let i = 0; i < missing.length; i += batchSize) {
        const batch = missing.slice(i, i + batchSize);
        const { embeddings } = await run<{ embeddings: number[][] }>({ texts: batch });
        batch.forEach((t, j) => cache.current.set(t, embeddings[j]));
      }
      return texts.map((t) => cache.current.get(t)!);
    },
    [batchSize],
  );

  const embed = useCallback(
    (texts: string[]) => perform((run) => embedWith(run, texts), { keepResult: true }),
    [perform, embedWith],
  );

  const index = useCallback(
    async (documents: Doc[], options?: Pick<SearchOptions, "searchFields">) => {
      // Snapshot so later mutation of the caller's array cannot desync docs and vectors.
      const docs = [...documents];
      const generation = ++indexGeneration.current;
      const vectors = await embed(docs.map((d) => documentText(d, options?.searchFields)));
      if (generation !== indexGeneration.current) return; // cleared or re-indexed meanwhile
      indexed.current = { docs, vectors };
      setIndexedCount(docs.length);
    },
    [embed],
  );

  const clearIndex = useCallback(() => {
    indexGeneration.current++;
    abort();
    indexed.current = null;
    cache.current.clear();
    setIndexedCount(0);
  }, [abort]);

  const searchDetailed = useCallback(
    <T extends Doc>(query: string, documents?: T[], options: SearchOptions = {}) =>
      perform(async (run) => {
        requireText(query, "query");
        const started = performance.now();
        let docs: Doc[];
        let vectors: number[][];
        if (documents) {
          docs = documents;
          vectors = await embedWith(
            run,
            documents.map((d) => documentText(d, options.searchFields)),
          );
        } else if (indexed.current) {
          ({ docs, vectors } = indexed.current);
        } else {
          throw new Error("Pass documents or call index() first");
        }
        const [q] = await embedWith(run, [query]);
        const threshold = options.threshold ?? defaultThreshold;
        const topK = options.topK ?? defaultTopK;
        if (!Number.isInteger(topK) || topK < 0)
          throw new RangeError("topK must be a non-negative integer");
        const results = docs
          .map((document, i) => ({ document, index: i, score: cosineSimilarity(q, vectors[i]) }))
          .filter((r) => r.score >= threshold)
          .sort((a, b) => b.score - a.score)
          .slice(0, topK);
        return { results, totalDocuments: docs.length, searchTime: performance.now() - started };
      }) as Promise<SemanticSearchOutput<T>>,
    [perform, embedWith, defaultThreshold, defaultTopK],
  );

  const search = useCallback(
    async <T extends Doc>(query: string, documents?: T[], options?: SearchOptions) =>
      (await searchDetailed(query, documents, options)).results,
    [searchDetailed],
  );

  return {
    ...skillState(skill),
    search,
    searchDetailed,
    index,
    clearIndex,
    embed,
    indexedCount,
    results: skill.result?.results ?? null,
    result: skill.result,
  };
}
