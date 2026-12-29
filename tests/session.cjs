const { chromium } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const server = http.createServer((req, res) => {
  const file = path.resolve('docs', '.' + req.url);
  if (
    !file.startsWith(path.resolve('docs') + path.sep) ||
    !fs.statSync(file, { throwIfNoEntry: false })?.isFile()
  ) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader(
    'Content-Type',
    path.extname(file) === '.css'
      ? 'text/css'
      : file.endsWith('.js')
        ? 'application/javascript'
        : file.endsWith('.json')
          ? 'application/json'
          : 'text/html',
  );
  fs.createReadStream(file).pipe(res);
});
async function main() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' });
  try {
    const names = ['Аня', 'Борис', 'Вера'];
    if (process.env.FULL_ROOM) for (let i = 4; i <= 17; i++) names.push('Игрок ' + i);
    const pages = await Promise.all(
      names.map(async (name, i) => {
        const p = await browser.newPage({ viewport: { width: i ? 375 : 1100, height: 850 } });
        p.setDefaultTimeout(20000);
        p.on('pageerror', console.error);
        p.on('console', (m) => {
          if (m.type() === 'error') console.log(name, m.text().slice(0, 250));
        });
        if (!process.env.GAME_URL) {
          await p.route('https://fonts.googleapis.com/**', (r) =>
            r.fulfill({ body: '', contentType: 'text/css' }),
          );
          await p.route('https://www.gstatic.com/**', (r) =>
            r.fulfill({
              path: path.join(
                path.dirname(require.resolve('firebase/package.json')),
                path.basename(r.request().url()),
              ),
            }),
          );
        }
        await p.goto(
          process.env.GAME_URL || 'http://127.0.0.1:' + server.address().port + '/index.html',
        );
        await p.getByText('Связь установлена').waitFor();
        return p;
      }),
    );
    const [a, b, c] = pages;
    const all = (fn) => Promise.all(pages.map(fn));
    await a.getByText('Редактор колод', { exact: true }).first().click();
    await a.click('#copy');
    await a.fill('#deck-name', 'Тест');
    await a.click('#add-category');
    await a.fill('#cat-name', 'Питомец');
    await a.click('#add-card');
    await a.fill('[aria-label="Текст карты"]', 'Ручная сова');
    await a.fill('[aria-label="Вес"]', '3');
    await a.click('#add-card');
    await a.locator('[aria-label="Удалить карту"]').last().click();
    await a.uncheck('#enabled');
    const download = a.waitForEvent('download');
    await a.click('#export');
    const jsonFile = await (await download).path();
    const exported = JSON.parse(fs.readFileSync(jsonFile));
    assert.deepEqual(exported.categories.at(-1), {
      name: 'Питомец',
      enabled: false,
      kind: 'trait',
      cards: [{ text: 'Ручная сова', weight: 3 }],
    });
    await a.click('#save');
    await a.reload();
    await a.getByText('Связь установлена').waitFor();
    await a.getByText('Редактор колод', { exact: true }).first().click();
    await a.selectOption('#library', { label: 'Тест' });
    await a.selectOption('#categories', { label: 'Питомец' });
    assert.equal(await a.inputValue('[aria-label="Вес"]'), '3');
    a.on('dialog', (dialog) => dialog.accept());
    await a.click('#delete');
    await a.setInputFiles('#import', {
      name: 'deck.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(exported)),
    });
    await a.waitForFunction(() => draft.name === 'Тест');
    console.log('Deck creation, persistence, deletion, export and import OK');
    await a.click('#save');
    await a.click('#back');
    await a.fill('#host-name', 'Аня');
    await a.click('[onclick="createRoom()"]');
    await a.waitForSelector('#lobby-code');
    assert.equal(await a.locator('#deck option:checked').innerText(), 'Тест');
    const code = await a.innerText('#lobby-code');
    assert.match(code, /^[A-HJ-NP-Z2-9]{4}$/);
    const { size, pixels } = await a.evaluate(() => {
      const canvas = document.querySelector('#qr');
      return {
        size: canvas.width,
        pixels: [...canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data],
      };
    });
    const invite = require('jsqr')(Uint8ClampedArray.from(pixels), size, size).data;
    assert.equal(invite, a.url() + '#' + code);
    await b.goto(invite);
    assert.equal(await b.inputValue('#join-code'), code);
    console.log('Four character code and decoded QR invitation OK');
    await Promise.all(
      [b, c].map(async (p, i) => {
        await p.fill('#join-name', i ? 'Вера' : 'Борис');
        if (i) await p.fill('#join-code', code);
        await p.click('[onclick="joinRoom()"]');
      }),
    );
    await a.getByText('3 / 16').waitFor();
    if (process.env.FULL_ROOM) {
      await Promise.all(
        pages.slice(3, 16).map(async (p, i) => {
          await p.fill('#join-name', names[i + 3]);
          await p.fill('#join-code', code);
          await p.click('[onclick="joinRoom()"]');
        }),
      );
      await a.getByText('16 / 16').waitFor();
      const last = pages.pop();
      await last.fill('#join-name', names[16]);
      await last.fill('#join-code', code);
      await last.click('[onclick="joinRoom()"]');
      await last.waitForSelector('#toast.error');
      assert.equal(await last.evaluate(() => !!room), false);
      await a.fill('#seats', '15');
      await a.click('#btn-start-game');
      await all((p) => p.waitForSelector('#reveal'));
      const cards = await all((p) => p.evaluate(() => hand));
      for (let i = 0; i < cards[0].length; i++) assert.equal(new Set(cards.map((h) => h[i])).size, 16);
      await all((p) => p.click('#reveal'));
      await a.waitForFunction(() => Object.keys(room.open.r0).length === 16);
      await a.click('#advance');
      const ids = await all((p) => p.evaluate(() => fm.uid));
      await all((p, i) => p.click('[data-vote="' + ids[i === 0 ? 1 : 0] + '"]'));
      await a.click('#advance');
      await all((p) => p.waitForSelector('#outcome article'));
      const endings = await all((p) => p.textContent('#outcome'));
      assert.equal(new Set(endings).size, 1);
      assert.equal(await a.locator('#outcome article').count(), 10);
      for (const p of pages) assert.equal(await p.locator('#final-winners b').count(), 15);
      console.log('16 clients, full room rejection, unique hands, reveal, host ejected, 15 winners OK');
      return;
    }
    await a.fill('#seats', '1');
    await a.click('#btn-start-game');
    await all((p) => p.waitForSelector('#reveal'));
    const hands = await all((p) => p.evaluate(() => hand));
    for (let i = 0; i < hands[0].length; i++) assert.equal(new Set(hands.map((h) => h[i])).size, 3);
    console.log('Three hands dealt');
    const [aid, bid, cid] = await all((p) => p.evaluate(() => fm.uid));
    const slot = await b.evaluate(async () =>
      (await fm.base.child('claims/' + fm.uid + '/c0').get()).val(),
    );
    async function denied(p, key, value) {
      // Negative tests run only against the isolated local emulator.
      if (process.env.GAME_URL) return;
      const blocked = await p.evaluate(
        async ([key, value]) => {
          try {
            const ref = fm.base.child(key);
            if (value == null) await ref.get();
            else await ref.set(value);
            return false;
          } catch (e) {
            return /permission.denied/i.test(e.message);
          }
        },
        [key, value],
      );
      assert.ok(blocked, key);
    }
    await denied(a, 'claims/' + bid + '/c0');
    await denied(a, 'pool/c0/' + slot);
    await denied(c, 'board/players/' + bid, 'Другое имя');
    await denied(a, 'pool/c0/' + slot, 'Подмена');
    await denied(c, 'board/open/r0/' + cid, 'Подмена');
    await denied(b, 'board/votes/r0/' + bid, cid);
    await denied(a, 'board/played/a0/' + aid, 'Подмена');
    await a.click('[data-action]');
    await c.waitForFunction(() => !!room.played?.a0);
    await denied(a, 'board/played/a0/' + aid, 'Повтор');
    await all((p) => p.click('#reveal'));
    await a.waitForFunction(() => Object.keys(room.open?.r0 || {}).length === 3);
    await b.reload();
    await b.click('#resume');
    await b.waitForFunction(() => !!hand);
    assert.deepEqual(await b.evaluate(() => hand), hands[1]);
    console.log('Reveals and reconnect OK');
    await a.click('#advance');
    await all((p) => p.waitForSelector('[data-vote]'));
    await denied(a, 'board/votes/r0/' + bid, cid);
    await a.click('[data-vote="' + cid + '"]');
    await a.waitForFunction(() => !!room.votes?.r0?.[fm.uid]);
    await denied(a, 'board/votes/r0/' + aid, bid);
    await b.click('[data-vote="' + cid + '"]');
    await c.click('[data-vote="' + aid + '"]');
    await a.click('#advance');
    await all((p) => p.waitForFunction(() => room.step === 2));
    await a.fill('#message', 'Воду нашли!');
    await a.press('#message', 'Enter');
    await c.getByText('Аня · Воду нашли!').waitFor();
    await all(async (p) => {
      if (p !== c) await p.click('#reveal');
    });
    await a.waitForFunction(() => Object.keys(room.open?.r1 || {}).length === 2);
    await a.click('#advance');
    await a.click('[data-vote="' + bid + '"]');
    await b.click('[data-vote="' + aid + '"]');
    await c.click('[data-vote="' + bid + '"]');
    await a.click('#advance');
    await all((p) => p.waitForSelector('#outcome article'));
    const endings = await all((p) => p.textContent('#outcome'));
    assert.equal(new Set(endings).size, 1);
    assert.equal(await a.locator('#outcome article').count(), 10);
    for (const p of pages) {
      const text = await p.innerText('#final-winners');
      assert.ok(text.includes('Аня') && !text.includes('Борис') && !text.includes('Вера'));
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    console.log('Voting and all ten outcomes identical on three clients');
    if (process.env.GAME_URL) console.log('Completed test room', code);
    else console.log('Emulator permission checks OK');
  } finally {
    await browser.close();
  }
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => server.close());
