/**
 * A graphics driver that cannot keep Chromium's GPU process alive leaves the person with a black window: Chromium
 * restarts the process a few times, then ends the app ("GPU process isn't usable. Goodbye."). Restarting once on the
 * CPU (SwiftShader) makes the app open on every computer; previews are slower there, but a black window is worse.
 *
 * The decision is kept here, away from Electron, so a test can prove a broken driver gets exactly one restart and a
 * healthy one gets none. `BOBBYFILM_SOFTWARE_GPU=1` is passed to the restarted process, so `softwareGpu` is true there
 * and a driver that also fails under software rendering cannot make this loop.
 */

/**
 * Whether a GPU process exit should restart the app into software rendering.
 * @param {{ softwareGpu: boolean, restarted: boolean, reason?: string }} state
 * @returns {boolean}
 */
export function shouldRestartOnGpuCrash({ softwareGpu, restarted, reason }) {
  if (reason === 'clean-exit') return false;   /* a normal shutdown is not a broken driver */
  if (softwareGpu) return false;               /* already on the CPU: another crash must not start a loop */
  if (restarted) return false;                 /* one restart per process, however many times Chromium retries */
  return true;
}

/**
 * The environment the restarted app gets: the caller's own variables plus the software-rendering switch.
 * @param {NodeJS.ProcessEnv} env
 * @returns {NodeJS.ProcessEnv}
 */
export function softwareGpuEnv(env) {
  return { ...env, BOBBYFILM_SOFTWARE_GPU: '1' };
}
