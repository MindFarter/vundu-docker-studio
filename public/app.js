import { header, pad, END } from '/tar.js';
// Plain JavaScript, no build step. All text goes through textContent, so nothing from Docker is ever run as HTML.
const $ = (s, el = document) => el.querySelector(s);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}
async function api(path, method = 'GET', body, host) {
  if (host && host !== 'local') path += (path.includes('?') ? '&' : '?') + 'host=' + host;
  const r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.startsWith('/auth/')) { boot(); throw new Error('Please sign in.'); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong.');
  return j;
}
function toast(msg, err) {
  const t = h('div', { class: 'toast' + (err ? ' err' : '') }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), err ? 7000 : 3500);
}
// Run an action on a button: disable it while working, show a toast with the result.
async function act(btn, fn, okMsg) {
  btn.disabled = true;
  try { const r = await fn(); toast(okMsg || r?.message || 'Done.'); return r; }
  catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; }
}
function actBtn(label, cls, fn, ok) { const b = h('button', { class: 'btn ' + cls }, label); b.onclick = () => act(b, fn, ok); return b; }
function modal(title, ...content) {
  const close = () => m.remove();
  const m = h('div', { class: 'modal', onclick: (e) => e.target === m && close() },
    h('div', { class: 'box' }, h('div', { class: 'top' }, h('h2', {}, title), h('button', { class: 'btn', onclick: close }, 'Close')), ...content));
  document.body.append(m);
  return close;
}
const bytes = (n) => { for (const u of ['B', 'KB', 'MB', 'GB', 'TB']) { if (n < 1024 || u === 'TB') return (u === 'B' ? n : n.toFixed(1)) + ' ' + u; n /= 1024; } };
let where = null; // { mode: 'local' | 'web', host, dockerName, version }
const whereBadge = (w) => h('div', { class: 'where ' + w.mode }, h('b', {}, w.mode === 'local' ? 'LOCAL' : 'WEB SERVER'), h('span', {}, w.mode === 'local' ? 'This computer' : w.host));
let servers = [];   // every server we can manage: this machine first, then the ones connected over SSH
const refreshServers = async () => {
  const { hosts } = await api('/hosts');
  servers = [{ id: 'local', name: where.mode === 'local' ? 'This computer' : where.host, address: where.mode === 'local' ? location.hostname : where.host, kind: where.mode },
    ...hosts.map((x) => ({ ...x, address: x.host }))];
  return servers;
};
const chip = (kind) => h('span', { class: 'chip ' + kind }, kind === 'local' ? 'LOCAL' : 'WEB');
const serverPicker = (value, onChange) => {
  const sel = h('select', {}, servers.map((x) => h('option', { value: x.id, selected: x.id === value ? '' : null }, `${x.kind === 'local' ? 'LOCAL' : 'WEB'} · ${x.name}`)));
  sel.onchange = () => onChange(sel.value);
  return sel;
};
// replaceChildren that unpacks lists and skips null / false (so nothing prints as the word "null")
const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
const field = (label, input) => h('div', {}, h('label', {}, label), input);

// ---------- sign in ----------
async function boot() {
  clearInterval(timer);
  const s = await fetch('/api/auth/state').then((r) => r.json());
  if (s.loggedIn) return shell();
  const { startRegistration, startAuthentication, browserSupportsWebAuthn } = SimpleWebAuthnBrowser;
  const code = h('input', { placeholder: 'XXXX-XXXX', autocomplete: 'off' });
  const go = h('button', { class: 'btn primary' }, s.configured ? 'Sign in with passkey' : 'Create my passkey');
  go.onclick = () => act(go, async () => {
    if (!browserSupportsWebAuthn()) throw new Error('This browser does not support passkeys.');
    if (location.hostname !== s.rpID) throw new Error(`Passkeys are tied to the address. Open this page as ${s.rpID}.`);
    if (s.configured) {
      const optionsJSON = await api('/auth/login/options', 'POST', {});
      await api('/auth/login/verify', 'POST', { response: await startAuthentication({ optionsJSON }) });
    } else {
      const optionsJSON = await api('/auth/register/options', 'POST', { setupCode: code.value });
      await api('/auth/register/verify', 'POST', { response: await startRegistration({ optionsJSON }), name: 'First passkey' });
    }
    boot();
  }, 'Welcome!');
  $('#app').replaceChildren(h('div', { class: 'center' }, h('div', { class: 'box login' },
    h('div', { class: 'logo' }, 'V'), h('h1', {}, 'Vundu Docker Studio'), whereBadge({ mode: s.rpID === 'localhost' ? 'local' : 'web', host: s.rpID }),
    h('p', { class: 'muted' }, s.configured ? 'Use your fingerprint, face, or security key. No password needed.'
      : 'Welcome! Create a passkey with your fingerprint, face, PIN or security key. It replaces a password.'),
    !s.configured && s.needsCode && field('Setup code (shown in the server log)', code), go)));
}

// ---------- layout ----------
const pages = { containers: ['Containers', containersPage], library: ['Library', libraryPage], servers: ['Servers', serversPage], images: ['Images', imagesPage], volumes: ['Volumes', volumesPage],
  projects: ['Projects', projectsPage], map: ['Map', mapPage], publish: ['Publish', publishPage], settings: ['Settings', settingsPage], credits: ['Credits', creditsPage] };
let timer, current = 'containers';
async function shell() {
  if (!where) where = await api('/where').catch(() => null) || { mode: 'local', host: location.hostname };
  await refreshServers().catch(() => {});
  const main = h('main');
  const nav = h('nav', {}, h('div', { class: 'brand' }, h('div', { class: 'logo' }, 'V'), h('div', {}, 'Vundu', h('small', {}, 'Docker Studio'))), whereBadge(where),
    Object.entries(pages).map(([k, [name]]) => h('button', { class: 'item' + (k === current ? ' on' : ''), onclick: () => { current = k; shell(); } }, name)),
    h('div', { class: 'spacer' }),
    h('button', { class: 'item', onclick: async () => { await api('/auth/logout', 'POST'); where = null; boot(); } }, 'Sign out'),
    h('div', { class: 'ver muted' }, 'v' + (where.version || ''), ' · ', h('a', { href: 'https://github.com/MindFarter', target: '_blank', rel: 'noopener' }, 'MindFarter')));
  $('#app').replaceChildren(h('div', { class: 'shell' }, nav, main));
  clearInterval(timer);
  pages[current][1](main);
}
const head = (title, sub, ...actions) => h('div', {}, h('div', { class: 'top' }, h('h1', {}, title), h('div', { class: 'row' }, actions)), h('p', { class: 'sub' }, sub));
const empty = (t) => h('div', { class: 'empty' }, t);

// ---------- containers ----------
function containersPage(main) {
  const body = h('div');
  const add = h('button', { class: 'btn primary', onclick: () => newContainerDialog() }, '+ Run an app');
  main.append(head('Containers', 'Your apps, kept apart: LOCAL ones on this computer and WEB ones on the servers you connect.', add), body);
  const data = {}; // server id -> { list, stats, error }
  let tick = 0;
  const draw = () => {
    const rows = servers.map((v) => data[v.id] || { list: null });
    const mine = (kind) => servers.filter((x) => (kind === 'local') === (x.kind === 'local'));
    const sum = (kind, fn) => mine(kind).reduce((a, x) => a + fn(data[x.id] || {}), 0);
    const running = (d) => (d.list || []).filter((c) => c.state === 'running').length;
    const cards = [[sum('local', running), 'Running LOCAL'], ...(servers.length > 1 ? [[sum('web', running), 'Running on WEB']] : []),
      [servers.reduce((a, x) => a + ((data[x.id]?.list || []).length - running(data[x.id] || {})), 0), 'Stopped'],
      [bytes(servers.reduce((a, x) => a + Object.values(data[x.id]?.stats || {}).reduce((m, st) => m + (st.mem || 0), 0), 0)), 'Memory in use']];
    fill(body, h('div', { class: 'cards' }, cards.map(([n, l]) => h('div', { class: 'card' }, h('div', { class: 'n' }, String(n)), h('div', { class: 'l' }, l)))),
      servers.map((v) => section(v, data[v.id] || {})));
  };
  const section = (v, d) => {
    const head$ = h('div', { class: 'sec-head' }, chip(v.kind), h('b', {}, v.name), h('span', { class: 'muted' }, v.address),
      v.id !== 'local' && h('span', { class: 'spacer' }), v.id !== 'local' && h('button', { class: 'btn', onclick: () => load(v) }, 'Refresh'));
    if (d.error) return h('div', { class: 'box sec ' + v.kind }, head$, h('p', { class: 'err' }, `Can't reach this server: ${d.error}`));
    if (!d.list) return h('div', { class: 'box sec ' + v.kind }, head$, empty('Loading...'));
    if (!d.list.length) return h('div', { class: 'box sec ' + v.kind }, head$, empty(v.kind === 'local' ? 'No apps here yet. Click "+ Run an app".' : 'No apps on this server yet.'));
    const trs = d.list.map((c) => {
      const s = d.stats?.[c.id] || {}, run = c.state === 'running';
      const reload = () => load(v);
      const btn = (label, fn, cls = '', ok) => actBtn(label, cls, async () => { const r = await fn(); reload(); return r; }, ok);
      return h('tr', {},
        h('td', {}, h('span', { class: 'dot ' + c.state }), h('b', {}, c.name), c.library && h('span', { class: 'tag good' }, 'from Library'), h('div', { class: 'muted mono' }, c.image)),
        h('td', { class: 'hide-s' }, c.ports.map((p) => h('a', { class: 'tag', target: '_blank', href: `http://${v.address}:${p.host}` }, `${p.host} ↗`)), !c.ports.length && h('span', { class: 'muted' }, '-')),
        h('td', { class: 'hide-s' }, run ? [h('span', { class: 'bar' }, h('i', { style: `width:${Math.min(s.cpu || 0, 100)}%` })), (s.cpu || 0).toFixed(1) + '%'] : h('span', { class: 'muted' }, c.status)),
        h('td', { class: 'hide-s' }, run ? bytes(s.mem || 0) : ''),
        h('td', {}, h('div', { class: 'row end' },
          run ? btn('Stop', () => api(`/containers/${c.id}/stop`, 'POST', null, v.id)) : btn('Start', () => api(`/containers/${c.id}/start`, 'POST', null, v.id), 'primary'),
          run && btn('Restart', () => api(`/containers/${c.id}/restart`, 'POST', null, v.id)),
          !c.library && btn('Update', async () => {
            if (!confirm(`Update "${c.name}" on ${v.name}?\n\nThe newest version is downloaded and the app restarts (a short pause). Its saved data is kept.`)) throw new Error('Cancelled.');
            return api(`/containers/${c.id}/update`, 'POST', null, v.id);
          }),
          h('button', { class: 'btn', onclick: () => logsDialog(c, v.id) }, 'Logs'),
          h('button', { class: 'btn', onclick: () => recipeDialog(c, v.id) }, 'Recipe'),
          btn('Remove', async () => { if (!confirm(`Remove "${c.name}" from ${v.name}? Its data inside the container is lost.`)) throw new Error('Cancelled.'); await api(`/containers/${c.id}/remove`, 'POST', null, v.id); }, 'danger'))));
    });
    return h('div', { class: 'box sec ' + v.kind }, head$, h('table', {}, h('tr', {}, h('th', {}, 'App'), h('th', { class: 'hide-s' }, 'Open'), h('th', { class: 'hide-s' }, 'CPU'), h('th', { class: 'hide-s' }, 'Memory'), h('th', {})), trs));
  };
  const load = (v) => api('/containers', 'GET', null, v.id).then((list) => { data[v.id] = { ...data[v.id], list, error: null }; draw(); })
    .catch((e) => { data[v.id] = { ...data[v.id], error: e.message }; draw(); });
  const loadStats = (v) => api('/stats', 'GET', null, v.id).then((st) => { (data[v.id] ||= {}).stats = Object.fromEntries(st.map((x) => [x.id, x])); draw(); }).catch(() => {});
  const all = () => servers.forEach((v) => { load(v); if (v.id === 'local' || tick % 3 === 0) loadStats(v); tick++; });
  draw(); all();
  timer = setInterval(() => { servers.forEach((v) => { if (v.id === 'local' || tick % 3 === 0) load(v); if (v.id === 'local' || tick % 3 === 0) loadStats(v); }); tick++; }, 4000);
}
function newContainerDialog() {
  let host = 'local';
  const image = h('input', { placeholder: 'e.g. nginx or wordpress:latest' }), name = h('input', { placeholder: 'optional' });
  const hp = h('input', { type: 'number', placeholder: 'e.g. 8080' }), cp = h('input', { type: 'number', placeholder: 'e.g. 80' });
  const keep = h('select', {}, h('option', { value: 'always' }, 'Yes, keep it running'), h('option', { value: 'no' }, 'No'));
  const go = h('button', { class: 'btn primary' }, 'Run it');
  const close = modal('Run an app', h('p', { class: 'muted' }, 'Type the name of any app from Docker Hub. If it is not on the server yet, it is downloaded first.'),
    servers.length > 1 && field('Where should it run?', serverPicker(host, (v) => { host = v; })),
    field('App (image) name', image), h('div', { class: 'grid2' }, field('Name (optional)', name), field('Restart automatically?', keep)),
    h('div', { class: 'grid2' }, field('Open on this port', hp), field('App listens on port', cp)), h('div', { class: 'row end', style: 'margin-top:16px' }, go));
  go.onclick = () => act(go, async () => { await api('/containers', 'POST', { image: image.value.trim(), name: name.value.trim(), hostPort: hp.value, containerPort: cp.value, restart: keep.value }, host); close(); shell(); }, 'App started.');
}
async function logsDialog(c, host) {
  const pre = h('pre', {}, 'Loading...');
  modal(`Logs: ${c.name}`, pre);
  try { pre.textContent = (await api(`/containers/${c.id}/logs`, 'GET', null, host)).text || '(no output yet)'; pre.scrollTop = pre.scrollHeight; } catch (e) { pre.textContent = e.message; }
}
async function recipeDialog(c, host) {
  const pre = h('pre', {}, 'Loading...');
  const copy = h('button', { class: 'btn primary', onclick: () => navigator.clipboard.writeText(pre.textContent).then(() => toast('Copied.')) }, 'Copy');
  modal(`Recipe: ${c.name}`, h('p', { class: 'muted' }, 'A docker-compose file that recreates this app. Save it as docker-compose.yml and run it anywhere.'), pre, h('div', { class: 'row end', style: 'margin-top:12px' }, copy));
  try { pre.textContent = (await api(`/containers/${c.id}/recipe`, 'GET', null, host)).text; } catch (e) { pre.textContent = e.message; }
}

// ---------- library (build a folder into an image, deploy it) ----------
function libraryPage(main) {
  const body = h('div');
  main.append(head('Library', 'Turn a project folder into a Docker image, keep it here, and deploy it as a running app with one click.',
    h('button', { class: 'btn primary', onclick: () => addProjectDialog(load) }, '+ Add a project')), body);
  const load = () => api('/library').then((items) => {
    const cards = items.map((i) => h('div', { class: 'card lib' },
      h('div', { class: 'top' }, h('b', {}, i.name), h('span', { class: 'tag' }, i.type || 'custom')),
      h('div', { class: 'muted mono' }, i.ref.replace('vundu/', '')), h('div', { class: 'muted' }, `${bytes(i.size)} · built ${new Date(i.created * 1000).toLocaleString()}`),
      h('div', { class: 'row', style: 'margin-top:12px' },
        h('button', { class: 'btn primary', onclick: () => deployDialog(i) }, 'Deploy'),
        actBtn('Delete', 'danger', async () => { if (!confirm(`Delete "${i.name}" from your Library?`)) throw new Error('Cancelled.'); await api('/images/' + i.id, 'DELETE'); load(); }, 'Removed from Library.'))));
    fill(body, items.length ? h('div', { class: 'libgrid' }, cards)
      : empty('Your Library is empty. Click "+ Add a project", pick a folder with a website or app, and the Studio will package it for you.'));
  }).catch((e) => toast(e.message, true));
  load();
}

const SKIP = /(^|\/)(node_modules|\.git|__pycache__|\.venv|venv|\.DS_Store)(\/|$)/;
function addProjectDialog(done) {
  let files = [];
  const pick = h('input', { type: 'file', webkitdirectory: '', multiple: '', style: 'display:none' });
  const name = h('input', { placeholder: 'my-app' }), port = h('input', { type: 'number', placeholder: 'automatic' });
  const info = h('p', { class: 'muted' }, 'No folder chosen yet.');
  const go = h('button', { class: 'btn primary', disabled: '' }, 'Build image');
  const log = h('pre', { style: 'display:none;margin-top:14px' });
  const chooser = h('button', { class: 'btn', onclick: () => pick.click() }, 'Choose project folder...');
  pick.onchange = () => {
    files = [...pick.files].filter((f) => !SKIP.test(f.webkitRelativePath));
    const total = files.reduce((a, f) => a + f.size, 0);
    const folder = (pick.files[0]?.webkitRelativePath || '').split('/')[0];
    name.value = folder.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    info.textContent = files.length ? `"${folder}": ${files.length} files, ${bytes(total)} (node_modules and .git are left out)` : 'That folder is empty.';
    go.disabled = !files.length || total > 290 * 1024 * 1024;
    if (total > 290 * 1024 * 1024) info.textContent += ' - too big (limit 290 MB).';
  };
  const close = modal('Add a project', h('p', { class: 'muted' }, 'Pick the folder that holds your project. Websites, Node.js, Python and PHP projects are detected automatically, or include your own Dockerfile.'),
    pick, h('div', { class: 'row' }, chooser, info), h('div', { class: 'grid2' }, field('Name', name), field('App listens on port (optional)', port)), log,
    h('div', { class: 'row end', style: 'margin-top:16px' }, go));
  go.onclick = () => act(go, async () => {
    const parts = [];
    for (const f of files) { const rel = f.webkitRelativePath.split('/').slice(1).join('/'); parts.push(header(rel, f.size), f, pad(f.size)); }
    parts.push(END);
    log.style.display = 'block'; log.textContent = 'Uploading...\n';
    const q = new URLSearchParams({ name: name.value.trim(), ...(port.value && { port: port.value }) });
    const r = await fetch('/api/build?' + q, { method: 'POST', headers: { 'Content-Type': 'application/x-tar' }, body: new Blob(parts) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Upload failed.');
    for (;;) {
      await new Promise((ok) => setTimeout(ok, 1000));
      const job = await api('/builds/' + j.id);
      log.textContent = job.log; log.scrollTop = log.scrollHeight;
      if (job.status === 'error') throw new Error(job.error);
      if (job.status === 'done') { done(); go.replaceWith(h('button', { class: 'btn primary', onclick: () => { close(); deployDialog({ ref: job.image, name: name.value.trim() }); } }, 'Deploy now')); return { message: 'Image built and saved to your Library.' }; }
    }
  });
}

async function deployDialog(item) {
  if (!item.id) item = (await api('/library')).find((i) => i.ref === item.ref) || item;
  let host = 'local', target = servers[0];
  const name = h('input', { value: item.name }), hp = h('input', { type: 'number' }), cp = h('input', { type: 'number', value: item.port || '', placeholder: 'e.g. 3000' });
  const env = h('textarea', { rows: '3', placeholder: 'One per line, e.g.\nDATABASE_URL=...' });
  const keep = h('select', {}, h('option', { value: 'always' }, 'Yes, keep it running'), h('option', { value: 'no' }, 'No'));
  const note = h('div', { class: 'where-note' });
  const draw = () => {
    target = servers.find((x) => x.id === host);
    const u = `http://${target.kind === 'local' && target.id === 'local' ? (where.mode === 'local' ? 'localhost' : where.host) : target.address}:${hp.value || '?'}`;
    note.className = 'where-note ' + (target.kind === 'local' ? 'local' : 'web');
    note.replaceChildren(h('b', {}, target.kind === 'local' ? 'LOCAL: ' : 'WEB SERVER: '),
      target.id === 'local'
        ? (where.mode === 'local' ? `this app will run on this computer (${where.dockerName}) and can only be opened from here, at ` : `this app will run on ${where.host} (Docker on ${where.dockerName}) and anyone who can reach that port can open it, at `)
        : `this app will run on ${target.name} (${target.address}). The Studio first sends the project there over SSH, then anyone who can reach that port can open it, at `,
      h('b', {}, u), target.kind === 'web' || target.id !== 'local' ? '. Open that port in the server firewall, or point your reverse proxy at it.' : '.');
  };
  const suggest = async () => {
    const used = new Set((await api('/containers', 'GET', null, host).catch(() => [])).flatMap((c) => c.ports.map((p) => p.host)));
    if (host === 'local') used.add(Number(location.port) || (location.protocol === 'https:' ? 443 : 80)); // the Studio's own port
    let free = item.port && item.port > 1023 ? item.port : 8080;
    while (used.has(free)) free++;
    hp.value = free; draw();
  };
  hp.oninput = draw;
  const go = h('button', { class: 'btn primary' }, 'Deploy');
  const close = modal(`Deploy "${item.name}"`, note,
    servers.length > 1 && field('Where should it run?', serverPicker(host, (v) => { host = v; suggest(); })),
    h('div', { class: 'grid2' }, field('Container name', name), field('Restart automatically?', keep)),
    h('div', { class: 'grid2' }, field('Open on this port', hp), field('App listens on port', cp)),
    field('Settings (optional)', env), h('div', { class: 'row end', style: 'margin-top:16px' }, go));
  suggest();
  go.onclick = () => act(go, async () => {
    go.textContent = host === 'local' ? 'Deploying...' : 'Sending and deploying...';
    try { await api('/library/deploy', 'POST', { image: item.ref, name: name.value.trim(), hostPort: hp.value, containerPort: cp.value, env: env.value, restart: keep.value }, host); }
    finally { go.textContent = 'Deploy'; }
    close(); current = 'containers'; shell();
  }, 'Deployed! Your app is starting.');
}

// ---------- images ----------
function imagesPage(main) {
  let host = 'local';
  const body = h('div'), name = h('input', { placeholder: 'Download an app, e.g. nginx:latest' });
  const pull = h('button', { class: 'btn primary' }, 'Download'), chk = h('button', { class: 'btn' }, 'Check for updates');
  const pick = serverPicker(host, (v) => { host = v; updates = {}; chk.style.display = v === 'local' ? '' : 'none'; load(); });
  main.append(head('Images', 'Apps downloaded to a server. Choose which one:', servers.length > 1 && pick, name, pull, chk), body);
  let updates = {};
  const load = () => api('/images', 'GET', null, host).then((imgs) => {
    const rows = imgs.map((i) => h('tr', {},
      h('td', {}, i.tags.length ? i.tags.map((t) => h('span', { class: 'tag mono' }, t)) : h('span', { class: 'muted mono' }, i.id)),
      h('td', {}, bytes(i.size)),
      h('td', {}, i.inUse && h('span', { class: 'tag good' }, 'in use'), i.tags.map((t) => updates[t] === 'update' ? h('span', { class: 'tag warn' }, 'update available') : updates[t] === 'ok' ? h('span', { class: 'tag good' }, 'up to date') : null)),
      h('td', {}, h('div', { class: 'row end' }, actBtn('Remove', 'danger', async () => { await api('/images/' + i.id, 'DELETE', null, host); load(); }, 'Image removed.')))));
    fill(body, imgs.length ? h('div', { class: 'box' }, h('table', {}, h('tr', {}, h('th', {}, 'Image'), h('th', {}, 'Size'), h('th', {}, 'Status'), h('th', {})), rows)) : empty('No images yet.'));
  }).catch((e) => { fill(body, h('div', { class: 'box' }, h('p', { class: 'err' }, e.message))); });
  pull.onclick = () => act(pull, async () => { await api('/images/pull', 'POST', { name: name.value.trim() }, host); name.value = ''; load(); }, 'Downloaded.');
  chk.onclick = () => act(chk, async () => { updates = Object.fromEntries((await api('/tools/updates')).map((u) => [u.image, u.status])); load(); return { message: 'Update check finished.' }; });
  load();
}

// ---------- volumes ----------
function volumesPage(main) {
  let host = 'local';
  const body = h('div');
  main.append(head('Volumes', 'Storage that keeps your app data safe, even when an app is removed.', servers.length > 1 && serverPicker(host, (v) => { host = v; load(); })), body);
  const load = () => api('/volumes', 'GET', null, host).then((vols) => {
    const rows = vols.map((x) => h('tr', {}, h('td', { class: 'mono' }, x.name), h('td', {}, x.inUse ? h('span', { class: 'tag good' }, 'in use') : h('span', { class: 'tag' }, 'unused')),
      h('td', {}, h('div', { class: 'row end' }, actBtn('Delete', 'danger', async () => { if (!confirm(`Delete "${x.name}" and ALL its data?`)) throw new Error('Cancelled.'); await api('/volumes/' + encodeURIComponent(x.name), 'DELETE', null, host); load(); }, 'Volume deleted.')))));
    fill(body, vols.length ? h('div', { class: 'box' }, h('table', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Status'), h('th', {})), rows)) : empty('No volumes.'));
  }).catch((e) => { fill(body, h('div', { class: 'box' }, h('p', { class: 'err' }, e.message))); });
  load();
}

// ---------- servers (connect over SSH) ----------
function serversPage(main) {
  const body = h('div');
  main.append(head('Servers', 'Manage apps on your web servers from here. The Studio connects over SSH and only ever talks to Docker.',
    h('button', { class: 'btn primary', onclick: connectDialog }, '+ Connect a server')), body);
  const rows = servers.map((v) => h('tr', {}, h('td', {}, chip(v.kind)), h('td', {}, h('b', {}, v.name), h('div', { class: 'muted mono' }, v.id === 'local' ? 'Where the Studio itself runs' : `${v.user}@${v.address}:${v.port}`)),
    h('td', { class: 'muted mono hide-s' }, v.fingerprint || ''),
    h('td', {}, v.id === 'local' ? null : h('div', { class: 'row end' },
      actBtn('Test', '', async () => { const l = await api('/containers', 'GET', null, v.id); return { message: `Connected. ${l.length} app(s) found.` }; }),
      actBtn('Remove', 'danger', async () => { if (!confirm(`Disconnect "${v.name}"? Nothing on the server is changed.`)) throw new Error('Cancelled.'); await api('/hosts/' + v.id, 'DELETE'); shell(); }, 'Server removed.')))));
  fill(body, h('div', { class: 'box' }, h('table', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Server'), h('th', { class: 'hide-s' }, 'Trusted fingerprint'), h('th', {})), rows)),
    servers.length === 1 && empty('No web servers connected yet. Click "+ Connect a server" to add one.'));
}
async function connectDialog() {
  const { authorizedLine } = await api('/hosts');
  const cmd = `mkdir -p ~/.ssh && echo '${authorizedLine}' >> ~/.ssh/authorized_keys`;
  const name = h('input', { placeholder: 'My web server' }), addr = h('input', { placeholder: 'server.example.com or 203.0.113.5' });
  const user = h('input', { placeholder: 'ubuntu' }), port = h('input', { type: 'number', value: 22 });
  const result = h('div'), check = h('button', { class: 'btn' }, 'Check connection'), save = h('button', { class: 'btn primary', disabled: '' }, 'Trust and connect');
  let found = null;
  const body = () => ({ host: addr.value.trim(), port: port.value, user: user.value.trim() });
  const close = modal('Connect a web server',
    h('p', { class: 'muted' }, 'The Studio has its own SSH key, so your personal keys are never used. Docker must already be installed on the server.'),
    h('div', { class: 'where-note web' }, h('b', {}, '1. Allow the Studio on your server. '), 'Log in to the server and run this once:'),
    h('pre', { style: 'margin-top:8px;max-height:150px' }, cmd),
    h('div', { class: 'row end', style: 'margin:8px 0' }, h('button', { class: 'btn', onclick: () => navigator.clipboard.writeText(cmd).then(() => toast('Copied.')) }, 'Copy command')),
    h('p', { class: 'muted' }, 'That key can only talk to Docker: it cannot open a shell on your server.'),
    h('b', {}, '2. Tell the Studio where the server is'),
    h('div', { class: 'grid2' }, field('Name', name), field('Linux user', user)), h('div', { class: 'grid2' }, field('Server address', addr), field('SSH port', port)),
    h('div', { class: 'row', style: 'margin-top:14px' }, check), result, h('div', { class: 'row end', style: 'margin-top:14px' }, save));
  check.onclick = () => act(check, async () => {
    found = null; save.disabled = true; fill(result, h('p', { class: 'muted' }, 'Connecting...'));
    const r = await api('/hosts/probe', 'POST', body());
    if (!r.ok) { fill(result, h('p', { class: 'err' }, r.error), r.fingerprint && h('p', { class: 'muted mono' }, 'Server fingerprint: ' + r.fingerprint)); throw new Error('Not connected yet.'); }
    found = r; save.disabled = false;
    fill(result, h('div', { class: 'where-note local' }, h('b', {}, 'Connected. '), `Docker ${r.version} on "${r.dockerName}".`),
      h('p', {}, 'Check this fingerprint matches your server before you trust it:'), h('pre', { style: 'max-height:none' }, r.fingerprint),
      h('p', { class: 'muted' }, 'On the server run: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub (it should match one of the /etc/ssh/ssh_host_*_key.pub files).'));
    return { message: 'Connected.' };
  });
  save.onclick = () => act(save, async () => { await api('/hosts', 'POST', { ...body(), name: name.value.trim(), fingerprint: found.fingerprint }); close(); current = 'servers'; shell(); }, 'Server connected.');
}

// ---------- projects (kool) ----------
function projectsPage(main) {
  const body = h('div');
  main.append(head('Projects', 'Start a new website or app from a ready-made template. No setup needed.'), body);
  api('/tools').then((t) => {
    let preset = 'wordpress';
    const folder = h('input', { placeholder: 'my-first-site' });
    const grid = h('div', { class: 'presets' });
    const drawPresets = () => grid.replaceChildren(...t.presets.map((p) => h('button', { class: 'btn' + (p === preset ? ' on' : ''), onclick: () => { preset = p; drawPresets(); } }, p)));
    drawPresets();
    const go = h('button', { class: 'btn primary' }, 'Create project');
    go.onclick = () => act(go, async () => { const r = await api('/tools/new-project', 'POST', { preset, folder: folder.value.trim() }); folder.value = ''; main.replaceChildren(); projectsPage(main); return r; });
    const rows = t.projects.map((p) => h('tr', {}, h('td', { class: 'mono' }, p),
      h('td', {}, h('div', { class: 'row end' }, actBtn('Start', 'primary', () => api(`/tools/project/${p}/start`, 'POST')), actBtn('Stop', '', () => api(`/tools/project/${p}/stop`, 'POST'))))));
    const list = t.projects.length ? h('div', { class: 'box' }, h('h2', {}, 'Your projects'), h('table', {}, rows)) : null;
    fill(body, !t.available.kool ? h('div', { class: 'box' }, 'The "kool" tool is not installed yet. Run ', h('code', {}, 'npm run tools'), '.') : null,
      h('div', { class: 'box' }, h('h2', {}, '1. Pick a template'), grid, field('2. Name your project', folder), h('div', { class: 'row end', style: 'margin-top:14px' }, go),
        h('p', { class: 'muted' }, `Projects are saved in: ${t.workspace}`)), list);
  });
}

// ---------- map (decompose) ----------
function mapPage(main) {
  const out = h('pre', {}, 'Click "Draw map" to see how your running containers talk to each other.');
  const go = h('button', { class: 'btn primary' }, 'Draw map');
  go.onclick = () => act(go, async () => { out.textContent = 'Scanning...'; try { out.textContent = (await api('/tools/map')).text; } catch (e) { out.textContent = e.message; throw e; } }, 'Map ready.');
  main.append(head('Map', 'See which of your apps are connected to which.', go), h('div', { class: 'box' }, out));
}

// ---------- publish (docker-pushrm) ----------
function publishPage(main) {
  const body = h('div');
  main.append(head('Publish', 'Put your project description (README.md) on Docker Hub, Quay or Harbor.'), body);
  api('/tools').then((t) => {
    const folder = h('select', {}, t.projects.map((p) => h('option', {}, p)));
    const repo = h('input', { placeholder: 'myname/myapp' }), user = h('input', { placeholder: 'optional if you used "docker login"' }), pass = h('input', { type: 'password', placeholder: 'optional, never stored' });
    const go = h('button', { class: 'btn primary' }, 'Publish README');
    go.onclick = () => act(go, async () => { const r = await api('/tools/publish', 'POST', { repo: repo.value.trim(), folder: folder.value, user: user.value, pass: pass.value }); pass.value = ''; return r; });
    fill(body, h('div', { class: 'box' }, field('Project', folder), field('Where on Docker Hub', repo), h('div', { class: 'grid2' }, field('Username', user), field('Password or token', pass)), h('div', { class: 'row end', style: 'margin-top:14px' }, go)));
    if (!t.projects.length) body.prepend(empty('Create a project first (Projects page).'));
  });
}

// ---------- settings (passkeys) ----------
function settingsPage(main) {
  const body = h('div'), add = h('button', { class: 'btn primary' }, '+ Add another passkey');
  main.append(head('Settings', 'Your passkeys. Add one per device so you never get locked out.', add), body);
  const load = () => api('/auth/passkeys').then((keys) => {
    const rows = keys.map((x) => h('tr', {}, h('td', {}, h('b', {}, x.name)), h('td', { class: 'muted' }, new Date(x.created).toLocaleDateString()),
      h('td', {}, h('div', { class: 'row end' }, actBtn('Remove', 'danger', async () => { await api('/auth/passkeys/' + x.id, 'DELETE'); load(); }, 'Passkey removed.')))));
    fill(body, h('div', { class: 'box' }, h('table', {}, rows)));
  });
  add.onclick = () => act(add, async () => {
    const optionsJSON = await api('/auth/register/options', 'POST', {});
    await api('/auth/register/verify', 'POST', { response: await SimpleWebAuthnBrowser.startRegistration({ optionsJSON }), name: prompt('Name this device:', 'My device') || 'My device' });
    load();
  }, 'Passkey added.');
  load();
}

// ---------- credits ----------
function creditsPage(main) {
  const tools = [['Dockly', 'lirantal/dockly', 'Dan Lirant', 'MIT', 'inspiration for the container list'], ['lazydocker', 'jesseduffield/lazydocker', 'Jesse Duffield', 'MIT', 'inspiration for logs and the all-in-one view'],
    ['ctop', 'bcicen/ctop', 'Bradley Cicenas', 'MIT', 'inspiration for live CPU and memory'], ['decompose', 's0rg/decompose', 's0rg', 'MIT', 'powers the Map page'],
    ['kool', 'kool-dev/kool', 'Kool Dev', 'MIT', 'powers Projects'], ['lstags', 'ivanilves/lstags', 'Ivan Ilves', 'Apache-2.0', 'powers Check for updates'],
    ['docker-pushrm', 'christian-korneck/docker-pushrm', 'Christian Korneck', 'MIT', 'powers Publish']];
  main.append(head('Credits', 'Vundu Docker Studio stands on the work of these open-source projects. Thank you to their authors.'),
    h('div', { class: 'box' }, h('table', {}, tools.map(([n, r, a, l, w]) => h('tr', {}, h('td', {}, h('a', { href: 'https://github.com/' + r, target: '_blank', rel: 'noopener' }, n)), h('td', {}, a), h('td', {}, h('span', { class: 'tag' }, l)), h('td', { class: 'muted' }, w))))),
    h('p', { class: 'muted' }, 'Full licence texts are in the licenses/ folder and THIRD_PARTY_NOTICES.md. Vundu Docker Studio itself is MIT licensed and made by ', h('a', { href: 'https://github.com/MindFarter', target: '_blank', rel: 'noopener' }, 'MindFarter'), '.'));
}

boot();
