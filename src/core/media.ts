/**
 * Main-thread helpers that turn browser media into worker-friendly payloads.
 * DOM elements cannot be posted to a worker, and Whisper needs raw 16 kHz
 * samples, so the conversion happens here.
 */
import type { AudioInput, ImageInput } from "./types";

/** Whisper expects mono audio at this sample rate. */
export const WHISPER_SAMPLE_RATE = 16_000;

/** Convert any supported image input into a `Blob` or a URL string the worker can read. */
export async function toImagePayload(image: ImageInput): Promise<Blob | string> {
  if (typeof image === "string") return image;
  if (image instanceof Blob) return image;
  if (image instanceof ArrayBuffer) return new Blob([image]);
  if (typeof HTMLImageElement !== "undefined" && image instanceof HTMLImageElement) {
    if (!image.complete) await image.decode();
    return drawToBlob(image, image.naturalWidth, image.naturalHeight);
  }
  if (typeof HTMLVideoElement !== "undefined" && image instanceof HTMLVideoElement) {
    return drawToBlob(image, image.videoWidth, image.videoHeight);
  }
  if (typeof HTMLCanvasElement !== "undefined" && image instanceof HTMLCanvasElement) {
    return canvasToBlob(image);
  }
  if (typeof OffscreenCanvas !== "undefined" && image instanceof OffscreenCanvas) {
    return image.convertToBlob({ type: "image/png" });
  }
  if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) {
    return drawToBlob(image, image.width, image.height);
  }
  throw new TypeError("Unsupported image input");
}

/** Load an image input as something `drawImage` accepts, plus its size. */
export async function toDrawable(
  image: ImageInput,
): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof HTMLCanvasElement !== "undefined" && image instanceof HTMLCanvasElement) {
    return { source: image, width: image.width, height: image.height, release: () => {} };
  }
  if (typeof HTMLImageElement !== "undefined" && image instanceof HTMLImageElement) {
    if (!image.complete) await image.decode();
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => {},
    };
  }
  const payload = await toImagePayload(image);
  const blob = typeof payload === "string" ? await (await fetch(payload)).blob() : payload;
  const bitmap = await createImageBitmap(blob);
  return {
    source: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    release: () => bitmap.close(),
  };
}

function drawToBlob(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is not available");
  ctx.drawImage(source, 0, 0, width, height);
  return canvasToBlob(canvas);
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not encode canvas"))),
      "image/png",
    ),
  );
}

/**
 * Decode any supported audio input to mono `Float32Array` samples at 16 kHz.
 * A `Float32Array` is assumed to already be 16 kHz mono.
 */
export async function decodeAudio(input: AudioInput): Promise<Float32Array> {
  if (input instanceof Float32Array) return input;
  if (typeof AudioBuffer !== "undefined" && input instanceof AudioBuffer)
    return resampleToMono(input);

  let bytes: ArrayBuffer;
  if (typeof input === "string") bytes = await (await fetch(input)).arrayBuffer();
  else if (input instanceof Blob) bytes = await input.arrayBuffer();
  else bytes = input as ArrayBuffer;

  const AudioCtx: typeof AudioContext | undefined =
    globalThis.AudioContext ??
    (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) throw new Error("Web Audio is not available in this environment");
  const ctx = new AudioCtx({ sampleRate: WHISPER_SAMPLE_RATE });
  try {
    const decoded = await ctx.decodeAudioData(bytes.slice(0));
    return resampleToMono(decoded);
  } finally {
    await ctx.close();
  }
}

async function resampleToMono(buffer: AudioBuffer): Promise<Float32Array> {
  const resampled =
    buffer.sampleRate === WHISPER_SAMPLE_RATE
      ? buffer
      : await (async () => {
          const length = Math.ceil(buffer.duration * WHISPER_SAMPLE_RATE);
          const offline = new OfflineAudioContext(1, length, WHISPER_SAMPLE_RATE);
          const node = offline.createBufferSource();
          node.buffer = buffer;
          node.connect(offline.destination);
          node.start();
          return offline.startRendering();
        })();
  return mixDown(
    Array.from({ length: resampled.numberOfChannels }, (_, i) => resampled.getChannelData(i)),
  );
}

/** Average channels into one. */
export function mixDown(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(channels[0].length);
  for (const channel of channels) {
    for (let i = 0; i < out.length; i++) out[i] += channel[i] / channels.length;
  }
  return out;
}
