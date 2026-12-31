// @ts-check
// Media decoding and optical flow must not block Editor's HTTP loop.
import { parentPort, workerData } from 'node:worker_threads';
import { buildReviewReport } from './host-review-advisor.mjs';

if (parentPort) {
  try {
    const result = await buildReviewReport(workerData.file, workerData.options);
    parentPort.postMessage({ result });
  } catch (err) {
    parentPort.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
}
