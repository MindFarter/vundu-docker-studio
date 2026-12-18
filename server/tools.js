// Wrappers around the pinned open-source CLIs. Never uses a shell, so user input can't inject commands.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { docker, listImages } from './docker.js';

const BIN = path.resolve(process.env.TOOLS_DIR || 'tools/bin');
export const WORKSPACE = path.resolve(process.env.WORKSPACE || 'workspace');

export const PRESETS = ['laravel', 'wordpress', 'nextjs', 'nuxtjs', 'nodejs', 'expressjs', 'nestjs', 'php', 'symfony', 'hugo', 'nginx', 'spring-boot', 'adonis', 'bunjs', 'codeigniter', 'golang-cli', 'java', 'laravel+octane', 'nest+next'];
const FOLDER_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const REPO_RE = /^[a-z0-9][a-z0-9._\/:-]{0,200}$/;

const has = (n) => fs.existsSync(path.join(BIN, n));
export const available = () => Object.fromEntries(['decompose', 'lstags', 'kool', 'docker-pushrm'].map((n) => [n, has(n)]));

function run(name, args, { cwd, env, timeout = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!has(name)) return reject(new Error(`${name} is not installed. Run "npm run tools" (see README).`));
    const p = spawn(path.join(BIN, name), args, { cwd, env: { ...process.env, ...env }, timeout });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

// lstags (ivanilves): compares your local image with the registry.
export async function checkUpdates() {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const refs = (await listImages(docker)).flatMap((i) => i.tags);
  const results = [];
  for (let i = 0; i < refs.length; i += 4) {
    results.push(...await Promise.all(refs.slice(i, i + 4).map(async (ref) => {
      const k = ref.lastIndexOf(':');
      const { out } = await run('lstags', [`${ref.slice(0, k)}~/^${esc(ref.slice(k + 1))}$/`], { timeout: 30000, env: { DOCKER_API_VERSION: process.env.DOCKER_API_VERSION || '1.44' } }).catch(() => ({ out: '' })); // lstags is from 2022: Docker 29 rejects its default API version
      const state = out.split('\n').map((l) => l.trim().split(/\s+/)).find((c) => c[c.length - 1]?.endsWith(`:${ref.slice(k + 1)}`))?.[0];
      return { image: ref, status: state === 'CHANGED' ? 'update' : state === 'PRESENT' ? 'ok' : 'unknown' };
    })));
  }
  return results;
}

// decompose (s0rg): draws the connections between running containers.
export async function map() {
  const { code, out, err } = await run('decompose', ['-format', 'tree', '-silent'], { timeout: 60000 });
  if (code !== 0) throw new Error(err.trim() || 'decompose failed');
  return out || 'No connections found. Start some containers first.';
}

// kool (kool-dev): ready-made project templates.
export async function newProject(preset, folder) {
  if (!PRESETS.includes(preset)) throw new Error('Unknown template.');
  if (!FOLDER_RE.test(folder)) throw new Error('Project names: lowercase letters, numbers, dash and underscore.');
  fs.mkdirSync(WORKSPACE, { recursive: true });
  const { code, out, err } = await run('kool', ['create', preset, folder, '--yes'], { cwd: WORKSPACE, timeout: 600000 });
  if (code !== 0) throw new Error((err || out).trim().split('\n').slice(-3).join(' '));
  return `Created "${folder}" from the ${preset} template.`;
}
export const projects = () => fs.existsSync(WORKSPACE)
  ? fs.readdirSync(WORKSPACE, { withFileTypes: true }).filter((d) => d.isDirectory() && FOLDER_RE.test(d.name)).map((d) => d.name) : [];
export async function projectAction(folder, action) {
  if (!projects().includes(folder) || !['start', 'stop'].includes(action)) throw new Error('Unknown project.');
  const { code, out, err } = await run('kool', [action], { cwd: path.join(WORKSPACE, folder), timeout: 600000 });
  if (code !== 0) throw new Error((err || out).trim().split('\n').slice(-3).join(' '));
  return `Project "${folder}" ${action === 'start' ? 'started' : 'stopped'}.`;
}

// docker-pushrm (christian-korneck): publishes README.md to Docker Hub / Quay / Harbor.
export async function publish({ repo, folder, user, pass }) {
  if (!REPO_RE.test(repo)) throw new Error('Repository should look like "myname/myapp".');
  if (!projects().includes(folder)) throw new Error('Pick a project folder.');
  const dir = path.join(WORKSPACE, folder);
  if (!fs.existsSync(path.join(dir, 'README.md'))) throw new Error('That project has no README.md file.');
  const env = user && pass ? { DOCKER_USER: user, DOCKER_PASS: pass } : {}; // used for this one run, never stored
  const { code, out, err } = await run('docker-pushrm', [repo], { cwd: dir, env, timeout: 60000 });
  if (code !== 0) throw new Error((err || out).trim().split('\n').slice(-2).join(' ') || 'Publish failed');
  return 'README published.';
}
