const test = require('node:test');
const assert = require('node:assert/strict');
const { draw, distributeCards, standings } = require('../docs/js/game-engine');
const deck = require('../docs/data/cards/cards.json');
test('3 to 16 unique deals', () => {
  for (let n = 3; n <= 16; n++) {
    const { pool } = distributeCards(deck, n, n - 1, 60);
    for (const hand of Object.values(pool)) assert.equal(new Set(hand).size, n);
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
