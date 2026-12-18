// Library: turn an uploaded project folder into a Docker image, keep it, and deploy it as a container.
import crypto from 'node:crypto';
import { PassThrough } from 'node:stream';
import { docker, createContainer, UserError, friendly } from './docker.js';
import { copyImage } from './hosts.js';
import { parse, header, pad, END } from '../public/tar.js';

export const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const enc = new TextEncoder();
const dec = new TextDecoder();
const jobs = new Map();

// Looks at the files and decides how to package the project. Returns the Dockerfile to add (or null if the user has their own).
export function plan(files, read, wantPort) {
  const has = (n) => files.has(n);
  const warnings = [];
  const port = (d) => Number(wantPort) || d;
  const local = /(['"])(127\.0\.0\.1|localhost)\1/;

  if (has('Dockerfile')) {
    const m = /^\s*EXPOSE\s+(\d+)/im.exec(read('Dockerfile'));
    return { type: 'your own Dockerfile', dockerfile: null, port: Number(wantPort) || (m ? Number(m[1]) : null), warnings };
  }
  if (has('package.json')) {
    let pkg;
    try { pkg = JSON.parse(read('package.json')); } catch { throw new UserError('package.json is not valid. Please fix it and try again.'); }
    const startFile = /\bnode\s+(\S+\.[cm]?js)\b/.exec(pkg.scripts?.start || '')?.[1]?.replace(/^\.\//, '');
    const main = [startFile, pkg.main].find((f) => f && has(f)) || ['server.js', 'app.js', 'index.js', 'main.js'].find(has);
    if (!pkg.scripts?.start && !main) throw new UserError('This Node.js project has no "start" script and no server.js / app.js / index.js. Add one, or add a Dockerfile.');
    const src = main ? read(main) : '';
    const detected = /listen\(\s*(?:process\.env\.PORT\s*(?:\|\||\?\?)\s*)?(\d{2,5})/.exec(src);
    const p = port(detected ? Number(detected[1]) : 3000);
    if (local.test(src)) warnings.push(`${main} seems to listen on "localhost" only. Change it to 0.0.0.0 so the app can be reached from outside the container.`);
    const cmd = pkg.scripts?.start ? ['npm', 'start'] : ['node', main];
    return { type: 'Node.js', port: p, warnings, dockerfile: [
      'FROM node:22-alpine', 'WORKDIR /app', 'COPY package*.json ./',
      has('package-lock.json') ? 'RUN npm ci --omit=dev' : 'RUN npm install --omit=dev',
      'COPY . .', `ENV NODE_ENV=production PORT=${p}`, `EXPOSE ${p}`, `CMD ${JSON.stringify(cmd)}`, ''].join('\n') };
  }
  if (has('requirements.txt')) {
    const main = ['app.py', 'main.py', 'server.py', 'run.py'].find(has);
    if (!main) throw new UserError('This Python project needs app.py, main.py, server.py or run.py (or a Dockerfile).');
    const src = read(main);
    const detected = /port\s*=\s*(\d{2,5})/i.exec(src);
    const p = port(detected ? Number(detected[1]) : 8000);
    if (local.test(src) || (/\.run\(/.test(src) && !/0\.0\.0\.0/.test(src))) warnings.push(`${main} may listen on localhost only. Make it listen on host 0.0.0.0 so the app can be reached from outside the container.`);
    return { type: 'Python', port: p, warnings, dockerfile: [
      'FROM python:3.12-slim', 'WORKDIR /app', 'COPY requirements.txt ./',
      'RUN pip install --no-cache-dir -r requirements.txt', 'COPY . .', `ENV PORT=${p} PYTHONUNBUFFERED=1`, `EXPOSE ${p}`, `CMD ${JSON.stringify(['python', main])}`, ''].join('\n') };
  }
  if (has('index.php') || has('composer.json')) {
    return { type: 'PHP', port: 80, warnings, dockerfile: 'FROM php:8.3-apache\nCOPY . /var/www/html/\nEXPOSE 80\n' };
  }
  if (has('index.html')) {
    return { type: 'Static website', port: 80, warnings, dockerfile: 'FROM nginx:alpine\nCOPY . /usr/share/nginx/html\nEXPOSE 80\n' };
  }
  throw new UserError("I couldn't tell what kind of project this is. It needs a package.json, requirements.txt, index.php, index.html or a Dockerfile.");
}

export function startBuild({ tar, name, port }) {
  if (!NAME_RE.test(name || '')) throw new UserError('Names can only use lowercase letters, numbers, dash and underscore.');
  if (port && !(Number(port) >= 1 && Number(port) <= 65535)) throw new UserError('That port number is not valid.');
  const id = crypto.randomUUID();
  const job = { status: 'building', log: '', image: null, error: null };
  jobs.set(id, job);
  while (jobs.size > 20) jobs.delete(jobs.keys().next().value);
  build(job, { tar, name, port }).catch((e) => { job.status = 'error'; job.error = friendly(e); job.log += `\nFAILED: ${job.error}\n`; });
  return id;
}
export const getJob = (id) => jobs.get(id) || (() => { throw new UserError('Unknown build.'); })();

async function build(job, { tar, name, port }) {
  const log = (s) => { job.log += s; if (job.log.length > 200000) job.log = job.log.slice(-150000); };
  const { files, end } = parse(tar);
  if (!files.size) throw new UserError('The folder is empty.');
  const read = (n) => { const f = files.get(n); return dec.decode(tar.subarray(f.offset, f.offset + f.size)); };
  const p = plan(files, read, port);
  log(`Found ${files.size} files. Project type: ${p.type}\n`);
  p.warnings.forEach((w) => log(`WARNING: ${w}\n`));
  let context = tar;
  if (p.dockerfile) {
    const data = enc.encode(p.dockerfile);
    context = Buffer.concat([tar.subarray(0, end), header('Dockerfile', data.length), data, pad(data.length), END]);
    log(`\nWrote a Dockerfile for you:\n${p.dockerfile}\n`);
  }
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14).replace(/^(\d{8})/, '$1-');
  const ref = `vundu/${name}:${stamp}`;
  const body = new PassThrough(); body.end(context);
  const stream = await docker.buildImage(body, { t: ref, rm: true, labels: {
    'studio.library': 'true', 'studio.name': name, 'studio.type': p.type, 'studio.port': String(p.port || '') } });
  await new Promise((resolve, reject) => docker.modem.followProgress(stream,
    (err) => (err ? reject(err) : resolve()),
    (ev) => { if (ev.stream) log(ev.stream); else if (ev.status) log(ev.status + '\n'); if (ev.error) log(`ERROR: ${ev.error}\n`); }));
  job.image = ref; job.status = 'done';
  log(`\nDone. Saved to your Library as ${ref}\n`);
}

export async function library() {
  const imgs = await docker.listImages({ filters: JSON.stringify({ label: ['studio.library=true'] }) });
  return imgs.map((i) => ({
    id: i.Id.replace('sha256:', '').slice(0, 12), ref: (i.RepoTags || [])[0], name: i.Labels['studio.name'], type: i.Labels['studio.type'],
    port: Number(i.Labels['studio.port']) || null, created: i.Created, size: i.Size,
  })).filter((i) => i.ref).sort((a, b) => b.created - a.created);
}

// Deploy a Library project to an engine: this machine, or a server (the image is sent over SSH first if it isn't there yet).
export async function deploy(dk, { image, name, hostPort, containerPort, env, restart }) {
  const info = await docker.getImage(String(image)).inspect().catch(() => { throw new UserError('That project is not in your Library.'); });
  const L = info.Config.Labels || {};
  if (L['studio.library'] !== 'true') throw new UserError('That project is not in your Library.');
  const vars = String(env || '').split('\n').map((s) => s.trim()).filter(Boolean);
  if (vars.length > 50 || vars.some((v) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(v))) throw new UserError('Settings must look like NAME=value, one per line.');
  if (dk !== docker && (await dk.getImage(image).inspect().then((i) => i.Id, () => null)) !== info.Id) await copyImage(docker, dk, image);
  return createContainer(dk, { image, name: name || L['studio.name'], hostPort, containerPort: containerPort || L['studio.port'], restart, env: vars, labels: { 'studio.library': L['studio.name'] } });
}
