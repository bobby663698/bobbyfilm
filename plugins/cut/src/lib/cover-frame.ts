/** Cover strip's frame grid, taken from the project's actual frame rate (P1-1). */
const rate = (fps: number) => (Number.isFinite(fps) && fps > 0 ? fps : 30);
export const frameSeconds = (fps: number) => 1 / rate(fps);

/** Move `byFrames` whole frames from `atSec`, snapped to the project's grid and clamped to the film. */
export function nudgeFrame(atSec: number, byFrames: number, durationSec: number, fps: number): number {
  const step = frameSeconds(fps);
  const maxFrame = Math.max(0, Math.floor(durationSec / step + 1e-6));
  const frame = Math.min(maxFrame, Math.max(0, Math.round(atSec / step) + byFrames));
  return frame * step;
}

/** The moment a thumbnail is asked for: one actual frame when zoomed in, a tenth of a second otherwise. */
export function gridFrameMs(ms: number, stepMs: number, fps: number): number {
  const unit = stepMs < 100 ? 1000 / rate(fps) : 100;
  return Math.round(Math.round(ms / unit) * unit);
}
