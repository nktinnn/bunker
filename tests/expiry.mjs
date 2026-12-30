import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const db = 'http://127.0.0.1:9000/';
const url = (path) => db + path + '.json?ns=demo-bunker-default-rtdb';
async function admin(path, update) {
  const res = await fetch(url(path), {
    headers: { authorization: 'Bearer owner' },
    ...(update ? { method: 'PATCH', body: JSON.stringify(update) } : {}),
  });
  assert.ok(res.ok);
  return res.json();
}
const now = Date.now();
const fixture = {};
const tests = [
  ['Z2AA', now - 86500000],
  ['Z2AB', now - 86300000],
];
for (const [key, ended] of tests) {
  const id = 'test-expiry-' + key;
  assert.equal(await admin('rooms/' + key), null);
  fixture['rooms/' + key] = { board: { ended, endId: id } };
  fixture['expiry/' + id] = { at: ended };
  fixture['purge/' + id] = key;
}
await admin('', fixture);
try {
  assert.equal((await fetch(url('purge/test-expiry-Z2AB'))).status, 401);
  execFileSync(process.execPath, ['scripts/cleanup.mjs', '--emulator'], { stdio: 'inherit' });
  assert.equal(await admin('rooms/Z2AA'), null);
  assert.equal(await admin('purge/test-expiry-Z2AA'), null);
  assert.equal(await admin('expiry/test-expiry-Z2AA'), null);
  assert.ok(await admin('rooms/Z2AB'));
} finally {
  await admin('', Object.fromEntries(Object.keys(fixture).map((path) => [path, null])));
}
