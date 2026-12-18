import test from 'node:test';
import assert from 'node:assert/strict';
import { friendly, ID_RE, IMAGE_RE } from '../server/docker.js';
import { newProject, publish } from '../server/tools.js';

test('friendly turns Docker errors into plain English', () => {
  assert.match(friendly(new Error('port is already allocated')), /different port/);
  assert.match(friendly(new Error('No such container: x')), /no longer exists/);
});
test('ids and image names reject shell and path tricks', () => {
  for (const bad of ['a b', '../x', 'a;rm', '-rf', '']) assert.equal(ID_RE.test(bad), false, bad);
  for (const bad of ['a b', 'a;b', '-x', '$(x)']) assert.equal(IMAGE_RE.test(bad), false, bad);
  assert.ok(IMAGE_RE.test('ghcr.io/org/app:1.2@sha256'.slice(0, 20)));
});
test('project and publish inputs are validated before any tool runs', async () => {
  await assert.rejects(newProject('laravel', '../evil'), /Project names/);
  await assert.rejects(newProject('rm -rf', 'ok'), /Unknown template/);
  await assert.rejects(publish({ repo: 'a b', folder: 'x' }), /Repository/);
});
