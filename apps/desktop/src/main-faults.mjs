// @ts-check
/** Record faults in the main process instead of letting one callback or promise take down the window. */

/**
 * @param {{ log: (line: string) => void, problem: (step: string, what: string, code: string) => void }} options
 * @returns {(origin: string, error: unknown) => void}
 */
export const mainFaultHandler = ({ log, problem, now = Date.now, throttleMs = 10_000 }) => {
  /** one line per distinct fault in a window, so a repeating failure cannot fill the log or problems file */
  const seen = new Map();
  return (origin, error) => {
    const what = `${origin}: ${error?.stack ?? String(error)}`;
    const key = `${origin}: ${error?.message ?? String(error)}`;
    const at = now();
    if (at - (seen.get(key) ?? -Infinity) < throttleMs) return;
    seen.set(key, at);
    if (seen.size > 200) seen.clear();
    try { log(`${new Date().toISOString()} ${what}\n`); } catch { /* logging must not mask the fault */ }
    try { problem(origin, what, 'MAIN_FAULT'); } catch { /* problem recording must not mask it either */ }
  };
};

/**
 * @param {{ log: (line: string) => void, problem: (step: string, what: string, code: string) => void }} options
 * @param {NodeJS.EventEmitter} [target]
 * @returns {() => void} uninstall
 */
export const installMainFaultHandlers = (options, target = process) => {
  const report = mainFaultHandler(options);
  const uncaught = (/** @type {unknown} */ error) => report('uncaughtException', error);
  const rejected = (/** @type {unknown} */ reason) => report('unhandledRejection', reason);
  target.on('uncaughtException', uncaught);
  target.on('unhandledRejection', rejected);
  return () => {
    target.off('uncaughtException', uncaught);
    target.off('unhandledRejection', rejected);
  };
};
