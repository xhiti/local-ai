# Contributing

Thanks for helping improve local-ai.

## Setup

```bash
git clone https://github.com/xhiti/local-ai.git
cd local-ai
npm ci --ignore-scripts
npm run check
```

`--ignore-scripts` skips the native download of `onnxruntime-node`, which only Node consumers of
transformers.js need.

## Branches and releases

| Branch        | Purpose                                            |
| ------------- | -------------------------------------------------- |
| `development` | Integration branch — open pull requests against it |
| `staging`     | Release candidate                                  |
| `production`  | Released code; every push publishes to npm         |
| `main`        | Mirrors `production`                               |

1. Branch from `development`, open a PR, wait for CI.
2. Promote `development` → `staging` → `production` with pull requests.
3. Bump `version` in `package.json` and add a `CHANGELOG.md` entry before merging to `production`.
   The publish workflow skips versions that are already on npm, tags `vX.Y.Z` and creates the
   GitHub release.

## Adding or changing a model

- Confirm the repository exists on the Hub with ONNX weights for the precision you list
  (`onnx/model_quantized.onnx` for `q8`, `_fp16`, `_q4`, or no suffix for `fp32`).
- Record the summed size of those ONNX files as `sizeMB`.
- Keep tiers ordered: `lite` ≤ `standard` ≤ `pro` in size (a test enforces this).

## Code style

Prettier formats everything (`npm run format`). Keep runners in `src/worker/runners.ts` pure apart
from the pipeline call so they stay unit-testable.
