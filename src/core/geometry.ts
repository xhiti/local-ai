import type { BoundingBox, DetectedObject, SmartCropOutput } from "./types";

/** Cosine similarity of two vectors (0 when either is all zeros). */
export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) throw new Error(`Vector length mismatch: ${a.length} vs ${b.length}`);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Clamp a box to the image and round it to whole pixels. */
export function clampBox(box: BoundingBox, width: number, height: number): BoundingBox {
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
  const xmin = clamp(Math.floor(Math.min(box.xmin, box.xmax)), width);
  const ymin = clamp(Math.floor(Math.min(box.ymin, box.ymax)), height);
  const xmax = clamp(Math.ceil(Math.max(box.xmin, box.xmax)), width);
  const ymax = clamp(Math.ceil(Math.max(box.ymin, box.ymax)), height);
  return { xmin, ymin, xmax: Math.max(xmin, xmax), ymax: Math.max(ymin, ymax) };
}

/** Grow a box by a fraction of its own size on every side. */
export function padBox(box: BoundingBox, fraction: number): BoundingBox {
  const dx = (box.xmax - box.xmin) * fraction;
  const dy = (box.ymax - box.ymin) * fraction;
  return { xmin: box.xmin - dx, ymin: box.ymin - dy, xmax: box.xmax + dx, ymax: box.ymax + dy };
}

/**
 * The largest crop of `aspectRatio` (width / height) that fits the image and is
 * centred on the most prominent subject (score × area). Falls back to a centre
 * crop when nothing was detected.
 */
export function computeSmartCrop(
  objects: DetectedObject[],
  width: number,
  height: number,
  aspectRatio: number,
  preferLabels?: string[],
): SmartCropOutput {
  if (!(aspectRatio > 0)) throw new RangeError("aspectRatio must be a positive number");

  let cropW = width;
  let cropH = width / aspectRatio;
  if (cropH > height) {
    cropH = height;
    cropW = height * aspectRatio;
  }

  const candidates = preferLabels?.length
    ? objects.filter((o) => preferLabels.includes(o.label))
    : objects;
  const subject = [...(candidates.length ? candidates : objects)].sort(
    (a, b) => b.score * area(b.box) - a.score * area(a.box),
  )[0];

  const cx = subject ? (subject.box.xmin + subject.box.xmax) / 2 : width / 2;
  const cy = subject ? (subject.box.ymin + subject.box.ymax) / 2 : height / 2;
  // Round the size first so the clamped position keeps the crop inside the image.
  const w = Math.min(width, Math.max(1, Math.round(cropW)));
  const h = Math.min(height, Math.max(1, Math.round(cropH)));
  const x = Math.round(Math.min(Math.max(cx - w / 2, 0), width - w));
  const y = Math.round(Math.min(Math.max(cy - h / 2, 0), height - h));

  return {
    crop: { x, y, width: w, height: h },
    subject: subject?.label,
    confidence: subject?.score ?? 0,
  };
}

function area(box: BoundingBox): number {
  return Math.max(0, box.xmax - box.xmin) * Math.max(0, box.ymax - box.ymin);
}
