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

function scheduleFor(count, seats) {
  const exits = count === 3 ? 1 : count - seats;
  const rounds = Math.max(5, 1 + Math.ceil(exits / 2));
  const plan = Array(rounds).fill(0);
  for (let i = 0; i < exits; i++) plan[rounds - 1 - (i % (rounds - 1))]++;
  return plan;
}

function isProfession(name) {
  return name.trim().toLowerCase() === 'профессия';
}

// Draw the type first so a large custom category cannot crowd out the other type.
function fillDoors(categories, doors, outside, mode, exploration) {
  const groups = { facility: [], threat: [] };
  for (const c of categories) groups[c.kind].push(...c.cards);
  const kinds = Object.keys(groups).filter((k) => groups[k].some((c) => c.weight > 0));
  const plan = doors.map(() => {
    if (exploration === 'pair' || kinds.length < 2) return kinds;
    if (exploration === 'bunker') return ['facility'];
    return [kinds[Math.floor(random() * kinds.length)]];
  });
  for (const kind of kinds) {
    const targets = doors.filter((d, i) => plan[i].includes(kind));
    const key = kind === 'threat' ? 'threats' : 'facilities';
    if (mode === 'camps' && kind === 'threat') targets.push(outside, outside);
    if (!targets.length) continue;
    const cards = draw({ name: kind, cards: groups[kind] }, targets.length);
    targets.forEach((target, i) => target[key].push(cards[i]));
  }
}

function distributeCards(deck, count, seats, mode = 'camps', exploration = 'single') {
  if (
    !Number.isInteger(count) ||
    count < 3 ||
    count > 16 ||
    !Number.isInteger(seats) ||
    seats < 1 ||
    seats >= count
  )
    throw Error('Нужно 3–16 игроков и хотя бы одно место за пределами убежища');
  if (count === 3) seats = 2;
  const schedule = scheduleFor(count, seats);
  const doors = Array.from(schedule, () => ({ facilities: [], threats: [] }));
  const outside = { threats: [] };
  const environmentCards = [];
  const pool = {},
    labels = [],
    required = [],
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
      if (!required.length && isProfession(cat.name)) required.push('c' + labels.length);
      pool['c' + labels.length] = draw(cat, count);
      labels.push(cat.name);
    } else if (['threat', 'facility'].includes(cat.kind)) {
      if (!cat.cards.some((c) => c.weight > 0))
        throw Error('Нет карт с положительным весом — ' + cat.name);
      environmentCards.push(cat);
    } else {
      const chosen = draw(cat, 1)[0];

      if (cat.kind === 'disaster') disasters.push(chosen);
      else bunkers.push(chosen);
    }
  }
  fillDoors(environmentCards, doors, outside, mode, exploration);
  if (!labels.length) throw Error('Включите хотя бы одну характеристику');
  return {
    pool,
    vault: {
      ...Object.fromEntries(doors.map((d, i) => ['d' + i, JSON.stringify(d)])),
      outside: JSON.stringify(outside),
    },
    settings: {
      labels,
      actions,
      required,
      schedule,
      mode,
      exploration,
      strictTurns: true,
      research: !!(doors[0].facilities.length || doors[0].threats.length),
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
  const ids = playerOrder(room);
  const { schedule, mode, seats } = room.settings;
  let alive = ids,
    day = 0,
    done = 0,
    runoff = null;
  const history = [];
  const eligible = () => (mode === 'camps' ? ids : schedule ? alive : voters(alive, history));
  // A step pair is one queue/ballot slot. Extra ballots have no queue.
  for (let i = 0; i < Math.floor(room.step / 2); i++) {
    if (schedule && !schedule[day]) {
      day++;
      continue;
    }
    const electors = eligible(),
      candidates = runoff || alive;
    const votes = Object.entries(room.votes?.['r' + i] || {}).filter(
      ([id, target]) => electors.includes(id) && candidates.includes(target) && id !== target,
    );
    const accepted = votes.length === electors.length || (room.partial?.['r' + i] && votes.length > 0);
    const result = resolveVotes(accepted ? Object.fromEntries(votes) : {});
    history.push({ ...result, index: i, day, repeat: !!runoff });
    const entry = history.at(-1);
    if (schedule && !accepted) continue;
    entry.absent = electors.length - votes.length;
    if (schedule && result.tie) {
      const top = alive.filter((id) => result.counts[id] === Math.max(...Object.values(result.counts)));
      if (!runoff) {
        runoff = top;
        continue;
      }
      // The first tied ballot's server timestamp fixes the lot across reconnects.
      entry.lot = true;
      entry.ejected = top[room.draws['r' + (i - 1)] % top.length];
    }
    runoff = null;
    alive = alive.filter((id) => id !== entry.ejected);
    done++;
    if (!schedule || done === schedule[day]) {
      day++;
      done = 0;
    }
    if (alive.length <= seats) break;
  }
  return { alive, history, day, done, runoff, eligible: eligible(), candidates: runoff || alive };
}

function dayQueue(alive, settings, day) {
  const required = settings.required || [];
  const lap = day === 0 ? required.slice(0, 1) : [];
  return makeQueue(alive, lap, day, !lap.length);
}

function playerOrder(room) {
  const first = room.settings?.firstHost || room.host;
  return [
    first,
    ...Object.keys(room.players)
      .sort()
      .filter((id) => id !== first),
  ].filter((id) => room.players[id]);
}

// Each entry depends on the previous immutable move. The first round has mandatory laps.
function makeQueue(alive, required = [], round = 0, free = true) {
  const offset = round % alive.length;
  const ids = alive.slice(offset).concat(alive.slice(0, offset));
  const queue = { last: 'start' };
  let i = 0;
  for (const must of free ? [...required, 'free'] : required)
    for (const uid of ids) {
      const id = 't' + i++;
      queue[id] = { uid, must, prev: queue.last };
      queue.last = id;
    }
  return queue;
}
function currentTurn(room) {
  if (room.step % 2) return null;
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
    notices = {},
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
  const sources = {};
  const force = (id, cat, event) => {
    if (event) sources[id + '/' + cat] = { actor: event.id, key: event.key };
    forced[id].add(cat);
    const value = room.shown?.[id]?.[cat] ?? room.crew?.[id]?.[cat];
    if (!rows[id][cat] && value) rows[id][cat] = [value];
  };
  const events = ids
    .flatMap((id) =>
      Object.entries(room.events?.[id] || {}).map(([key, event]) => ({ id, key, ...event })),
    )
    .sort((a, b) => a.step - b.step || a.at - b.at || (a.id + a.key < b.id + b.key ? -1 : 1));
  let alive = ids;
  const { history } = standings(room);
  for (let r = 0; r <= Math.floor(room.step / 2); r++) {
    const round = 'r' + r;
    const moves = [];
    for (let i = 0; room.moves?.[round]?.['t' + i]; i++)
      moves.push({ ...room.moves[round]['t' + i], id: room.queues[round]['t' + i].uid });
    const participants = room.settings.mode === 'camps' ? ids : alive;
    moves.push(...events.filter((e) => Math.floor(e.step / 2) === r));
    for (const [i, move] of moves.entries()) {
      const id = move.id;
      if (!participants.includes(id) || move.key === 'pass') continue;
      if (move.key.startsWith('c')) {
        if (move.skip) {
          force(id, move.key);
          log.push('Ведущий пропустил ход · ' + room.players[id] + ' · ' + labels[+move.key.slice(1)]);
        } else rows[id][move.key] ??= [move.text];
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
        if (!participants.includes(victim) || victim === id) continue;
        force(id, cat, move);
        force(victim, cat, move);
        if (rows[id][cat] && rows[victim][cat]?.length) rows[id][cat].push(rows[victim][cat].pop());
        log.push(actor + 'украден багаж у ' + room.players[victim]);
      } else {
        participants.forEach((uid) => force(uid, cat, move));
        if (type === 'shuffle') {
          const src = shuffleRow(participants, round + ':' + (move.at ?? i) + ':' + id);
          const old = src.map((uid) => rows[uid][cat]);
          participants.forEach((uid, j) => (rows[uid][cat] = old[j]));
        }
        log.push(actor + (type === 'shuffle' ? 'перемешано' : 'открыто') + ' · ' + label);
      }
      if (move.at) notices[id + '/' + move.key] = log.at(-1);
    }
    const out = history.find((entry) => entry.index === r)?.ejected;
    if (out) alive = alive.filter((id) => id !== out);
  }
  // Wait for verified original values before applying the next move.
  const pending = ids.flatMap((id) =>
    [...forced[id]].filter((cat) => !room.shown?.[id]?.[cat]).map((cat) => ({ id, cat })),
  );
  return { rows, used, log, pending, sources, notices };
}

if (typeof module !== 'undefined')
  module.exports = {
    scheduleFor,
    dayQueue,
    distributeCards,
    standings,
    draw,
    generateRoomCode,
    makeQueue,
    currentTurn,
    tableState,
    shuffleRow,
  };
