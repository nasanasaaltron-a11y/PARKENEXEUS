// Entry point: loads the JSON snapshot into memory and serves the API.

import http from 'node:http';
import { createApp } from './app.js';
import { loadStore } from './store.js';

const DEFAULT_PORT = 3000;

const rawPort = process.env.PORT;
const port = rawPort === undefined || rawPort === '' ? DEFAULT_PORT : Number(rawPort);

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`Invalid PORT "${rawPort}": expected an integer between 0 and 65535`);
  process.exit(1);
}

const store = loadStore();
const app = createApp({ store });
const server = http.createServer(app);

server.listen(port, () => {
  const address = server.address();
  console.log(
    `PARKENEXEUS API listening on http://localhost:${address.port} (dataMode: ${store.dataMode()})`,
  );
});
