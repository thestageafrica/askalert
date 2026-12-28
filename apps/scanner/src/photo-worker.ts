import { parentPort, workerData } from 'node:worker_threads';
import { PhotoError, processPhoto } from './photo.js';

const { bytes, deadline } = workerData as { bytes: Uint8Array; deadline: number };
processPhoto(bytes, deadline).then(
  (result) => parentPort?.postMessage({ ok: true, result }),
  (error: unknown) => parentPort?.postMessage({ ok: false, code: error instanceof PhotoError ? error.code : 'photo_error' }),
);
