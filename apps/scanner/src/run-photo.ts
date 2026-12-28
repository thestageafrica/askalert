import { Worker } from 'node:worker_threads';
import { PhotoError, type PhotoErrorCode, type PhotoResult } from './photo.js';

const LOOK_MS = 20_000;
const STOP_MS = 25_000;

type Reply = { ok: true; result: PhotoResult } | { ok: false; code: PhotoErrorCode };

/** Works on the photo in its own thread, so a slow one cannot stop virus scans, and ends that thread when time is up. */
export function runPhoto(bytes: Uint8Array, options: { worker?: URL; stopMs?: number } = {}): Promise<PhotoResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(options.worker ?? new URL('./photo-worker.js', import.meta.url), {
      workerData: { bytes, deadline: Date.now() + LOOK_MS },
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    const finish = (act: () => void) => {
      clearTimeout(timer);
      act();
      void worker.terminate();
    };
    const timer = setTimeout(() => finish(() => reject(new PhotoError('photo_timeout'))), options.stopMs ?? STOP_MS);
    worker.once('message', (reply: Reply) => finish(() => (reply.ok ? resolve(reply.result) : reject(new PhotoError(reply.code)))));
    worker.once('error', () => finish(() => reject(new PhotoError('photo_error'))));
    worker.once('exit', () => finish(() => reject(new PhotoError('photo_error'))));
  });
}
