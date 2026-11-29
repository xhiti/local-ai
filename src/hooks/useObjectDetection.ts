import { useCallback, useEffect, useRef, useState } from "react";
import { toImagePayload } from "../core/media";
import type { DetectedObject, ImageInput, ObjectDetectionOutput } from "../core/types";
import { skillState } from "./state";
import { useSkill, type SkillState, type UseSkillConfig } from "./useSkill";

export interface UseObjectDetectionConfig extends UseSkillConfig<ObjectDetectionOutput> {
  /** Minimum score, 0–1. Default: 0.5. */
  threshold?: number;
  /** Keep only these COCO labels (e.g. `['person', 'car']`). */
  labels?: string[];
}

export interface UseObjectDetectionReturn extends SkillState {
  detect: (image: ImageInput, threshold?: number) => Promise<DetectedObject[]>;
  detectDetailed: (image: ImageInput, threshold?: number) => Promise<ObjectDetectionOutput>;
  /** Run detection on a playing `<video>` (e.g. a webcam) at up to `fps` frames per second. */
  startWebcam: (video: HTMLVideoElement, fps?: number) => void;
  stopWebcam: () => void;
  isDetecting: boolean;
  objects: DetectedObject[] | null;
  dimensions: { width: number; height: number } | null;
  result: ObjectDetectionOutput | null;
}

/**
 * Object detection (COCO's 80 classes) with YOLOS / DETR. Boxes are in pixels.
 *
 * @example
 * const { detect, objects } = useObjectDetection({ labels: ['person'] });
 */
export function useObjectDetection(
  config: UseObjectDetectionConfig = {},
): UseObjectDetectionReturn {
  const { threshold: defaultThreshold = 0.5, labels } = config;
  const skill = useSkill<ObjectDetectionOutput>("detect", config);
  const { perform, abort } = skill;
  const loop = useRef<{ stop: boolean; frameInFlight: boolean } | null>(null);
  const [isDetecting, setIsDetecting] = useState(false);
  const labelKey = labels?.join("\u0000");

  const detectDetailed = useCallback(
    (image: ImageInput, threshold = defaultThreshold) =>
      perform(async (run) => {
        const payload = await toImagePayload(image);
        const out = await run<ObjectDetectionOutput>({ image: payload, threshold });
        const keep = labelKey ? new Set(labelKey.split("\u0000")) : null;
        return keep ? { ...out, objects: out.objects.filter((o) => keep.has(o.label)) } : out;
      }),
    [perform, defaultThreshold, labelKey],
  );

  const detect = useCallback(
    async (image: ImageInput, threshold?: number) =>
      (await detectDetailed(image, threshold)).objects,
    [detectDetailed],
  );

  const stopWebcam = useCallback(() => {
    const state = loop.current;
    if (!state) return;
    state.stop = true;
    loop.current = null;
    setIsDetecting(false);
    // Only discard a webcam frame; a manual detect() call between frames is left alone.
    if (state.frameInFlight) abort();
  }, [abort]);

  const startWebcam = useCallback(
    (video: HTMLVideoElement, fps = 2) => {
      stopWebcam();
      const state = { stop: false, frameInFlight: false };
      loop.current = state;
      setIsDetecting(true);
      const interval = 1000 / Math.max(0.1, fps);
      void (async () => {
        while (!state.stop) {
          const started = performance.now();
          if (video.readyState >= 2 && !video.paused) {
            try {
              state.frameInFlight = true;
              await detectDetailed(video);
            } catch (error) {
              if ((error as Error).name !== "AbortError") {
                state.stop = true;
                setIsDetecting(false);
                return;
              }
            } finally {
              state.frameInFlight = false;
            }
          }
          const wait = Math.max(0, interval - (performance.now() - started));
          await new Promise((r) => setTimeout(r, wait));
        }
      })();
    },
    [detectDetailed, stopWebcam],
  );

  useEffect(() => stopWebcam, [stopWebcam]);

  return {
    ...skillState(skill),
    detect,
    detectDetailed,
    startWebcam,
    stopWebcam,
    isDetecting,
    objects: skill.result?.objects ?? null,
    dimensions: skill.result ? { width: skill.result.width, height: skill.result.height } : null,
    result: skill.result,
  };
}
