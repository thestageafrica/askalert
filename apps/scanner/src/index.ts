import { loadConfig } from './config.js';
import { createScannerServer } from './server.js';

function log(fields: Record<string, string | number | boolean>): void {
  console.log(JSON.stringify({ at: new Date().toISOString(), ...fields }));
}

const loaded = loadConfig(process.env, log);
if (!loaded.ok) {
  console.error(loaded.error);
  process.exit(1);
}

createScannerServer(loaded.scanner).listen(loaded.port, '0.0.0.0', () => {
  log({ event: 'listening', port: loaded.port });
});
