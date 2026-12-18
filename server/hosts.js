// Servers: the machine the Studio runs on ("local") plus any servers reached over SSH.
// The Studio makes its OWN SSH key (your personal keys are never used or pasted), pins each server's
// fingerprint the first time you trust it, and talks to Docker through "docker system dial-stdio".
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import Docker from 'dockerode';
import ssh2 from 'ssh2'; // CommonJS package
const { Client, utils } = ssh2;
import { docker as localDocker, UserError } from './docker.js';

const file = path.join(process.env.DATA_DIR || 'data', 'hosts.json');
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9.:-]{0,252}$/;
const USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/;

const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { key: null, hosts: [] }; } };
function save(s) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(s, null, 2), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}
function key() {
  const s = load();
  if (!s.key) { s.key = utils.generateKeyPairSync('ed25519', { comment: 'vundu-docker-studio' }); save(s); }
  return s.key;
}
// The line the user adds to ~/.ssh/authorized_keys on the server. "restrict,command=..." means this key can ONLY talk to Docker, never open a shell.
export const authorizedLine = () => `restrict,command="docker system dial-stdio" ${key().public.trim()}`;

const fingerprintOf = (hex) => 'SHA256:' + Buffer.from(hex, 'hex').toString('base64').replace(/=+$/, '');

// An HTTP agent whose connections are SSH channels running `docker system dial-stdio` (same trick as DOCKER_HOST=ssh://).
// One SSH connection is kept and reused; it reconnects by itself if it drops.
function sshAgent({ host, port, user, trust }) {
  let ready = null;
  const connect = () => (ready ||= new Promise((resolve, reject) => {
    const c = new Client();
    const fail = (e) => { ready = null; reject(e); };
    c.on('ready', () => resolve(c)).on('error', fail).on('close', () => { ready = null; });
    c.connect({
      host, port, username: user, privateKey: key().private, readyTimeout: 10000, keepaliveInterval: 15000,
      hostHash: 'sha256', hostVerifier: (hex) => trust(fingerprintOf(hex)),
    });
  }));
  const agent = new http.Agent();
  agent.createConnection = (_, cb) => {
    connect().then((c) => c.exec('docker system dial-stdio', (err, stream) => cb(err, stream)), cb);
  };
  agent.closeSsh = () => ready?.then((c) => c.end(), () => {});
  return agent;
}
const engine = (agent) => new Docker({ protocol: 'http', host: '127.0.0.1', port: 2375, agent });

const cache = new Map();
export function docker(id) {
  if (!id || id === 'local') return localDocker;
  if (!cache.has(id)) {
    const h = load().hosts.find((x) => x.id === id);
    if (!h) throw new UserError('Unknown server.');
    cache.set(id, engine(sshAgent({ ...h, trust: (fp) => fp === h.fingerprint })));
  }
  return cache.get(id);
}

const clean = ({ id, name, host, port, user, fingerprint }) => ({ id, name, host, port, user, fingerprint, kind: 'web' });
export const list = () => load().hosts.map(clean);
export const get = (id) => list().find((h) => h.id === id);

function validate({ host, port, user }) {
  if (!HOST_RE.test(host || '')) throw new UserError('That server address looks wrong. Use a name like server.example.com or an IP address.');
  port = Number(port) || 22;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UserError('That SSH port is not valid.');
  if (!USER_RE.test(user || '')) throw new UserError('That user name looks wrong. Use the Linux user you sign in with, for example ubuntu.');
  return { host, port, user };
}

// Connects once, without trusting anything yet, so the person can see the fingerprint and check it is really their server.
export async function probe(input) {
  const { host, port, user } = validate(input);
  let fingerprint = null;
  const agent = sshAgent({ host, port, user, trust: (fp) => { fingerprint = fp; return true; } });
  try {
    const info = await engine(agent).info();
    return { ok: true, fingerprint, dockerName: info.Name, version: info.ServerVersion };
  } catch (e) {
    return { ok: false, fingerprint, error: sshError(e) };
  } finally { agent.closeSsh(); agent.destroy(); }
}

export function sshError(e) {
  const m = String(e.message || e);
  if (/All configured authentication methods failed|Authentication/i.test(m)) return 'The server did not accept the Studio\'s key yet. Add the line shown above to ~/.ssh/authorized_keys on the server.';
  if (/ENOTFOUND|EAI_AGAIN/.test(m)) return 'That server address could not be found.';
  if (/ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|Timed out|timeout/i.test(m)) return 'Could not reach the server on that SSH port. Check the address, port and firewall.';
  if (/verification failed|host key|handshake/i.test(m)) return 'The server\'s fingerprint is different from the one you trusted. Someone may be pretending to be it. Remove the server and add it again only if you are sure.';
  if (/dial-stdio|docker: not found|command not found|permission denied/i.test(m)) return 'Signed in, but Docker is not available to that user on the server. Is Docker installed, and is the user in the "docker" group?';
  return m;
}

export function add({ name, fingerprint, ...rest }) {
  const v = validate(rest);
  if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint || '')) throw new UserError('Check the connection first, so the server\'s fingerprint can be saved.');
  const s = load();
  const h = { id: crypto.randomBytes(4).toString('hex'), name: String(name || v.host).trim().slice(0, 40) || v.host, ...v, fingerprint };
  s.hosts.push(h); save(s);
  return clean(h);
}
export function remove(id) {
  const s = load();
  if (!s.hosts.some((h) => h.id === id)) throw new UserError('Unknown server.');
  s.hosts = s.hosts.filter((h) => h.id !== id); save(s);
  cache.get(id)?.modem.agent?.closeSsh?.(); cache.delete(id);
}

// Send an image from this machine to a server (like `docker save | ssh server docker load`).
export async function copyImage(from, to, ref) {
  const stream = await from.getImage(ref).get();
  await new Promise((resolve, reject) => to.loadImage(stream, (err, out) => (err ? reject(err) : to.modem.followProgress(out, (e) => (e ? reject(e) : resolve())))));
}
