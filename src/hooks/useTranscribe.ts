import { useCallback, useEffect, useRef, useState } from "react";
import { decodeAudio } from "../core/media";
import type { AudioInput, TranscribeOutput } from "../core/types";
import { skillState } from "./state";
import { useSkill, type SkillState, type UseSkillConfig } from "./useSkill";

export interface TranscribeOptions {
  /** Spoken language, e.g. `english`, `albanian` or `sq`. Default: auto-detect. */
  language?: string;
  /** `translate` outputs English regardless of the spoken language. */
  task?: "transcribe" | "translate";
  /** Return segment timestamps in `chunks`. */
  timestamps?: boolean;
  /** Remove "um", "uh" and similar fillers. */
  removeFillers?: boolean;
}

export interface UseTranscribeConfig extends UseSkillConfig<TranscribeOutput>, TranscribeOptions {}

export interface UseTranscribeReturn extends SkillState {
  transcribe: (audio: AudioInput, options?: TranscribeOptions) => Promise<string>;
  transcribeDetailed: (audio: AudioInput, options?: TranscribeOptions) => Promise<TranscribeOutput>;
  /** Record from the microphone, then transcribe. Stops after `maxDurationMs` or `stopRecording()`. */
  transcribeFromMic: (maxDurationMs?: number, options?: TranscribeOptions) => Promise<string>;
  stopRecording: () => void;
  isRecording: boolean;
  transcript: string | null;
  result: TranscribeOutput | null;
}

const FILLERS = /\b(?:um+|uh+|erm+|hmm+)\b[,.]?\s*/gi;

export function stripFillers(text: string): string {
  return text
    .replace(FILLERS, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Speech-to-text with Whisper. Accepts files, blobs, URLs, `AudioBuffer`s or
 * 16 kHz samples; audio is decoded and resampled on the main thread.
 *
 * @example
 * const { transcribeFromMic, stopRecording, isRecording, transcript } = useTranscribe();
 */
export function useTranscribe(config: UseTranscribeConfig = {}): UseTranscribeReturn {
  const skill = useSkill<TranscribeOutput>("transcribe", config);
  const { perform } = skill;
  const defaults = useRef<TranscribeOptions>(config);
  defaults.current = config;
  const recorder = useRef<MediaRecorder | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const mounted = useRef(true);
  const starting = useRef(false);

  const transcribeDetailed = useCallback(
    (audio: AudioInput, options?: TranscribeOptions) =>
      perform(async (run) => {
        const opts = { ...defaults.current, ...options };
        const samples = await decodeAudio(audio);
        if (!samples.length) throw new Error("The audio is empty");
        const copy = new Float32Array(samples);
        const out = await run<TranscribeOutput>(
          { audio: copy, language: opts.language, task: opts.task, timestamps: opts.timestamps },
          [copy.buffer],
        );
        return opts.removeFillers
          ? {
              ...out,
              text: stripFillers(out.text),
              chunks: out.chunks?.map((c) => ({ ...c, text: stripFillers(c.text) })),
            }
          : out;
      }),
    [perform],
  );

  const transcribe = useCallback(
    async (audio: AudioInput, options?: TranscribeOptions) =>
      (await transcribeDetailed(audio, options)).text,
    [transcribeDetailed],
  );

  const stopRecording = useCallback(() => {
    if (recorder.current?.state === "recording") recorder.current.stop();
  }, []);

  const transcribeFromMic = useCallback(
    async (maxDurationMs = 10_000, options?: TranscribeOptions) => {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error("Microphone access is not available");
      if (recorder.current || starting.current) throw new Error("Already recording");
      starting.current = true;
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } finally {
        starting.current = false;
      }
      if (!mounted.current) {
        // Permission resolved after unmount: release the microphone, record nothing.
        stream.getTracks().forEach((t) => t.stop());
        throw new DOMException("The component unmounted", "AbortError");
      }
      const release = () => {
        stream.getTracks().forEach((t) => t.stop());
        recorder.current = null;
        if (mounted.current) setIsRecording(false);
      };
      const blob = await new Promise<Blob>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const rec = new MediaRecorder(stream);
          const parts: Blob[] = [];
          rec.ondataavailable = (e) => {
            if (e.data.size) parts.push(e.data);
          };
          rec.onerror = () => {
            clearTimeout(timer);
            release();
            reject(new Error("Recording failed"));
          };
          rec.onstop = () => {
            clearTimeout(timer);
            release();
            resolve(new Blob(parts, { type: rec.mimeType }));
          };
          recorder.current = rec;
          rec.start();
          setIsRecording(true);
          timer = setTimeout(() => rec.state === "recording" && rec.stop(), maxDurationMs);
        } catch (error) {
          clearTimeout(timer);
          release();
          reject(error);
        }
      });
      // Unmounted while recording: the tracks are released, skip transcription.
      if (!mounted.current) throw new DOMException("The component unmounted", "AbortError");
      return transcribe(blob, options);
    },
    [transcribe],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopRecording();
    };
  }, [stopRecording]);

  return {
    ...skillState(skill),
    transcribe,
    transcribeDetailed,
    transcribeFromMic,
    stopRecording,
    isRecording,
    transcript: skill.result?.text ?? null,
    result: skill.result,
  };
}
