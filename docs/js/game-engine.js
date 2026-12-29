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
      !['trait', 'disaster', 'bunker', 'action', 'threat', 'facility'].includes(cat.kind) ||
      typeof cat.enabled !== 'boolean' ||
      !Array.isArray(cat.cards)
    )
      throw Error('Некорректная категория');
    if (cat.required !== undefined && typeof cat.required !== 'boolean')
      throw Error('Проверьте обязательные категории');
    for (const card of cat.cards) {
      if (card?.effect !== undefined && !['reveal', 'shuffle', 'steal'].includes(card.effect))
        throw Error('Некорректный эффект карты');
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

function distributeCards(deck, count, seats) {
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
    required = [],
    facilities = [],
    threats = [],
    actions = {},
    disasters = [],
    bunkers = [];
  for (const cat of validateDeck(deck).categories.filter((c) => c.enabled)) {
    if (cat.kind === 'action') {
      const key = 'a' + Object.keys(actions).length;
      actions[key] = cat.name;
      const usable = cat.cards.filter(
        (card) =>
          card.effect !== 'steal' ||
          deck.categories.some((c) => c.enabled && c.kind === 'trait' && c.name === 'Багаж'),
      );
      const cards = usable.map((card) => ({
        ...card,
        text:
          (['shuffle', 'reveal', 'steal'].includes(card.effect) ? card.effect : 'reveal') +
          '|' +
          card.text,
      }));
      if (!cards.some((c) => c.weight > 0)) {
        delete actions[key];
        continue;
      }
      pool[key] = draw({ ...cat, cards }, count);
    } else if (cat.kind === 'trait') {
      if (cat.required ?? ['Профессия', 'Пол', 'Гендер', 'Возраст'].includes(cat.name))
        required.push('c' + labels.length);
      pool['c' + labels.length] = draw(cat, count);
      labels.push(cat.name);
    } else if (['threat', 'facility'].includes(cat.kind)) {
      const cards = draw(cat, Math.min(cat.kind === 'threat' ? 1 : 2, uniqueCards(cat).length || 1));
      (cat.kind === 'threat' ? threats : facilities).push(...cards);
    } else {
      const chosen = draw(cat, 1)[0];

      if (cat.kind === 'disaster') disasters.push(chosen);
      else bunkers.push(chosen);
    }
  }
  if (!labels.length) throw Error('Включите хотя бы одну характеристику');
  return {
    pool,
    settings: {
      labels,
      actions,
      required,
      facilities,
      threats,
      disasters,
      bunkers,
      count,
      seats,
      deck: deck.name,
    },
  };
}

// The last eliminated player breaks a two-person deadlock.
function voters(alive, history) {
  const juror = alive.length === 2 && history.findLast((r) => r.ejected)?.ejected;
  return juror ? [...alive, juror] : alive;
}

// Replay ballots so the host cannot supply arbitrary winners.
function standings(room) {
  let alive = playerOrder(room);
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

function playerOrder(room) {
  return [
    room.host,
    ...Object.keys(room.players)
      .sort()
      .filter((id) => id !== room.host),
  ].filter((id) => room.players[id]);
}

// Each entry depends on the previous immutable move. The first round has mandatory laps.
function makeQueue(alive, required = [], round = 0) {
  const offset = round % alive.length;
  const ids = alive.slice(offset).concat(alive.slice(0, offset));
  const queue = { last: 'start' };
  let i = 0;
  for (const must of [...required, 'free'])
    for (const uid of ids) {
      const id = 't' + i++;
      queue[id] = { uid, must, prev: queue.last };
      queue.last = id;
    }
  return queue;
}
function currentTurn(room) {
  const round = 'r' + Math.floor(room.step / 2);
  const queue = room.queues?.[round];
  if (!queue) return null;
  let index = 0;
  while (room.moves?.[round]?.['t' + index]) index++;
  const key = 't' + index;
  return queue[key] ? { ...queue[key], round, key, index } : null;
}

// A deterministic permutation gives each player another player's card.
function shuffleRow(ids, seed) {
  let state = 2166136261;
  for (const ch of seed) state = Math.imul(state ^ ch.charCodeAt(0), 16777619) >>> 0;
  const src = ids.slice();
  for (let i = src.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % i;
    [src[i], src[j]] = [src[j], src[i]];
  }
  return src;
}

function actionInfo(value) {
  const [type, ...parts] = value.split('|');
  return {
    type,
    title: parts.join('|'),
    description: {
      steal: 'Украсть один предмет багажа',
      shuffle: 'Перемешать категорию у всех',
      reveal: 'Открыть категорию у всех',
    }[type],
  };
}

// Rebuild visible ownership from verified moves; never rewrite another player's private hand.
function tableState(room) {
  const ids = playerOrder(room),
    rows = {},
    forced = {},
    used = {},
    log = [];
  for (const id of ids) {
    rows[id] = {};
    forced[id] = new Set();
    used[id] = new Set();
  }
  const { labels } = room.settings;
  if (room.settings.seconds) {
    labels.forEach((_, i) => {
      for (const id of ids) if (room.open?.['r' + i]?.[id]) rows[id]['c' + i] = [room.open['r' + i][id]];
    });
  }
  const force = (id, cat) => {
    forced[id].add(cat);
    if (!rows[id][cat] && room.shown?.[id]?.[cat]) rows[id][cat] = [room.shown[id][cat]];
  };
  let alive = ids;
  const { history } = standings(room);
  for (let r = 0; r <= Math.floor(room.step / 2); r++) {
    const round = 'r' + r;
    for (let i = 0; room.moves?.[round]?.['t' + i]; i++) {
      const move = room.moves[round]['t' + i];
      const id = room.queues[round]['t' + i].uid;
      if (!alive.includes(id) || move.key === 'pass') continue;
      if (move.key.startsWith('c')) {
        rows[id][move.key] ??= [move.text];
        continue;
      }
      if (used[id].has(move.key)) continue;
      used[id].add(move.key);
      const { type, title } = actionInfo(move.text);
      const cat = type === 'steal' ? 'c' + labels.indexOf('Багаж') : move.target;
      const label = labels[Number(cat.slice(1))];
      if (!label || !/^c(0|[1-9]\d*)$/.test(cat)) continue;
      const actor = room.players[id] + ' · ' + title + ' · ';
      if (type === 'steal') {
        const victim = move.target;
        if (!alive.includes(victim) || victim === id) continue;
        force(id, cat);
        force(victim, cat);
        if (rows[id][cat] && rows[victim][cat]?.length) rows[id][cat].push(rows[victim][cat].pop());
        log.push(actor + 'кража багажа у ' + room.players[victim]);
      } else {
        alive.forEach((uid) => force(uid, cat));
        if (type === 'shuffle') {
          const src = shuffleRow(alive, round + ':' + i + ':' + id);
          const old = src.map((uid) => rows[uid][cat]);
          alive.forEach((uid, j) => (rows[uid][cat] = old[j]));
        }
        log.push(actor + (type === 'shuffle' ? 'перемешано' : 'открыто') + ' · ' + label);
      }
    }
    if (history[r]?.ejected) alive = alive.filter((id) => id !== history[r].ejected);
  }
  // Wait for each affected owner to publish the original value before the next move.
  const pending = ids.flatMap((id) =>
    [...forced[id]].filter((cat) => !room.shown?.[id]?.[cat]).map((cat) => ({ id, cat })),
  );
  return { rows, used, log, pending };
}

if (typeof module !== 'undefined')
  module.exports = {
    distributeCards,
    standings,
    draw,
    generateRoomCode,
    makeQueue,
    currentTurn,
    tableState,
    shuffleRow,
  };
