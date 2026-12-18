// Everything that talks to the Docker Engine directly (what dockly, lazydocker and ctop do under the hood).
import Docker from 'dockerode';

export const docker = new Docker({ socketPath: process.env.DOCKER_SOCKET || '/var/run/docker.sock' });

export class UserError extends Error { status = 400; }
export const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
export const IMAGE_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.\/:@-]{0,200}$/;

const nice = (c) => ({
  id: c.Id.slice(0, 12), name: (c.Names[0] || '').replace(/^\//, ''), image: c.Image,
  state: c.State, status: c.Status, created: c.Created, library: c.Labels?.['studio.library'] || null,
  ports: [...new Map(c.Ports.filter((p) => p.PublicPort).map((p) => [`${p.PublicPort}/${p.Type}`, { host: p.PublicPort, container: p.PrivatePort, type: p.Type }])).values()],
});

export const listContainers = async (dk) => (await dk.listContainers({ all: true })).map(nice);

export async function containerAction(dk, id, action) {
  const c = dk.getContainer(id);
  if (action === 'remove') return c.remove({ force: true });
  return c[action]();
}

function demux(buf) {
  let out = '';
  for (let i = 0; i + 8 <= buf.length;) {
    const len = buf.readUInt32BE(i + 4);
    out += buf.toString('utf8', i + 8, i + 8 + len);
    i += 8 + len;
  }
  return out;
}
export async function logs(dk, id) {
  const c = dk.getContainer(id);
  const info = await c.inspect();
  const buf = await c.logs({ stdout: true, stderr: true, tail: 300, timestamps: true });
  return info.Config.Tty ? buf.toString('utf8') : demux(buf);
}

// One-shot stats for every running container: the live graphs ctop shows in a terminal.
export async function stats(dk) {
  const running = (await dk.listContainers()).map(nice);
  return Promise.all(running.map(async (c) => {
    try {
      const s = await dk.getContainer(c.id).stats({ stream: false });
      const cpuDelta = s.cpu_stats.cpu_usage.total_usage - s.precpu_stats.cpu_usage.total_usage;
      const sysDelta = s.cpu_stats.system_cpu_usage - s.precpu_stats.system_cpu_usage;
      const cpu = sysDelta > 0 ? (cpuDelta / sysDelta) * (s.cpu_stats.online_cpus || 1) * 100 : 0;
      const mem = s.memory_stats.usage - (s.memory_stats.stats?.inactive_file ?? s.memory_stats.stats?.cache ?? 0);
      const net = Object.values(s.networks || {});
      return {
        id: c.id, cpu, mem: Math.max(mem, 0), memLimit: s.memory_stats.limit,
        rx: net.reduce((a, n) => a + n.rx_bytes, 0), tx: net.reduce((a, n) => a + n.tx_bytes, 0),
      };
    } catch { return { id: c.id, cpu: 0, mem: 0, memLimit: 0, rx: 0, tx: 0 }; }
  }));
}

export async function listImages(dk) {
  const imgs = await dk.listImages();
  return imgs.map((i) => ({ id: i.Id.replace('sha256:', '').slice(0, 12), tags: (i.RepoTags || []).filter((t) => t !== '<none>:<none>'), size: i.Size, created: i.Created, inUse: i.Containers > 0 }));
}
export const removeImage = (dk, id) => dk.getImage(id).remove();

// "nginx" alone would make Docker download EVERY tag of nginx, so always name a tag.
export const withTag = (n) => (/[:@][^/]*$/.test(n) ? n : n + ':latest');
export const pullImage = (dk, name) => new Promise((resolve, reject) => {
  dk.pull(withTag(name), (err, stream) => err ? reject(err)
    : dk.modem.followProgress(stream, (e) => (e ? reject(e) : resolve())));
});

export const listVolumes = async (dk) => {
  const [{ Volumes }, cs] = await Promise.all([dk.listVolumes(), dk.listContainers({ all: true })]);
  const used = new Set(cs.flatMap((c) => c.Mounts.map((m) => m.Name)));
  return (Volumes || []).map((v) => ({ name: v.Name, driver: v.Driver, inUse: used.has(v.Name) }));
};
export const removeVolume = (dk, name) => dk.getVolume(name).remove();

// The simple "run an app" form: image + optional port + restart policy.
export async function createContainer(dk, { image, name, hostPort, containerPort, restart, env = [], labels = {} }) {
  if (!IMAGE_RE.test(image)) throw new UserError('That image name looks wrong.');
  if (name && !ID_RE.test(name)) throw new UserError('Names can only use letters, numbers, dot, dash and underscore.');
  const port = (n) => { n = Number(n); if (!Number.isInteger(n) || n < 1 || n > 65535) throw new UserError('That port number is not valid.'); return n; };
  try { await dk.getImage(image).inspect(); } catch { await pullImage(dk, image); }
  const opts = { Image: image, name: name || undefined, Env: env, Labels: labels, HostConfig: { RestartPolicy: { Name: restart === 'always' ? 'unless-stopped' : 'no' } } };
  if (hostPort && containerPort) {
    const key = `${port(containerPort)}/tcp`;
    opts.ExposedPorts = { [key]: {} };
    opts.HostConfig.PortBindings = { [key]: [{ HostPort: String(port(hostPort)) }] };
  }
  const c = await dk.createContainer(opts);
  try { await c.start(); } catch (e) { await c.remove({ force: true }); throw e; } // don't leave a half-made container behind
  return c.id.slice(0, 12);
}

// Update an app: download the newest version of its image, then recreate the container the same way.
// The old container is kept (renamed) until the new one is running, so a failure rolls back.
export async function updateContainer(dk, id) {
  const i = await dk.getContainer(id).inspect();
  const old = dk.getContainer(i.Id); // by ID: its name is about to move to the new container
  if (i.Config.Labels?.['studio.library'] === 'true') throw new UserError('This app was built from your Library. Rebuild it in the Library and deploy it again to update it.');
  const ref = i.Config.Image;
  if (!IMAGE_RE.test(ref) || /^sha256:/.test(ref)) throw new UserError('This app has no updatable image name.');
  await pullImage(dk, ref);
  if ((await dk.getImage(ref).inspect()).Id === i.Image) return { updated: false, message: 'Already up to date.' };

  const name = i.Name.replace(/^\//, '');
  const nets = Object.entries(i.NetworkSettings.Networks || {});
  const cfg = { ...i.Config, name, HostConfig: structuredClone(i.HostConfig) };
  if (cfg.Hostname === i.Id.slice(0, 12)) delete cfg.Hostname;
  const bound = new Set((cfg.HostConfig.Binds || []).map((b) => b.split(':')[0]));
  for (const m of i.Mounts || []) // keep anonymous volumes (data) attached to the new container
    if (m.Type === 'volume' && !bound.has(m.Name) && !(cfg.HostConfig.Mounts || []).some((x) => x.Target === m.Destination))
      (cfg.HostConfig.Binds ||= []).push(`${m.Name}:${m.Destination}${m.RW ? '' : ':ro'}`);
  const keep = (n) => ({ Aliases: (n.Aliases || []).filter((a) => !i.Id.startsWith(a)) });
  if (nets.length && !['host', 'none'].includes(cfg.HostConfig.NetworkMode) && !cfg.HostConfig.NetworkMode.startsWith('container:'))
    cfg.NetworkingConfig = { EndpointsConfig: { [nets[0][0]]: keep(nets[0][1]) } };

  const wasRunning = i.State.Running, parked = `${name}-old-${Date.now()}`;
  if (wasRunning) await old.stop();
  await old.rename({ name: parked });
  let fresh;
  try {
    fresh = await dk.createContainer(cfg);
    for (const [n, e] of nets.slice(1)) await dk.getNetwork(n).connect({ Container: fresh.id, EndpointConfig: keep(e) });
    if (wasRunning) await fresh.start();
  } catch (e) {
    if (fresh) await fresh.remove({ force: true }).catch(() => {});
    await old.rename({ name }); if (wasRunning) await old.start().catch(() => {});
    throw e;
  }
  await old.remove(); // volumes are not removed
  return { updated: true, message: 'Updated to the newest version.' };
}

// "Save as recipe": rebuild a docker-compose file from a running container.
// JSON strings are valid YAML, so no YAML library is needed.
export async function recipe(dk, id) {
  const i = await dk.getContainer(id).inspect();
  const name = i.Name.replace(/^\//, '');
  const q = JSON.stringify;
  const lines = ['services:', `  ${name}:`, `    image: ${q(i.Config.Image)}`, `    container_name: ${q(name)}`];
  const rp = i.HostConfig.RestartPolicy?.Name;
  if (rp && rp !== 'no') lines.push(`    restart: ${q(rp)}`);
  const ports = Object.entries(i.HostConfig.PortBindings || {}).flatMap(([cp, binds]) => (binds || []).map((b) => `${b.HostPort}:${cp}`));
  if (ports.length) lines.push('    ports:', ...ports.map((p) => `      - ${q(p)}`));
  const env = (i.Config.Env || []).filter((e) => !/^(PATH|HOME|HOSTNAME)=/.test(e));
  if (env.length) lines.push('    environment:', ...env.map((e) => `      - ${q(e)}`));
  const vols = (i.Mounts || []).map((m) => `${m.Type === 'volume' ? m.Name : m.Source}:${m.Destination}${m.RW ? '' : ':ro'}`);
  if (vols.length) lines.push('    volumes:', ...vols.map((v) => `      - ${q(v)}`));
  const named = (i.Mounts || []).filter((m) => m.Type === 'volume').map((m) => m.Name);
  if (named.length) lines.push('', 'volumes:', ...named.map((n) => `  ${q(n)}:`));
  return lines.join('\n') + '\n';
}

// Turn Docker's technical errors into plain English.
export function friendly(err) {
  const m = String(err.message || err);
  if (/port is already allocated|address already in use/i.test(m)) return 'That port is already used by another app. Pick a different port number.';
  if (/No such (container|image)/i.test(m)) return 'That item no longer exists. Refresh the page.';
  if (/already in use by container|Conflict.*name/i.test(m)) return 'Something with that name already exists. Choose another name.';
  if (/ENOENT.*docker\.sock|ECONNREFUSED/i.test(m)) return 'Cannot reach Docker. Is Docker running, and is the Studio allowed to use it?';
  if (/EACCES.*docker\.sock/i.test(m)) return 'Permission denied for Docker. Add your user to the "docker" group.';
  if (/pull access denied|not found.*manifest|manifest.*not found/i.test(m)) return 'Docker could not find that image. Check the spelling and tag.';
  if (/no such host|TLS handshake|i\/o timeout|dial tcp/i.test(m)) return 'Docker could not reach the internet to download what it needs. Check the connection and try again.';
  if (/image is being used|image is referenced/i.test(m)) return 'This image is used by a container. Remove the container first.';
  if (/volume is in use/i.test(m)) return 'This volume is used by a container. Remove the container first.';
  return m;
}
