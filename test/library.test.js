import test from 'node:test';
import assert from 'node:assert/strict';
import { header, pad, END, parse } from '../public/tar.js';
import { plan } from '../server/library.js';

const enc = new TextEncoder();
function tarOf(obj) {
  const parts = [];
  for (const [n, c] of Object.entries(obj)) { const b = enc.encode(c); parts.push(header(n, b.length), b, pad(b.length)); }
  return Buffer.concat([...parts, END]);
}
const planOf = (obj, port) => {
  const t = tarOf(obj); const { files } = parse(t);
  return plan(files, (n) => t.subarray(files.get(n).offset, files.get(n).offset + files.get(n).size).toString(), port);
};

test('tar: write then read back, including long paths and padding', () => {
  const long = 'a/'.repeat(60) + 'file.txt';
  const t = tarOf({ 'hello.txt': 'hi there', [long]: 'x'.repeat(600) });
  const { files, end } = parse(t);
  assert.equal(files.get('hello.txt').size, 8);
  assert.equal(t.subarray(files.get('hello.txt').offset, files.get('hello.txt').offset + 8).toString(), 'hi there');
  assert.equal(files.get(long).size, 600);
  assert.equal(end, t.length - 1024);
});
test('tar: real tar(1) accepts our archive', async () => {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync('tar', ['-tf', '-'], { input: tarOf({ 'a/b.txt': 'x', 'c.txt': 'y' }) });
  assert.equal(r.stdout.toString().trim().split('\n').sort().join(), 'a/b.txt,c.txt');
});
test('plan: detects project types', () => {
  assert.equal(planOf({ 'index.html': 'x' }).type, 'Static website');
  assert.equal(planOf({ 'index.php': 'x' }).port, 80);
  const node = planOf({ 'package.json': '{"scripts":{"start":"node s.js"}}', 's.js': 'app.listen(4321)' });
  assert.equal(node.type, 'Node.js'); assert.equal(node.port, 4321); assert.match(node.dockerfile, /"npm","start"/);
  assert.equal(planOf({ 'requirements.txt': 'flask', 'app.py': 'app.run(port=5000)' }).warnings.length, 1);
  assert.equal(planOf({ Dockerfile: 'FROM x\nEXPOSE 9000\n' }).port, 9000);
  assert.equal(planOf({ Dockerfile: 'FROM x\n' }, 8080).port, 8080);
});
test('plan: warns when a Node app listens on localhost only', () => {
  const p = planOf({ 'package.json': '{"scripts":{"start":"node s.js"}}', 's.js': "listen(3000,'localhost')" });
  assert.match(p.warnings[0], /localhost/);
});
test('plan: explains what is missing', () => {
  assert.throws(() => planOf({ 'notes.txt': 'x' }), /couldn't tell/);
  assert.throws(() => planOf({ 'package.json': '{' }), /not valid/);
  assert.throws(() => planOf({ 'package.json': '{}' }), /no "start" script/);
  assert.throws(() => planOf({ 'requirements.txt': 'x' }), /app\.py/);
});
