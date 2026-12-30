const { chromium } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const server = http.createServer((req, res) => {
  const file = path.resolve('docs', '.' + req.url.split('?')[0]);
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
  const errors = [];
  try {
    const names = ['Аня', 'Борис', 'Вера'];
    if (process.env.FULL_ROOM) for (let i = 4; i <= 17; i++) names.push('Игрок ' + i);
    const pages = await Promise.all(
      names.map(async (name, i) => {
        const context = await browser.newContext({ viewport: { width: i ? 375 : 1100, height: 850 } });
        const p = await context.newPage();
        p.setDefaultTimeout(10000);
        p.on('pageerror', (err) => errors.push(err.message));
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
    if (!process.env.GAME_URL) {
      const dburl = 'http://127.0.0.1:9000/rooms/';
      async function empty(code) {
        for (let i = 0; i < 60; i++) {
          const r = await fetch(dburl + code + '.json?ns=demo-bunker-default-rtdb', {
            headers: { Authorization: 'Bearer owner' },
          });
          assert.ok(r.ok);
          if ((await r.json()) === null) return;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw Error('Empty room remained in database');
      }
      async function lobbyCode() {
        await a.getByText('Связь установлена').waitFor();
        await a.fill('#host-name', 'Тест');
        await a.click('[onclick="createRoom()"]');
        await a.waitForSelector('#lobby-code');
        return a.innerText('#lobby-code');
      }
      const closing = await lobbyCode();
      await a.click('#exit-lobby');
      await a.waitForSelector('#host-name');
      await empty(closing);
      const lost = await lobbyCode();
      await a.reload();
      await empty(lost);
      const race = await lobbyCode();
      await Promise.all(
        [b, c].map(async (p, i) => {
          await p.fill('#join-name', i ? ' Максим  К ' : 'максим к');
          await p.fill('#join-code', race);
          await p.click('[onclick="joinRoom()"]');
        }),
      );
      await a.getByText('2 / 16').waitFor();
      await Promise.all(
        [b, c].map((p) => p.waitForSelector('#screen-lobby.active,#join-message:visible')),
      );
      const players = await Promise.all([b, c].map((p) => p.evaluate(() => !!room)));
      assert.equal(players.filter(Boolean).length, 1);
      const guest = players[0] ? b : c;
      await guest.click('#exit-lobby');
      await a.getByText('1 / 16').waitFor();
      await a.click('#exit-lobby');
      await a.waitForSelector('#host-name');
      await empty(race);
      await Promise.all(
        [b, c].map(async (p) => {
          await p.reload();
          await p.getByText('Связь установлена').waitFor();
        }),
      );
      await a.getByText('Связь установлена').waitFor();
      console.log('Lobby leave, server disconnect cleanup and concurrent name reservation OK');
    }
    const all = (fn) => Promise.all(pages.map(fn));
    await a.getByText('Редактор колод', { exact: true }).first().click();
    await a.click('#copy');
    await a.fill('#deck-name', 'Тест');
    await a.selectOption('#categories', { label: 'Спецдействие' });
    for (let i = 3; i < 6; i++) await a.locator('[aria-label="Вес"]').nth(i).fill('0');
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
    await b.fill('#join-name', '  аНя ');
    await b.click('[onclick="joinRoom()"]');
    await b.waitForSelector('#join-message:visible');
    assert.equal(await b.evaluate(() => !!room), false);
    assert.match(await b.innerText('#join-message'), /имя уже занято/);
    assert.equal(await a.evaluate(() => room.players[room.host]), 'Аня');
    assert.equal(await a.evaluate(() => room.count), 1);
    if (!process.env.GAME_URL) {
      const tab = await a.context().newPage();
      await tab.goto(invite);
      await tab.getByText('Связь установлена').waitFor();
      await tab.fill('#join-name', 'Аня');
      await tab.click('[onclick="joinRoom()"]');
      await tab.getByText(/Этот браузер уже участвует/).waitFor();
      await tab.close();
      await b.fill('#join-code', 'AAAA' === code ? 'BBBB' : 'AAAA');
      await b.click('[onclick="joinRoom()"]');
      await b.getByText(/Комната не найдена/).waitFor();
      await b.fill('#join-code', code);
    }
    console.log('Duplicate name denied, host name and count intact');
    await Promise.all(
      [b, c].map(async (p, i) => {
        await p.fill('#join-name', i ? 'Вера' : 'Борис');
        if (i) await p.fill('#join-code', code);
        await p.click('[onclick="joinRoom()"]');
      }),
    );
    await a.getByText('3 / 16').waitFor();
    await all((p) => p.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth));
    await a.evaluate(() => fm.cleanup());
    const playQueue = async (round, useActions) => {
      const ids = await all((p) => p.evaluate(() => fm.uid));
      await a.waitForFunction((r) => room.step === r * 2, round);
      const queue = await a.evaluate((r) => room.queues['r' + r], round);
      const leader = pages[ids.indexOf(queue.t0.uid)];
      await leader.locator('[data-door]').first().click();
      await a.waitForFunction((r) => !!room.picks?.['r' + r], round);
      const n = Object.keys(queue).length - 1;
      for (let i = 0; i < n; i++) {
        const entry = queue['t' + i],
          p = pages[ids.indexOf(entry.uid)];
        await p.waitForFunction(
          ([r, i]) =>
            room.step === r * 2 && currentTurn(room)?.index === i && !tableState(room).pending.length,
          [round, i],
        );
        assert.equal(await p.locator('#pass').count(), 0);
        if (round === 1 && i === 0 && !process.env.FULL_ROOM) {
          await denied(p, 'board/moves/r1/t0', { key: 'pass' });
          await denied(p, 'board/moves/r1/t0', { key: 'c0', text: await p.evaluate(() => hand[0]) });
        }
        if (round === 1 && !process.env.FULL_ROOM) await p.selectOption('#choice', 'c2');
        await p.click('#reveal');
      }
      await all((q) => q.waitForFunction(() => !currentTurn(room)));
      if (useActions)
        for (const p of pages) {
          const type = await p.evaluate(() => actionInfo(specials.a0).type);
          if (type !== 'steal') await p.selectOption('.power select', type === 'shuffle' ? 'c0' : 'c5');
          await p.click('[data-action]');
          const title = await p.evaluate(() => actionInfo(specials.a0).title);
          await all((q) =>
            q.waitForFunction(
              (t) => document.getElementById('action-alerts').textContent.includes(t),
              title,
            ),
          );

          await all((q) =>
            q.waitForFunction(
              (id) => !!room.events?.[id] && !tableState(room).pending.length,
              ids[pages.indexOf(p)],
            ),
          );
        }
      await a.waitForSelector('#advance');
    };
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
      await last.waitForSelector('#join-message:visible');
      assert.match(await last.innerText('#join-message'), /16 мест заняты/);
      assert.equal(await last.evaluate(() => !!room), false);
      assert.equal(await a.inputValue('#seats'), '8');
      await a.click('#btn-start-game');
      await all((p) => p.waitForSelector('.avatar'));
      const cards = await all((p) => p.evaluate(() => hand));
      for (let i = 0; i < cards[0].length; i++)
        assert.equal(new Set(cards.map((h) => h[i])).size, i === 2 ? 2 : 16);
      const ids = await all((p) => p.evaluate(() => fm.uid));
      await playQueue(0, false);
      await a.click('#advance');
      for (let day = 1; day <= 4; day++) {
        await playQueue(day * 2 - 1, false);
        await a.click('#advance');
        for (let k = 0; k < 2; k++) {
          const out = (day - 1) * 2 + k;
          await all((p) => p.waitForFunction((step) => room.step === step, 3 + out * 2));
          if (out === 1) {
            await a.click('[data-action]');
            await all((p) =>
              p.waitForFunction(() => !!room.events?.[room.host] && !tableState(room).pending.length),
            );
          }
          await all((p, i) => p.click('[data-vote="' + ids[i === out ? out + 1 : out] + '"]'));
          await a.click('#advance');
        }
        console.log('Double vote OK', day + 1);
      }
      await all((p) => p.waitForSelector('#outcome article'));
      const endings = await all((p) => p.textContent('#outcome'));
      assert.equal(new Set(endings).size, 1);
      assert.equal(await a.locator('#outcome article').count(), 10);
      for (const p of pages) assert.equal(await p.locator('#final-winners b').count(), 8);
      console.log(
        '16 clients, full room rejection, unique hands, reveal, host ejected, exiled action and vote, 8 winners OK',
      );
      return;
    }
    assert.ok(await a.isDisabled('#seats'));
    await a.click('#btn-start-game');
    await all((p) => p.waitForSelector('.avatar'));
    const hands = await all((p) => p.evaluate(() => hand));
    for (let i = 0; i < hands[0].length; i++)
      assert.equal(new Set(hands.map((h) => h[i])).size, i === 2 ? 2 : 3);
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
    await denied(b, 'board/moves/r0/t0', { key: 'c0', text: hands[1][0] });
    await denied(a, 'board/moves/r0/t0', { key: 'pass' });
    await denied(a, 'board/step', 1);
    assert.equal(await b.locator('#reveal').count(), 0);
    const hidden = await a.locator('.avatar').first().innerHTML();
    await denied(b, 'vault/d0');
    await denied(b, 'vault/outside');
    await denied(b, 'board/events/' + bid + '/a0', { text: 'Подмена', step: 0, target: 'c1', at: 1 });
    if (process.env.SHOT) await a.screenshot({ path: '/private/tmp/table-v7.png', fullPage: true });
    await playQueue(0, true);
    await all((p) => p.waitForFunction(() => document.querySelectorAll('.discovery span').length === 1));
    await denied(b, 'vault/d1');
    await all((p) =>
      p.waitForFunction(
        () =>
          document.querySelectorAll('.effects p').length === 3 &&
          !document.querySelector('#action-alerts').textContent.includes('Подмена'),
      ),
    );
    await a.click('#advance');
    await playQueue(1, false);
    if (process.env.SHOT) await b.screenshot({ path: '/private/tmp/mobile-v7.png', fullPage: true });
    const ids = [aid, bid, cid];
    const rows = await a.evaluate(() => tableState(room).rows);
    assert.equal(Object.values(rows).flatMap((r) => r.c4 || []).length, 3 - 1);
    for (const [i, id] of ids.entries()) {
      assert.notEqual(rows[id].c0[0], hands[i][0]);
      assert.equal(rows[id].c5[0], hands[i][5]);
    }
    assert.notEqual(await a.locator('.avatar').first().innerHTML(), hidden);
    assert.equal(await b.locator('#chat,#clock').count(), 0);
    if (process.env.SHOT)
      await b.locator('.dossier').first().screenshot({ path: '/private/tmp/bunker-card.png' });
    await b.reload();
    await b.click('#resume');
    await b.waitForFunction(() => !!hand);
    assert.deepEqual(await b.evaluate(() => hand), hands[1]);
    console.log('Reveals and reconnect OK');
    for (let i = 2; i <= 4; i++) {
      await a.click('#advance');
      await playQueue(i, false);
    }
    await a.click('#advance');
    await all((p) => p.waitForSelector('[data-vote]'));
    await denied(a, 'board/votes/r4/' + bid, cid);
    await a.click('[data-vote="' + bid + '"]');
    await a.waitForFunction(() => !!room.votes?.r4?.[fm.uid]);
    await denied(a, 'board/votes/r4/' + aid, cid);
    await b.click('[data-vote="' + aid + '"]');
    await c.click('[data-vote="' + aid + '"]');
    await a.waitForSelector('#advance:enabled');
    if (!process.env.GAME_URL) {
      await a.evaluate(() => {
        window.previousBallot = room;
      });
      const blocked = await a.evaluate(async (uid) => {
        try {
          await fm.board.update({ ['votes/r4/' + uid]: null, 'revisions/r4': 1 });
          return false;
        } catch (e) {
          return e.code === 'PERMISSION_DENIED';
        }
      }, bid);
      assert.ok(blocked, 'Cannot withdraw another player’s vote');
    }
    await b.click('#withdraw-vote');
    await all((p) => p.getByText('Голосов 2 / 3').waitFor());
    assert.ok(await a.isDisabled('#advance'));
    await b.reload();
    await b.click('#resume');
    await b.waitForSelector('[data-vote]');
    await b.click('[data-vote="' + cid + '"]');
    await a.waitForSelector('#advance:enabled');
    if (!process.env.GAME_URL) {
      const stale = await a.evaluate(async () => {
        try {
          await fm.advance(window.previousBallot);
          return false;
        } catch (e) {
          return e.message.includes('Голосование изменилось');
        }
      });
      assert.ok(stale, 'Cannot finalize a stale ballot');
      await a.waitForFunction(() => room.step === 9);
    }
    await a.click('#advance');
    await all((p) => p.waitForFunction(() => room.step === 11 && standings(room).runoff.length === 3));
    await all((p, i) => p.click('[data-vote="' + ids[(i + 1) % 3] + '"]'));
    await a.click('#advance');
    await all((p) => p.waitForSelector('#outcome article'));
    const endings = await all((p) => p.textContent('#outcome'));
    assert.equal(new Set(endings).size, 1);
    assert.equal(await a.locator('#outcome article').count(), 10);
    for (const p of pages) {
      const text = await p.innerText('#final-winners');
      assert.equal(await p.locator('#final-winners b').count(), 2);
      assert.ok(await p.evaluate(() => standings(room).history.at(-1).lot));
      assert.ok(endings[0].includes('Снаружи'));
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    console.log('Voting and all ten outcomes identical on three clients');
    await all((p) => p.waitForFunction(() => loadJournal().length === 1));
    if (process.env.GAME_URL) console.log('Completed test room', code);
    else {
      await denied(b, 'board/host', bid);
      await denied(b, 'board/match', 1);
      await a.click('#rematch');
      await all((p) =>
        p.waitForFunction(
          () => room.match === 1 && room.step == null && !hand && !room.votes && !room.ended,
        ),
      );
      assert.equal(await a.innerText('#lobby-code'), code);
      await a.click('#btn-start-game');
      await all((p) => p.waitForFunction(() => hand && room.step === 0));
      const second = await a.evaluate(() => hand);
      await a.evaluate(() => fm.db.goOffline());
      await b.waitForFunction(() => !!room.gone?.[room.host] && !!fm.succession);
      await denied(b, 'board/host', bid);
      await denied(b, 'board/gone/' + aid, Date.now() - 180000);
      await a.evaluate(() => fm.db.goOnline());
      await b.waitForFunction(
        () => room.online?.[room.host] && !room.gone?.[room.host] && !fm.succession,
      );
      assert.equal(await b.evaluate(() => room.host), aid);
      await a.evaluate(() => fm.db.goOffline());
      await b.waitForFunction(() => !!room.gone?.[room.host] && !!fm.succession);
      // Advance the emulator's saved disconnect time without changing the browser clock.
      const url =
        'http://127.0.0.1:9000/rooms/' +
        code +
        '/board/gone/' +
        aid +
        '.json?ns=demo-bunker-default-rtdb';
      const age = (ms) =>
        fetch(url, {
          method: 'PUT',
          headers: { authorization: 'Bearer owner' },
          body: JSON.stringify(Date.now() - ms),
        });
      assert.ok((await age(175000)).ok);
      await b.waitForFunction(() => Date.now() - room.gone[room.host] > 170000);
      await denied(b, 'board/host', bid);
      assert.ok((await age(180001)).ok);
      await b.waitForFunction(() => room.host !== room.settings.firstHost);
      console.log('Host reconnect, three-minute server guard and takeover OK');
      const owner = (await b.evaluate(() => host())) ? b : c;
      const guest = owner === b ? c : b;
      owner.on('dialog', (d) => d.accept());
      await owner.locator('[data-door]').first().click();
      await denied(owner, 'claims/' + aid + '/c0');
      await owner.click('#skip-turn');
      await guest.waitForFunction((id) => !!room.shown?.[id]?.c0, aid);
      assert.equal(await guest.evaluate((id) => room.shown[id].c0, aid), second[0]);
      await denied(owner, 'claims/' + aid + '/c1');
      console.log('Rematch, automatic succession, offline mandatory reveal and privacy OK');
      for (let i = 0; i <= 4; i++) {
        await owner.waitForFunction((step) => room.step === step, i * 2);
        if (i === 2) {
          await owner.locator('[data-door]').first().click();
          await owner.selectOption('#skip-category', 'c4');
          await owner.click('#skip-turn');
          await owner.waitForFunction(
            () => !tableState(room).pending.length && currentTurn(room)?.index === 1,
          );
        }
        await owner.click('#cut');
      }
      await owner.click('[data-vote="' + aid + '"]');
      await guest.click('[data-vote="' + aid + '"]');
      await owner.getByText('Голосов 2 / 3').waitFor();
      await owner.click('#partial');
      await guest.waitForFunction(() => !!room.ended && loadJournal().length === 2);
      await a.evaluate(() => fm.db.goOnline());
      await a.waitForFunction(() => loadJournal().length === 2);
      await owner.click('#rematch');
      await guest.waitForFunction(() => room.match === 2);
      await owner.locator('#lobby-transfer summary').click();
      await owner.selectOption('#lobby-transfer #successor', aid);
      await owner.click('#lobby-transfer #transfer');
      await a.waitForFunction(() => host());
      console.log(
        'Free reveal, early vote, partial tally, offline finale, history and manual transfer OK',
      );
    }
  } finally {
    await browser.close();
    assert.deepEqual(errors, [], 'Browser errors');
  }
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => server.close());
