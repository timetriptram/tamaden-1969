export const DEBUG_FRAME_WINDOW_SIZE = 600;

export type FrameRateSummary = Readonly<{
  fps: number;
  onePercentLowFps: number;
  sampleCount: number;
}>;

export type DebugMetricsSample = {
  timestampMs: number;
  fps: number;
  onePercentLowFps: number;
  frameSampleCount: number;
  cameraPoseErrorM: number;
  drawCalls: number;
  triangles: number;
  routeDistanceM: number;
  routeX: number;
  routeY: number;
  routeZ: number;
  recordedSamples: number;
};

function finiteFrameDurations(frameDurationsMs: readonly number[]) {
  return frameDurationsMs.filter((duration) => Number.isFinite(duration) && duration > 0 && duration <= 1000);
}

export function appendFrameDuration(
  frameDurationsMs: readonly number[],
  durationMs: number,
  limit = DEBUG_FRAME_WINDOW_SIZE,
) {
  if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 1000) return [...frameDurationsMs];
  const next = [...frameDurationsMs, durationMs];
  return next.slice(-Math.max(1, Math.floor(limit)));
}

export function summarizeFrameDurations(frameDurationsMs: readonly number[]): FrameRateSummary {
  const valid = finiteFrameDurations(frameDurationsMs);
  if (valid.length === 0) return { fps: 0, onePercentLowFps: 0, sampleCount: 0 };

  const averageFrameMs = valid.reduce((sum, duration) => sum + duration, 0) / valid.length;
  const slowFrameCount = Math.max(1, Math.ceil(valid.length * 0.01));
  const slowest = [...valid].sort((a, b) => b - a).slice(0, slowFrameCount);
  const slowAverageFrameMs = slowest.reduce((sum, duration) => sum + duration, 0) / slowest.length;

  return {
    fps: 1000 / averageFrameMs,
    onePercentLowFps: 1000 / slowAverageFrameMs,
    sampleCount: valid.length,
  };
}

export function createDebugMetricsExport(samples: readonly DebugMetricsSample[], capturedAt: string) {
  return {
    schemaVersion: "0.1.0",
    contentId: "tamaden-1969",
    coordinateFrame: "tamaden-local-enu-v1",
    capturedAt,
    samples: samples.map((sample) => ({ ...sample })),
  } as const;
}
