const test = require('node:test');
const assert = require('node:assert/strict');
const { draw, distributeCards, standings } = require('../docs/js/game-engine');
const deck = require('../docs/data/cards/cards.json');
test('3 to 16 unique deals', () => {
  for (let n = 3; n <= 16; n++) {
    const { pool } = distributeCards(deck, n, n - 1, 60);
    for (const [k, hand] of Object.entries(pool)) {
      const size = k === 'a0' ? 6 : k === 'c2' ? 2 : n;
      assert.equal(new Set(hand).size, Math.min(size, n));
    }
  }
  for (const n of [2, 17]) assert.throws(() => distributeCards(deck, n, 1, 60));
  assert.throws(() => distributeCards(deck, 3, 3, 60));
});
test('small deck, duplicates and disabled cards', () => {
  const cards = ['A', 'a', 'B', 'C'].map((text) => ({ text, weight: text === 'C' ? 0 : 1 }));
  const values = draw({ cards }, 16);
  assert.equal(new Set(values).size, 2);
  assert.equal(values.filter((v) => v === 'B').length, 8);
});
test('tie, elimination and deciding vote', () => {
  const room = {
    players: { a: 'A', b: 'B', c: 'C' },
    step: 6,
    settings: { seats: 1 },
    votes: {
      r0: { a: 'b', b: 'c', c: 'a' },
      r1: { a: 'c', b: 'c', c: 'a' },
      r2: { a: 'b', b: 'a', c: 'b' },
    },
  };
  assert.deepEqual(standings(room).alive, ['a']);
});
const { scenarios, scenarioFor, assess, skills } = require('../docs/js/scenarios');
test('all disasters have lore and four distinct endings', () => {
  const disasters = deck.categories.find((c) => c.kind === 'disaster').cards;
  assert.equal(disasters.length, 10);
  for (const card of disasters) {
    const s = scenarioFor(card.text);
    assert.ok(scenarios.includes(s));
    assert.ok(s.lore.length > 90);
    assert.equal(new Set(s.endings).size, 4);
  }
});
test('goals and survival are independent; only survivors contribute', () => {
  const settings = { labels: ['Багаж'], bunkers: ['Бывший банк'] };
  const outcomes = new Set();
  for (const survived of [false, true])
    for (const goal of [false, true]) {
      const tags = [...(survived ? ['Пища'] : []), ...(goal ? ['Связь', 'Организация'] : [])];
      const result = assess(
        settings,
        [{ name: 'Ира', cards: { c0: 'Набор [' + tags.join(',') + ']' } }],
        scenarios[0],
      );
      assert.equal(result.survived, survived);
      assert.equal(result.completed, goal);
      outcomes.add(result.ending);
    }
  assert.equal(outcomes.size, 4);
  assert.deepEqual(skills('Гендер', '[Энергия]'), []);
});
test('stolen luggage stays with its new owner when the victim is eliminated', () => {
  const { tableState, makeQueue } = require('../docs/js/game-engine');
  const room = {
    players: { a: 'A', b: 'B', c: 'C' },
    host: 'a',
    settings: { labels: ['Багаж'], seats: 2 },
    step: 2,
    queues: { r0: makeQueue(['a', 'b', 'c']) },
    shown: { a: { c0: 'Лампа' }, b: { c0: 'Вода' } },
    moves: { r0: { t0: { key: 'a0', text: 'steal|Кража', target: 'b' } } },
    votes: { r0: { a: 'b', b: 'a', c: 'b' } },
  };
  const state = tableState(room);
  assert.deepEqual(state.rows.a.c0, ['Лампа', 'Вода']);
  assert.deepEqual(state.rows.b.c0, []);
  assert.deepEqual(standings(room).alive, ['a', 'c']);
});
test('facilities and threats change survival and mission resources', () => {
  const crew = [{ name: 'А', cards: { c0: 'Набор [Пища, Связь, Организация]' } }];
  const settings = { labels: ['Багаж'], bunkers: ['Бывший банк'], threats: ['Сбой [Энергия]'] };
  assert.equal(assess(settings, crew, scenarios[0]).survived, false);
  settings.facilities = ['Батарея [Энергия]'];
  assert.equal(assess(settings, crew, scenarios[0]).survived, true);
  settings.threats = ['Сбой [Связь]'];
  assert.equal(assess(settings, crew, scenarios[0]).completed, false);
});
const { scheduleFor, dayQueue } = require('../docs/js/game-engine');
test('round schedule and capacities cover every room size', () => {
  for (let n = 3; n <= 16; n++) {
    const seats = n === 3 ? 2 : Math.floor(n / 2);
    assert.equal(
      scheduleFor(n, seats).join(''),
      [
        '00001',
        '00011',
        '00111',
        '00111',
        '01111',
        '01111',
        '01112',
        '01112',
        '01122',
        '01122',
        '01222',
        '01222',
        '02222',
        '02222',
      ][n - 3],
    );
    for (let s = 1; s < n; s++) {
      const plan = scheduleFor(n, s);
      assert.equal(plan[0], 0);
      assert.equal(
        plan.reduce((a, b) => a + b),
        n === 3 ? 1 : n - s,
      );
      assert.ok(plan.every((x) => x <= 2));
    }
  }
});
test('sector door contents are separate from the public board; only profession is mandatory', () => {
  const { vault, settings } = distributeCards(require('../docs/data/cards/sector-13.json'), 3, 1);
  assert.equal(settings.seats, 2);
  assert.equal(settings.threats, undefined);
  assert.equal(JSON.parse(vault.outside).threats.length, 2);
  for (const key of settings.schedule.keys()) {
    const door = JSON.parse(vault['d' + key]);
    assert.equal(door.facilities.length + door.threats.length, 1);
  }
  assert.deepEqual(settings.required, ['c0']);
  const ids = ['a', 'b', 'c'];
  assert.equal(dayQueue(ids, settings, 0).last, 't2');
  assert.equal(dayQueue(ids, settings, 1).last, 't2');
  assert.equal(dayQueue(ids, settings, 1).t0.must, 'free');
  assert.equal(dayQueue(ids, settings, 2).t0.must, 'free');
});
test('runoff restricts targets, resolves repeated ties and separates camps', () => {
  const room = {
    players: { a: 'A', b: 'B', c: 'C', d: 'D' },
    host: 'a',
    step: 8,
    settings: { schedule: scheduleFor(4, 2), seats: 2, mode: 'camps' },
    draws: { r3: 101 },
    votes: { r3: { a: 'b', b: 'a', c: 'a', d: 'b' } },
  };
  assert.deepEqual(standings(room).candidates, ['a', 'b']);
  room.votes.r4 = { ...room.votes.r3 };
  room.step = 10;
  assert.deepEqual(standings(room).alive, ['a', 'c', 'd']);
  assert.equal(standings(room).day, 4);
  assert.equal(standings(room).eligible.length, 4);
  room.settings.mode = 'classic';
  assert.equal(standings(room).eligible.length, 3);
});

test('archive starts with profession even when age comes first, single and paired exploration', () => {
  const deck = require('../docs/data/cards/archive.json');
  const { settings } = distributeCards(deck, 4, 2);
  assert.deepEqual(settings.required, ['c2']);
  for (const exploration of ['bunker', 'pair']) {
    const { vault } = distributeCards(
      require('../docs/data/cards/cards.json'),
      4,
      2,
      'camps',
      exploration,
    );
    for (const key of Object.keys(vault).filter((k) => k !== 'outside')) {
      const door = JSON.parse(vault[key]);
      assert.equal(door.facilities.length, 1);
      assert.equal(door.threats.length, exploration === 'pair' ? 1 : 0);
    }
  }
});
