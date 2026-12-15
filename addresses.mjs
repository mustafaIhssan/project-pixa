import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
// Virtual adapters (WSL, Hyper-V, Docker, VPNs) are listed last so the pairing QR code
// and the first certificate address point at the real Wi-Fi or Ethernet connection.
const virtual =
  /vethernet|wsl|hyper-v|docker|virtualbox|vbox|vmware|tailscale|zerotier|vpn|tap|tun|loopback/i;
export const hosts = Object.entries(os.networkInterfaces())
  .flatMap(([name, list]) => (list || []).map((n) => ({ ...n, name })))
  .filter((n) => n.family === 'IPv4' && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address))
  .map((n) => ({
    address: n.address,
    score: (virtual.test(n.name) ? 2 : 0) + (n.address.startsWith('192.168.') ? 0 : 1),
  }))
  .sort((a, b) => a.score - b.score)
  .map((n) => n.address);
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  fs.writeFileSync(
    path.join(process.env.PIXA_HOME || 'Pixa', 'Settings', 'addresses.json'),
    JSON.stringify(hosts),
  );
