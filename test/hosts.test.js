import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vds-hosts-'));
const hosts = await import('../server/hosts.js');
const { withTag } = await import('../server/docker.js');

test('a bare image name gets :latest, so Docker never downloads every tag', () => {
  assert.equal(withTag('nginx'), 'nginx:latest');
  assert.equal(withTag('ghcr.io/org/app'), 'ghcr.io/org/app:latest');
  assert.equal(withTag('localhost:5000/app'), 'localhost:5000/app:latest');
  assert.equal(withTag('nginx:1.27'), 'nginx:1.27');
  assert.equal(withTag('app@sha256:abc'), 'app@sha256:abc');
});
test('the Studio makes its own restricted SSH key and keeps the file private', () => {
  const line = hosts.authorizedLine();
  assert.match(line, /^restrict,command="docker system dial-stdio" ssh-ed25519 /);
  assert.equal(hosts.authorizedLine(), line, 'same key every time');
  assert.equal(fs.statSync(path.join(process.env.DATA_DIR, 'hosts.json')).mode & 0o777, 0o600);
});
test('server details are validated before any connection is tried', async () => {
  await assert.rejects(hosts.probe({ host: 'bad host!', user: 'ubuntu' }), /address looks wrong/);
  await assert.rejects(hosts.probe({ host: 'a.example.com', user: 'x; rm -rf' }), /user name looks wrong/);
  await assert.rejects(hosts.probe({ host: 'a.example.com', user: 'ubuntu', port: 99999 }), /port is not valid/);
  assert.throws(() => hosts.add({ host: 'a.example.com', user: 'ubuntu' }), /Check the connection first/);
  assert.throws(() => hosts.docker('deadbeef'), /Unknown server/);
});
test('a server can only be saved with a fingerprint, and the secret key never leaves the list', () => {
  const h = hosts.add({ name: 'Web', host: 'a.example.com', user: 'ubuntu', fingerprint: 'SHA256:' + 'A'.repeat(43) });
  assert.equal(h.kind, 'web');
  assert.ok(!JSON.stringify(hosts.list()).includes('PRIVATE KEY'));
  hosts.remove(h.id);
  assert.equal(hosts.list().length, 0);
});
test('SSH problems are explained in plain English', () => {
  assert.match(hosts.sshError(new Error('All configured authentication methods failed')), /authorized_keys/);
  assert.match(hosts.sshError(new Error('connect ECONNREFUSED 1.2.3.4:22')), /Could not reach/);
  assert.match(hosts.sshError(new Error('Host denied (verification failed)')), /different from the one you trusted/);
});
