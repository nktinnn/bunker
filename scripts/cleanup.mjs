import { readFile } from 'node:fs/promises';

const config = JSON.parse(await readFile(new URL('../docs/config.json', import.meta.url)));
const local = process.argv.includes('--emulator');
const db = local ? 'http://127.0.0.1:9000' : config.databaseURL.replace(/\/$/, '');
const auth =
  (local ? 'http://127.0.0.1:9099/' : 'https://') + 'identitytoolkit.googleapis.com/v1/accounts:';
const ns = local ? 'ns=demo-bunker-default-rtdb&' : '';
async function account(action, payload) {
  const response = await fetch(auth + action + '?key=' + (local ? 'demo' : config.apiKey), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw Error(action + ' failed ' + response.status);
  return response.json();
}
// The only readable index contains expired codes. Never list rooms or use admin credentials.
const expired = await fetch(
  db + '/expiry.json?' + ns + 'orderBy=%22at%22&endAt=' + (Date.now() - 86460000) + '&limitToFirst=100',
);
if (!expired.ok) throw Error('Expiry query failed ' + expired.status);
const keys = Object.keys((await expired.json()) || {});
let deleted = 0;
if (keys.length) {
  const { idToken } = await account('signUp', { returnSecureToken: true });
  try {
    for (const id of keys) {
      const ref = await fetch(db + '/purge/' + id + '.json?' + ns);
      if (!ref.ok) throw Error('Expired code lookup failed ' + ref.status);
      const key = await ref.json();
      if (!/^[A-HJ-NP-Z2-9]{4}$/.test(key)) continue;
      const response = await fetch(db + '/.json?' + ns + 'auth=' + encodeURIComponent(idToken), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ['rooms/' + key]: null, ['expiry/' + id]: null, ['purge/' + id]: null }),
      });
      if (!response.ok) throw Error('Expired room cleanup failed ' + response.status);
      deleted++;
    }
  } finally {
    await account('delete', { idToken });
  }
}
console.log('Deleted expired rooms:', deleted);
