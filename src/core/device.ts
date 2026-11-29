import type { DeviceCapabilities, ExecutionBackend, ModelTier } from "./types";

interface GPUAdapterLike {
  features: { has(name: string): boolean };
}
interface NavigatorGPU {
  gpu?: { requestAdapter(options?: { powerPreference?: string }): Promise<GPUAdapterLike | null> };
  deviceMemory?: number;
  hardwareConcurrency?: number;
}

/** Detect WebGPU/WASM support and suggest a backend and tier. Safe to call during SSR. */
export async function detectDeviceCapabilities(): Promise<DeviceCapabilities> {
  const nav = (typeof navigator === "undefined" ? {} : navigator) as NavigatorGPU;

  let webgpu = false;
  let webgpuF16 = false;
  try {
    const adapter = await nav.gpu?.requestAdapter({ powerPreference: "high-performance" });
    if (adapter) {
      webgpu = true;
      webgpuF16 = adapter.features.has("shader-f16");
    }
  } catch {
    webgpu = false;
  }

  const wasm = typeof WebAssembly === "object" && typeof WebAssembly.instantiate === "function";
  const memoryGB = typeof nav.deviceMemory === "number" ? nav.deviceMemory : null;
  const cpuCores = nav.hardwareConcurrency ?? 1;

  return {
    webgpu,
    webgpuF16,
    wasm,
    memoryGB,
    cpuCores,
    recommendedBackend: webgpu ? "webgpu" : "wasm",
    recommendedTier: recommendTier({ webgpu, memoryGB, cpuCores }),
  };
}

/** Pick a tier from coarse device signals. */
export function recommendTier(device: {
  webgpu: boolean;
  memoryGB: number | null;
  cpuCores: number;
}): ModelTier {
  const memory = device.memoryGB ?? 4;
  if (memory <= 2 || device.cpuCores <= 2) return "lite";
  if (device.webgpu && memory >= 8) return "pro";
  return "standard";
}

/** Resolve the provider's backend option against what the device supports. */
export function resolveBackend(
  requested: ExecutionBackend | "auto",
  caps: Pick<DeviceCapabilities, "webgpu" | "wasm">,
): ExecutionBackend {
  if (requested === "wasm" && caps.wasm) return "wasm";
  if (requested === "webgpu" && caps.webgpu) return "webgpu";
  // "auto", or a requested backend the device lacks: take what is available.
  if (requested === "auto" && caps.webgpu) return "webgpu";
  return caps.wasm ? "wasm" : "webgpu";
}
