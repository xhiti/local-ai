/**
 * Starts the bundled inference worker.
 *
 * The `new Worker(new URL(..., import.meta.url))` expression must stay inline
 * and literal: Vite, webpack 5, Rspack, Parcel and Next.js detect exactly this
 * pattern and emit the worker as its own chunk. In the published package this
 * file is bundled into `dist/index.js`, next to `dist/worker.js`.
 */
export function createDefaultWorker(): Worker {
  return new Worker(new URL("./worker.js", import.meta.url), { type: "module", name: "local-ai" });
}
