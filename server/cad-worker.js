// Worker thread: converts one DWG/DXF to a PDF off the main thread (big drawings take a few seconds).
import { parentPort, workerData } from 'node:worker_threads';
import { cadToPdf } from './cad.js';

try {
  const r = await cadToPdf(Buffer.from(workerData.buf), workerData.kind);
  parentPort.postMessage({ ok: true, ...r, pdf: r.pdf }, []);
} catch (e) {
  parentPort.postMessage({ ok: false, error: e.message || String(e) });
}
