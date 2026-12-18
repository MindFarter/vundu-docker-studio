// Minimal tar (ustar) helpers, shared by the browser (packs the folder) and the server (reads it, adds a Dockerfile).
// Pure JavaScript, no dependencies, so Docker can take the result as a build context directly.
const enc = new TextEncoder();
const dec = new TextDecoder();
const oct = (n, len) => enc.encode(n.toString(8).padStart(len - 1, '0') + '\0');

function splitName(path) {
  if (enc.encode(path).length <= 100) return ['', path];
  for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) {
    const prefix = path.slice(0, i), name = path.slice(i + 1);
    if (enc.encode(prefix).length <= 155 && enc.encode(name).length <= 100) return [prefix, name];
  }
  return null;
}

export function header(path, size) {
  const parts = splitName(path);
  if (!parts) throw new Error(`This file path is too long: ${path}`);
  const h = new Uint8Array(512);
  h.set(enc.encode(parts[1]), 0);
  h.set(oct(0o644, 8), 100); h.set(oct(0, 8), 108); h.set(oct(0, 8), 116);
  h.set(oct(size, 12), 124); h.set(oct(Math.floor(Date.now() / 1000), 12), 136);
  h.fill(32, 148, 156);                       // checksum field counts as spaces while summing
  h[156] = 48;                                // regular file
  h.set(enc.encode('ustar\0'), 257); h.set(enc.encode('00'), 263);
  h.set(enc.encode(parts[0]), 345);
  h.set(enc.encode(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 '), 148);
  return h;
}
export const pad = (size) => new Uint8Array((512 - (size % 512)) % 512);
export const END = new Uint8Array(1024);

// Reads a tar: returns Map(path -> {offset,size}) of regular files, and `end`, where the entries stop.
export function parse(buf) {
  const files = new Map();
  let o = 0;
  while (o + 512 <= buf.length) {
    const h = buf.subarray(o, o + 512);
    if (h.every((b) => b === 0)) break;
    const cut = (a, b) => dec.decode(h.subarray(a, b)).replace(/\0.*$/s, '');
    const size = parseInt(cut(124, 136).trim() || '0', 8);
    if (Number.isNaN(size)) throw new Error('This is not a valid project upload.');
    const prefix = cut(345, 500);
    const name = ((prefix ? prefix + '/' : '') + cut(0, 100)).replace(/^\.\//, '');
    if (h[156] === 48 || h[156] === 0) files.set(name, { offset: o + 512, size });
    o += 512 + Math.ceil(size / 512) * 512;
  }
  return { files, end: o };
}
