import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
export const hosts = Object.values(os.networkInterfaces())
  .flat()
  .filter((n) => n.family === 'IPv4' && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address))
  .map((n) => n.address);
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  fs.writeFileSync(
    path.join(process.env.PIXA_HOME || 'Pixa', 'Settings', 'addresses.json'),
    JSON.stringify(hosts),
  );
