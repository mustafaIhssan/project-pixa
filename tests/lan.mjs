// Run after certificates.py with PIXA_HOME pointed at an isolated test directory.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import tls from 'node:tls';
import https from 'node:https';
if (
  !process.env.PIXA_HOME ||
  !path.resolve(process.env.PIXA_HOME).startsWith(path.resolve('.tools') + path.sep)
)
  throw Error('Use a disposable .tools test workspace');
process.env.PORT = '4282';
const { secureServer, shutdown } = await import('../server.mjs');
const host = secureServer('127.0.0.1');
try {
  let settings = path.join(process.env.PIXA_HOME, 'Settings');
  const ip = JSON.parse(fs.readFileSync(path.join(settings, 'addresses.json')))[0];
  function remote(endpoint, method = 'GET', headers = {}) {
    return new Promise((resolve, reject) => {
      let req = https.request(
        'https://127.0.0.1:4283/api/' + endpoint,
        {
          method,
          headers,
          ca: new X509Certificate(fs.readFileSync(path.join(settings, 'Pixa.cer'))).toString(),
          checkServerIdentity: (_, cert) => tls.checkServerIdentity(ip, cert),
        },
        (res) => {
          res.resume();
          resolve(res);
        },
      );
      req.on('error', reject);
      req.end();
    });
  }
  const admin = async (ep) =>
    fetch('http://127.0.0.1:4282/api/' + ep, { method: 'POST', headers: { 'x-pixa': '1' } });
  assert.equal((await remote('info')).statusCode, 401);
  const pair = await (await admin('code')).json();
  assert.ok(pair.qr.startsWith('data:image/png'));
  let headers = { 'x-code': pair.code, 'x-pixa': '1' };
  let auth = await remote('pair', 'POST', headers);
  assert.equal(auth.statusCode, 200);
  assert.equal((await remote('pair', 'POST', headers)).statusCode, 403);
  let cookie = auth.headers['set-cookie'][0].split(';')[0];
  assert.equal((await remote('info', 'GET', { cookie })).statusCode, 200);
  await admin('revoke');
  assert.equal((await remote('list', 'GET', { cookie })).statusCode, 401);
  console.log('TLS verified, pairing single-use, revocation passed.');
} finally {
  host.close();
  shutdown();
}
