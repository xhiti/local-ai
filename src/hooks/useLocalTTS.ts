import { useCallback, useEffect, useRef, useState } from "react";
import type { SpeakOutput } from "../core/types";
import { requireText, skillState } from "./state";
import { useSkill, type SkillState, type UseSkillConfig } from "./useSkill";

/** TTS models handle a few sentences at a time; split longer text yourself. */
export const MAX_SPEECH_LENGTH = 10_000;

export interface SpeakOptions {
  /** Playback rate applied by the audio element. Default: 1. */
  rate?: number;
  /** Playback volume, 0–1. Default: 1. */
  volume?: number;
}

export interface UseLocalTTSConfig extends UseSkillConfig<SpeakOutput>, SpeakOptions {}

export interface UseLocalTTSReturn extends SkillState {
  /** Synthesise speech; returns a WAV blob. */
  speak: (text: string) => Promise<SpeakOutput>;
  /** Synthesise and play; resolves when playback ends or is stopped. */
  speakAndPlay: (text: string, options?: SpeakOptions) => Promise<SpeakOutput>;
  play: (options?: SpeakOptions) => Promise<void>;
  pause: () => void;
  resume: () => Promise<void>;
  stop: () => void;
  audio: Blob | null;
  /** Object URL for the last result (revoked automatically). */
  audioUrl: string | null;
  duration: number | null;
  isPlaying: boolean;
  result: SpeakOutput | null;
}

/**
 * English text-to-speech with MMS-TTS (VITS) or SpeechT5 on the `pro` tier.
 *
 * @example
 * const { speakAndPlay, isPlaying } = useLocalTTS();
 * await speakAndPlay('Your order has shipped.');
 */
export function useLocalTTS(config: UseLocalTTSConfig = {}): UseLocalTTSReturn {
  const skill = useSkill<SpeakOutput>("speak", config);
  const { perform, result } = skill;
  const element = useRef<HTMLAudioElement | null>(null);
  const defaults = useRef<SpeakOptions>(config);
  defaults.current = config;
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    if (!result) {
      setAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(result.audio);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [result]);

  const getElement = useCallback(() => {
    if (!element.current) {
      const el = new Audio();
      el.addEventListener("play", () => setIsPlaying(true));
      el.addEventListener("pause", () => setIsPlaying(false));
      el.addEventListener("ended", () => setIsPlaying(false));
      element.current = el;
    }
    return element.current;
  }, []);

  const playBlob = useCallback(
    async (blob: Blob, options?: SpeakOptions) => {
      const el = getElement();
      const opts = { ...defaults.current, ...options };
      if (el.src.startsWith("blob:")) URL.revokeObjectURL(el.src);
      el.src = URL.createObjectURL(blob);
      el.playbackRate = opts.rate ?? 1;
      el.volume = opts.volume ?? 1;
      // Resolve when playback ends (or is stopped/replaced), so callers can await
      // sentences in sequence; reject if the browser cannot play it.
      const finished = new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          el.removeEventListener("ended", done);
          el.removeEventListener("emptied", done);
          el.removeEventListener("error", failed);
        };
        const done = () => {
          cleanup();
          resolve();
        };
        const failed = () => {
          cleanup();
          reject(new Error("The audio could not be played"));
        };
        el.addEventListener("ended", done);
        el.addEventListener("emptied", done);
        el.addEventListener("error", failed);
      });
      await el.play();
      await finished;
    },
    [getElement],
  );

  const speak = useCallback(
    (text: string) =>
      perform(async (run) => {
        requireText(text, "text", MAX_SPEECH_LENGTH);
        const out = await run<{ wav: ArrayBuffer; sampleRate: number; duration: number }>({ text });
        return {
          audio: new Blob([out.wav], { type: "audio/wav" }),
          sampleRate: out.sampleRate,
          duration: out.duration,
        };
      }),
    [perform],
  );

  const speakAndPlay = useCallback(
    async (text: string, options?: SpeakOptions) => {
      const out = await speak(text);
      await playBlob(out.audio, options);
      return out;
    },
    [speak, playBlob],
  );

  const play = useCallback(
    async (options?: SpeakOptions) => {
      if (!result) throw new Error("Nothing to play yet — call speak() first");
      await playBlob(result.audio, options);
    },
    [result, playBlob],
  );

  const pause = useCallback(() => element.current?.pause(), []);
  const resume = useCallback(async () => {
    await element.current?.play();
  }, []);
  const stop = useCallback(() => {
    const el = element.current;
    if (!el) return;
    el.pause();
    // Unloading the source fires "emptied", which settles a pending play promise.
    if (el.src.startsWith("blob:")) URL.revokeObjectURL(el.src);
    el.removeAttribute("src");
    el.load();
  }, []);

  useEffect(
    () => () => {
      const el = element.current;
      if (!el) return;
      el.pause();
      if (el.src.startsWith("blob:")) URL.revokeObjectURL(el.src);
    },
    [],
  );

  return {
    ...skillState(skill),
    speak,
    speakAndPlay,
    play,
    pause,
    resume,
    stop,
    audio: result?.audio ?? null,
    audioUrl,
    duration: result?.duration ?? null,
    isPlaying,
    result,
  };
}
