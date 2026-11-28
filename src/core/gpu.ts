export interface GpuFeatureStatus {
  gpu_compositing?: string;
  webgl?: string;
  rasterization?: string;
  video_decode?: string;
}

export interface GpuDeviceInfo {
  active?: boolean;
  vendorId?: number;
  deviceId?: number;
  deviceString?: string;
}

export interface GpuBasicInfo {
  gpuDevice?: GpuDeviceInfo[];
  auxAttributes?: { glRenderer?: string; glVendor?: string };
}

const WATCH = ["gpu_compositing", "webgl", "rasterization", "video_decode"] as const;

/** Chromium flags for the discrete GPU. Windows Graphics settings are left alone. */
export const GPU_SWITCH = "force_high_performance_gpu";
export const GPU_FLAGS = [GPU_SWITCH, "ignore-gpu-blocklist"] as const;

export function applyGpuFlags(append: (flag: string) => void): void {
  for (const flag of GPU_FLAGS) append(flag);
}

export function describeGpu(features: GpuFeatureStatus, info: GpuBasicInfo): { line: string; software: boolean; detail: string } {
  const renderer = info.auxAttributes?.glRenderer || activeDevice(info) || "unknown";
  const software =
    WATCH.some((key) => {
      const value = features[key] ?? "";
      return value === "disabled_software" || value === "unavailable";
    }) ||
    /swiftshader|llvmpipe|software/i.test(renderer) ||
    (isIntegrated(renderer) && !/nvidia|radeon|arc/i.test(renderer));
  const name = /rtx\s*3050\s*ti/i.test(renderer) ? "NVIDIA RTX 3050 Ti" : renderer;
  const mode = software ? "software fallback" : "hardware";
  const detail = [
    `desk gpu compositing=${features.gpu_compositing ?? "unknown"}`,
    `webgl=${features.webgl ?? "unknown"}`,
    `raster=${features.rasterization ?? "unknown"}`,
    `video=${features.video_decode ?? "unknown"}`,
    `renderer=${renderer}`,
    software ? "flag=software-fallback" : "flag=hardware",
  ].join(" ");
  return { line: `Graphics: ${name}, ${mode}`, software, detail };
}

function activeDevice(info: GpuBasicInfo): string {
  const active = info.gpuDevice?.find((device) => device.active);
  return active?.deviceString ?? "";
}

function isIntegrated(renderer: string): boolean {
  return /intel|uhd|iris|microsoft basic/i.test(renderer);
}
