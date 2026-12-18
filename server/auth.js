// Passkey (WebAuthn) login. One owner, many passkeys. No passwords anywhere.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';

const PUBLIC_URL = new URL(process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`);
export const rpID = PUBLIC_URL.hostname;
const origin = PUBLIC_URL.origin;
const secure = PUBLIC_URL.protocol === 'https:';
const file = path.join(process.env.DATA_DIR || 'data', 'auth.json');

const b64 = (buf) => Buffer.from(buf).toString('base64url');
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function load() {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return { userID: b64(crypto.randomBytes(16)), credentials: [] }; }
}
function save(s) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(s, null, 2), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}

// Local use (localhost) needs no setup code: only a browser on this machine can pass the origin check.
// A public address needs the one-time code printed in the server log, so a stranger can't claim a fresh install.
const needsCode = rpID !== 'localhost';
export const setupCode = needsCode ? crypto.randomBytes(4).toString('hex').toUpperCase().replace(/(....)(....)/, '$1-$2') : null;

const sessions = new Map();   // token -> expiry
const challenges = new Map(); // cookie id -> { challenge, expires }
const attempts = new Map();   // ip -> { n, reset }

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const setCookie = (res, name, val, maxAge) =>
  res.append('Set-Cookie', `${name}=${val}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);

export function isLoggedIn(req) {
  const t = cookies(req).vds;
  const exp = t && sessions.get(t);
  if (exp && exp > Date.now()) return true;
  if (t) sessions.delete(t);
  return false;
}
function startSession(res) {
  const t = crypto.randomBytes(32).toString('hex');
  sessions.set(t, Date.now() + 12 * 3600e3);
  setCookie(res, 'vds', t, 12 * 3600);
}
function putChallenge(res, challenge) {
  const id = crypto.randomBytes(16).toString('hex');
  challenges.set(id, { challenge, expires: Date.now() + 5 * 60e3 });
  setCookie(res, 'vdc', id, 300);
}
function takeChallenge(req) {
  const id = cookies(req).vdc;
  const c = id && challenges.get(id);
  challenges.delete(id);
  return c && c.expires > Date.now() ? c.challenge : null;
}
function limited(req, res) {
  const now = Date.now();
  const a = attempts.get(req.ip);
  if (!a || a.reset < now) attempts.set(req.ip, { n: 1, reset: now + 5 * 60e3 });
  else if (++a.n > 10) { res.status(429).json({ error: 'Too many tries. Wait a few minutes and try again.' }); return true; }
  return false;
}

export const auth = Router();

auth.get('/state', (req, res) =>
  res.json({ configured: load().credentials.length > 0, loggedIn: isLoggedIn(req), needsCode, rpID }));

auth.post('/register/options', async (req, res) => {
  const s = load();
  if (s.credentials.length === 0) {
    if (limited(req, res)) return;
    if (needsCode && !same(String(req.body?.setupCode || '').trim().toUpperCase(), setupCode))
      return res.status(403).json({ error: 'That setup code is not right. Look for it in the server log.' });
  } else if (!isLoggedIn(req)) return res.status(401).json({ error: 'Please sign in first.' });
  const opts = await generateRegistrationOptions({
    rpName: 'Vundu Docker Studio', rpID, userName: 'owner', userID: unb64(s.userID),
    attestationType: 'none',
    excludeCredentials: s.credentials.map((c) => ({ id: c.id, transports: c.transports })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  });
  putChallenge(res, opts.challenge);
  res.json(opts);
});

auth.post('/register/verify', async (req, res) => {
  const s = load();
  const first = s.credentials.length === 0;
  if (!first && !isLoggedIn(req)) return res.status(401).json({ error: 'Please sign in first.' });
  const challenge = takeChallenge(req);
  if (!challenge) return res.status(400).json({ error: 'That took too long. Please try again.' });
  const v = await verifyRegistrationResponse({
    response: req.body.response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID,
  });
  if (!v.verified) return res.status(400).json({ error: 'Passkey could not be verified.' });
  const c = v.registrationInfo.credential;
  s.credentials.push({
    id: c.id, publicKey: b64(c.publicKey), counter: c.counter, transports: c.transports,
    name: String(req.body.name || 'My passkey').slice(0, 40), created: new Date().toISOString(),
  });
  save(s);
  if (first) startSession(res);
  res.json({ ok: true });
});

auth.post('/login/options', async (req, res) => {
  if (limited(req, res)) return;
  const s = load();
  if (!s.credentials.length) return res.status(400).json({ error: 'No passkey yet.' });
  const opts = await generateAuthenticationOptions({
    rpID, userVerification: 'required',
    allowCredentials: s.credentials.map((c) => ({ id: c.id, transports: c.transports })),
  });
  putChallenge(res, opts.challenge);
  res.json(opts);
});

auth.post('/login/verify', async (req, res) => {
  const s = load();
  const challenge = takeChallenge(req);
  const cred = s.credentials.find((c) => c.id === req.body.response?.id);
  if (!challenge || !cred) return res.status(400).json({ error: 'Sign-in failed. Please try again.' });
  const v = await verifyAuthenticationResponse({
    response: req.body.response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID,
    credential: { id: cred.id, publicKey: unb64(cred.publicKey), counter: cred.counter, transports: cred.transports },
  });
  if (!v.verified) return res.status(401).json({ error: 'Sign-in failed.' });
  cred.counter = v.authenticationInfo.newCounter;
  save(s);
  startSession(res);
  res.json({ ok: true });
});

auth.post('/logout', (req, res) => {
  sessions.delete(cookies(req).vds);
  setCookie(res, 'vds', '', 0);
  res.json({ ok: true });
});

auth.get('/passkeys', (req, res) => {
  if (!isLoggedIn(req)) return res.status(401).json({ error: 'Please sign in first.' });
  res.json(load().credentials.map(({ id, name, created }) => ({ id, name, created })));
});

auth.delete('/passkeys/:id', (req, res) => {
  if (!isLoggedIn(req)) return res.status(401).json({ error: 'Please sign in first.' });
  const s = load();
  if (s.credentials.length < 2) return res.status(400).json({ error: 'You need to keep at least one passkey.' });
  s.credentials = s.credentials.filter((c) => c.id !== req.params.id);
  save(s);
  res.json({ ok: true });
});
