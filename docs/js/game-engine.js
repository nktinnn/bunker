function resolveVotes(votes) {
  // votes = { voterId: victimId }
  const counts = {};
  Object.values(votes).forEach((victim) => {
    counts[victim] = (counts[victim] || 0) + 1;
  });

  if (Object.keys(counts).length === 0) {
    return { ejected: null, tie: true, counts };
  }

  const maxVotes = Math.max(...Object.values(counts));
  const topPlayers = Object.keys(counts).filter((id) => counts[id] === maxVotes);

  return {
    ejected: topPlayers.length === 1 ? topPlayers[0] : null,
    tie: topPlayers.length > 1,
    counts,
  };
}

function random() {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 4 }, () => chars[Math.floor(random() * chars.length)]).join('');
}

function validateDeck(deck) {
  const valid = (value) => typeof value === 'string' && value.trim() && value.length <= 500;
  if (!valid(deck?.name) || !Array.isArray(deck.categories))
    throw Error('Проверьте название и список категорий');
  for (const cat of deck.categories) {
    if (
      !valid(cat?.name) ||
      !['trait', 'disaster', 'bunker', 'action'].includes(cat.kind) ||
      typeof cat.enabled !== 'boolean' ||
      !Array.isArray(cat.cards)
    )
      throw Error('Некорректная категория');
    for (const card of cat.cards) {
      if (!valid(card?.text) || !Number.isFinite(card.weight) || card.weight < 0 || card.weight > 1e6)
        throw Error('Проверьте текст (1–500 знаков) и вес карт (0–1000000)');
    }
  }
  return deck;
}

function uniqueCards(cat) {
  const cards = new Map();
  for (const { text, weight } of cat.cards) {
    if (!weight) continue;
    const key = text.trim().toLowerCase();
    cards.set(key, { text: text.trim(), weight: weight + (cards.get(key)?.weight || 0) });
  }
  return [...cards.values()];
}

// Weighted sampling without replacement. Shuffle again to hide draw order.
function draw(cat, count) {
  const unique = uniqueCards(cat);
  if (!unique.length) throw Error('Нет карт с положительным весом — ' + cat.name);
  const result = [];
  let pool = [];
  while (result.length < count) {
    if (!pool.length) pool = unique.slice();
    let value = random() * pool.reduce((sum, c) => sum + c.weight, 0);
    const index = pool.findIndex((c) => (value -= c.weight) < 0);
    result.push(pool.splice(index, 1)[0].text);
  }
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function distributeCards(deck, count, seats, seconds) {
  if (
    !Number.isInteger(count) ||
    count < 3 ||
    count > 16 ||
    !Number.isInteger(seats) ||
    seats < 1 ||
    seats >= count
  )
    throw Error('Нужно 3–16 игроков и хотя бы одно место за пределами убежища');
  const pool = {},
    labels = [],
    world = [],
    actions = {},
    disasters = [],
    bunkers = [];
  for (const cat of validateDeck(deck).categories.filter((c) => c.enabled)) {
    if (cat.kind === 'action') {
      const key = 'a' + Object.keys(actions).length;
      actions[key] = cat.name;
      pool[key] = draw(cat, count);
    } else if (cat.kind === 'trait') {
      pool['c' + labels.length] = draw(cat, count);
      labels.push(cat.name);
    } else {
      const chosen = draw(cat, 1)[0];
      world.push(cat.name + ' · ' + chosen);
      if (cat.kind === 'disaster') disasters.push(chosen);
      else bunkers.push(chosen);
    }
  }
  if (!labels.length) throw Error('Включите хотя бы одну характеристику');
  return {
    pool,
    settings: { labels, actions, world, disasters, bunkers, count, seats, seconds, deck: deck.name },
  };
}

// The last eliminated player breaks a two-person deadlock.
function voters(alive, history) {
  const juror = alive.length === 2 && history.findLast((r) => r.ejected)?.ejected;
  return juror ? [...alive, juror] : alive;
}

// Replay ballots so the host cannot supply arbitrary winners.
function standings(room) {
  let alive = Object.keys(room.players);
  const history = [];
  for (let i = 0; i < Math.floor(room.step / 2); i++) {
    const eligible = voters(alive, history);
    const votes = Object.entries(room.votes?.['r' + i] || {}).filter(
      ([id, target]) => eligible.includes(id) && alive.includes(target) && id !== target,
    );
    const result = resolveVotes(votes.length === eligible.length ? Object.fromEntries(votes) : {});
    history.push(result);
    alive = alive.filter((id) => id !== result.ejected);
    if (alive.length <= room.settings.seats) break;
  }
  return { alive, history };
}

if (typeof module !== 'undefined')
  module.exports = { distributeCards, standings, draw, generateRoomCode };
