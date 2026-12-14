/** Owns the executable entrypoint that loads HTTP settings and listens on the configured interface. */

import { loadConfig } from "./config.mjs";
import { startReferenceServer } from "./http-server.mjs";

const config = loadConfig();
const app = await startReferenceServer(config);
console.log(`online-server reference listening on ${app.url} (db ${config.dbPath})`);

async function shutdown() {
  await app.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
