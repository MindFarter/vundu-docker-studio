import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auth, isLoggedIn, setupCode, rpID } from './auth.js';
import * as d from './docker.js';
import * as tools from './tools.js';
import * as lib from './library.js';
import * as hosts from './hosts.js';
import pkg from '../package.json' with { type: 'json' };

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1'; // Docker image sets 0.0.0.0

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback'); // so the rate limiter sees real visitors behind a local reverse proxy
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  });
  next();
});
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(root, 'public')));
app.get('/vendor/webauthn.js', (_, res) =>
  res.sendFile(path.join(root, 'node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js')));

app.use('/api/auth', auth);
function requireLogin(req, res, next) {
  return isLoggedIn(req) ? next() : res.status(401).json({ error: 'Please sign in.' });
}
app.use('/api', requireLogin); // every route below this line needs a signed-in user

// ?host=<id> picks which server to act on; no host means this machine.
app.use('/api', (req, res, next) => { try { req.dk = hosts.docker(req.query.host); next(); } catch (e) { next(e); } });

const wrap = (fn) => async (req, res) => res.json(await fn(req));
const idParam = (req) => { if (!d.ID_RE.test(req.params.id)) throw new Error('Bad id.'); return req.params.id; };

app.get('/api/containers', wrap((req) => d.listContainers(req.dk)));
app.get('/api/stats', wrap((req) => d.stats(req.dk)));
app.post('/api/containers', wrap((req) => d.createContainer(req.dk, req.body).then((id) => ({ id }))));
app.post('/api/containers/:id/update', wrap((req) => d.updateContainer(req.dk, idParam(req))));
app.post('/api/containers/:id/:action', wrap(async (req) => {
  if (!['start', 'stop', 'restart', 'remove'].includes(req.params.action)) throw new Error('Unknown action.');
  await d.containerAction(req.dk, idParam(req), req.params.action);
  return { ok: true };
}));
app.get('/api/containers/:id/logs', wrap(async (req) => ({ text: await d.logs(req.dk, idParam(req)) })));
app.get('/api/containers/:id/recipe', wrap(async (req) => ({ text: await d.recipe(req.dk, idParam(req)) })));

app.get('/api/images', wrap((req) => d.listImages(req.dk)));
app.post('/api/images/pull', wrap(async (req) => {
  if (!d.IMAGE_RE.test(req.body.name || '')) throw new Error('That image name looks wrong.');
  await d.pullImage(req.dk, req.body.name);
  return { ok: true };
}));
app.delete('/api/images/:id', wrap(async (req) => { await d.removeImage(req.dk, idParam(req)); return { ok: true }; }));
app.get('/api/volumes', wrap((req) => d.listVolumes(req.dk)));
app.delete('/api/volumes/:id', wrap(async (req) => { await d.removeVolume(req.dk, idParam(req)); return { ok: true }; }));

app.get('/api/tools', wrap(() => ({ available: tools.available(), presets: tools.PRESETS, projects: tools.projects(), workspace: tools.WORKSPACE })));
app.get('/api/tools/updates', wrap(() => tools.checkUpdates()));
app.get('/api/tools/map', wrap(async () => ({ text: await tools.map() })));
app.post('/api/tools/new-project', wrap(async (req) => ({ message: await tools.newProject(req.body.preset, req.body.folder) })));
app.post('/api/tools/project/:folder/:action', wrap(async (req) => ({ message: await tools.projectAction(req.params.folder, req.params.action) })));
app.post('/api/tools/publish', wrap(async (req) => ({ message: await tools.publish(req.body) })));

app.get('/api/where', wrap(async () => {
  const i = await d.docker.info();
  return { mode: ['localhost', '127.0.0.1', '[::1]'].includes(rpID) ? 'local' : 'web', host: rpID, dockerName: i.Name, os: i.OperatingSystem, version: pkg.version };
}));

// Library: upload a project folder (as a tar), build it into an image, deploy it.
app.post('/api/build', express.raw({ type: 'application/x-tar', limit: '300mb' }), wrap(async (req) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new d.UserError('No project received.');
  return { id: lib.startBuild({ tar: req.body, name: req.query.name, port: req.query.port }) };
}));
app.get('/api/builds/:id', wrap((req) => lib.getJob(req.params.id)));
app.get('/api/library', wrap(() => lib.library()));
app.post('/api/library/deploy', wrap((req) => lib.deploy(req.dk, req.body).then((id) => ({ id }))));

// Servers reached over SSH.
const hostId = (req) => { if (!/^[0-9a-f]{8}$/.test(req.params.id)) throw new d.UserError('Unknown server.'); return req.params.id; };
app.get('/api/hosts', wrap(() => ({ hosts: hosts.list(), authorizedLine: hosts.authorizedLine() })));
app.post('/api/hosts/probe', wrap((req) => hosts.probe(req.body)));
app.post('/api/hosts', wrap((req) => hosts.add(req.body)));
app.delete('/api/hosts/:id', wrap((req) => { hosts.remove(hostId(req)); return { ok: true }; }));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || (/^(Bad|That|Names|Unknown|Project|Repository|Pick|You)/.test(err.message) ? 400 : 500);
  res.status(status).json({ error: d.friendly(err) });
});

app.listen(PORT, HOST, () => {
  console.log(`Vundu Docker Studio running on http://${HOST}:${PORT}  (passkey domain: ${rpID})`);
  if (setupCode) console.log(`First-time setup code: ${setupCode}   (only needed to create the first passkey)`);
});
