import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["esm"],
    dts: true,
    sourcemap: true,
    target: "es2022",
    // Keep one flat file so `new URL('./worker.js', import.meta.url)` resolves next to it.
    splitting: false,
    external: ["react", "react-dom", "@huggingface/transformers"],
    banner: { js: '"use client";' },
  },
  {
    entry: { worker: "src/worker/index.ts" },
    format: ["esm"],
    sourcemap: true,
    target: "es2022",
    splitting: false,
    external: ["@huggingface/transformers"],
  },
]);
