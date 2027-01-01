/**
 * Wait for the splash renderer to finish a paint before evaluating the large
 * desktop modules. Editor startup does not depend on this promise. A failed
 * or missing splash must never prevent a usable window from opening.
 * @param {Promise<unknown>} loaded
 * @param {() => Promise<unknown>} painted
 * @param {number} limit
 */
export function afterFirstPaint(loaded, painted, limit = 600) {
  return new Promise(resolve => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, limit);
    loaded.then(() => settled ? undefined : painted()).then(finish, finish);
  });
}
