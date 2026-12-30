function showScreen(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  document.getElementById(id)?.classList.add('active');
}

let toastTimeout;
function showToast(msg, type = '') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `show ${type}`;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    el.className = '';
  }, 3000);
}

const fm = firebaseManager;
let publishing = false;
let room, code, hand, specials, ready, drawing, entering;
const host = () => fm.uid === room.host;
const selected = () => decks[+$('deck').value];
const escapeHTML = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function explainError(e) {
  if (isPermissionError(e))
    return 'Не удалось подтвердить доступ. Проверьте код и подключение. Если вы уже играли, вернитесь из того же браузера.';
  if (/network|offline|unavailable|disconnected|failed to fetch/i.test(e.code + ' ' + e.message))
    return 'Связь с сервером прервалась. Проверьте интернет и повторите попытку.';
  if (e.code?.startsWith('auth/'))
    return 'Не удалось войти в Firebase. Разрешите хранение данных сайта и обновите страницу.';
  return e.message;
}
function error(e) {
  console.error(e);
  showToast(explainError(e), 'error');
}
async function run(action) {
  try {
    await action();
  } catch (e) {
    error(e);
  }
}

function fillInvite() {
  const invite = location.hash.slice(1).toUpperCase();
  if (/^[A-HJ-NP-Z2-9]{4}$/.test(invite)) {
    $('join-code').value = invite;
    $('join-name').focus();
  }
}
window.addEventListener('hashchange', fillInvite);
async function init() {
  showJournal();
  $('clear-history').onclick = () => {
    if (confirm('Очистить историю на этом устройстве?')) {
      localStorage.removeItem(journalKey);
      showJournal();
    }
  };
  fillInvite();
  await loadDecks();
  await fm.init();
  fm.cleanup().catch((e) => console.warn(e.code));
  ready = true;
  $('connection').textContent = 'Связь установлена';
  const last = localStorage.getItem('lastRoom');
  if (
    last &&
    /^[A-HJ-NP-Z2-9]{4}$/.test(last) &&
    (
      await fm.db
        .ref('rooms/' + last + '/board/players/' + fm.uid)
        .get()
        .catch(() => null)
    )?.exists()
  ) {
    $('resume').hidden = false;
    $('resume').textContent = 'Вернуться · ' + last;
    $('resume').onclick = () => enter(last, '', false);
  }
}
init().catch((e) => {
  $('connection').textContent = explainError(e);
  error(e);
});

function createRoom() {
  enter(generateRoomCode(), $('host-name').value.trim(), true);
}
function joinRoom() {
  enter($('join-code').value.trim().toUpperCase(), $('join-name').value.trim(), false);
}
function leave() {
  run(async () => {
    await fm.leave(room);
    history.replaceState(null, '', location.pathname);
    location.reload();
  });
}
async function copyRoomCode() {
  await navigator.clipboard.writeText(code);
  showToast('Код скопирован!', 'success');
}

async function enter(key, name, create, retries = 4) {
  if (entering) return;
  if (!ready) return showToast($('connection').textContent, 'error');
  if (create && !name) return showToast('Введите имя', 'error');
  $('join-message').hidden = true;
  entering = true;
  code = key;
  try {
    await fm.enter(key, name, create, render, error);
  } catch (e) {
    entering = false;
    if (create && e.collision && retries > 0) return enter(generateRoomCode(), name, true, retries - 1);
    if (!create) {
      $('join-message').textContent = explainError(e);
      $('join-message').hidden = false;
      if (e.resume) {
        $('resume').hidden = false;
        $('resume').textContent = 'Вернуться · ' + key;
        $('resume').onclick = () => enter(key, '', false);
      }
      $('join-message').scrollIntoView({ block: 'nearest' });
      return;
    }
    error(e);
  }
}

function drawInvite() {
  const canvas = $('qr');
  if (canvas.dataset.code === code) return;
  const qr = qrcode(0, 'M');
  qr.addData(location.origin + location.pathname + '#' + code);
  qr.make();
  const n = qr.getModuleCount(),
    size = 7;
  canvas.width = canvas.height = (n + 8) * size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'black';
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      if (qr.isDark(y, x)) ctx.fillRect((x + 4) * size, (y + 4) * size, size, size);
  canvas.dataset.code = code;
}

function preview() {
  const n = room.count,
    seats = $('seats').valueAsNumber;
  $('mode-info').textContent =
    $('mode').value === 'camps'
      ? 'Изгнанные остаются в игре. Голосуйте и применяйте спецдействия, чтобы собрать свой лагерь. Снаружи нужно пережить две угрозы без бонусов бункера. Оставайтесь на связи до финала.'
      : 'Изгнанные наблюдают до конца игры. Голосуют и применяют спецдействия только оставшиеся. Ведущий сохраняет управление.';
  $('schedule').textContent =
    n < 3
      ? ''
      : !$('seats').checkValidity() || !seats
        ? 'Проверьте число мест'
        : 'Изгнания по раундам · ' + scheduleFor(n, seats).join(' → ');
}
function lobby() {
  const seats = $('seats');
  seats.max = Math.max(2, room.count - 1);
  seats.disabled = room.count <= 3;
  if (room.count <= 3 || !seats.dataset.custom)
    seats.value = room.count <= 3 ? 2 : Math.floor(room.count / 2);
  seats.oninput = () => {
    seats.dataset.custom = '1';
    preview();
  };
  $('mode').onchange = preview;
  preview();
  if (host()) drawInvite();
  $('lobby-transfer').innerHTML = transferPanel();
  bindTransfer($('lobby-transfer'));
  $('lobby-code-section').style.display = host() ? 'block' : 'none';
  $('lobby-code').textContent = code;
  $('lobby-count').textContent = room.count + ' / 16';
  $('lobby-player-list').innerHTML = Object.entries(room.players)
    .map(
      ([id, name]) =>
        '<div class="player">' +
        escapeHTML(name) +
        (id === fm.uid ? ' · вы' : '') +
        (id === room.host ? ' ★' : '') +
        (room.control && !room.online?.[id] ? ' · нет связи' : '') +
        '</div>',
    )
    .join('');
  $('host-controls').style.display = host() ? 'block' : 'none';
  $('waiting').hidden = host();
  $('exit-lobby').textContent = host()
    ? room.count === 1
      ? 'Закрыть пустую комнату'
      : 'На главную · сохранить комнату'
    : 'Выйти из лобби';
  const profession = selected().categories.some(
    (c) => c.enabled && c.kind === 'trait' && isProfession(c.name),
  );
  $('mandatory-info').textContent =
    (profession
      ? 'В первом раунде все открывают профессию. Дальше'
      : 'Профессия отключена. Каждый ход') +
    ' выбирайте одну закрытую характеристику. Пропуск доступен только ведущему.';
  $('btn-start-game').disabled = room.count < 3;
  $('start-hint').textContent = room.count < 3 ? 'Ждём ещё игроков. Минимум трое.' : '';
  const short = selected().categories.filter(
    (c) => c.enabled && ['trait', 'action'].includes(c.kind) && uniqueCards(c).length < room.count,
  );
  $('deck-info').textContent = short.length
    ? 'Возможны повторы после исчерпания карт — ' + short.map((c) => c.name).join(', ')
    : '';
}

function startGame() {
  run(async () => {
    const deal = distributeCards(
      selected(),
      room.count,
      $('seats').valueAsNumber,
      $('mode').value,
      $('exploration').value,
    );
    await fm.start(deal, room);
  });
}

const discoveries = new Map();
function environment() {
  const keys = Object.keys(room.discovered || {});
  if (room.ended && room.settings.mode === 'camps') keys.push('outside');
  for (const key of keys) {
    if (discoveries.has(key)) continue;
    discoveries.set(key, null);
    run(async () => {
      try {
        const data = await fm.base.child('vault/' + key).get();
        discoveries.set(key, JSON.parse(data.val()));
        render(room);
      } catch (e) {
        discoveries.delete(key);
        throw e;
      }
    });
  }
  const doors = keys
    .filter((k) => k !== 'outside')
    .map((k) => discoveries.get(k))
    .filter(Boolean);
  const threats = doors.flatMap((d) => d.threats);
  return {
    ...room.settings,
    loading: keys.some((k) => !discoveries.get(k)),
    facilities: doors.flatMap((d) => d.facilities),
    threats: room.ended && threats.length ? [threats[room.ended % threats.length]] : threats,
  };
}
const announced = new Map();
function announceActions(state, initial) {
  // Drop speculative events rolled back by Firebase so a later valid action still appears.
  for (const [key, note] of announced) {
    if (!state.notices[key]) {
      note?.remove();
      announced.delete(key);
    }
  }
  for (const [key, text] of Object.entries(state.notices)) {
    if (announced.has(key)) continue;
    if (initial) {
      announced.set(key, null);
      continue;
    }
    const note = document.createElement('div'),
      label = document.createElement('strong');
    label.textContent = '⚡ Спецдействие';
    note.append(label, document.createTextNode(text));
    announced.set(key, note);
    $('action-alerts').prepend(note);
    setTimeout(() => {
      note.remove();
      if (announced.get(key) === note) announced.set(key, null);
    }, 6500);
  }
}
function render(value) {
  const previousRoom = room;
  room = value;

  if (previousRoom && previousRoom.match !== room.match) {
    hand = specials = null;
    drawing = false;
    discoveries.clear();
    announced.clear();
    $('action-alerts').replaceChildren();
    $('outcome').replaceChildren();
    $('game-phase-content').replaceChildren();
    $('rematch').hidden = true;
  }
  if (room.step == null) {
    if (!$('screen-editor').classList.contains('active')) showScreen('screen-lobby');
    lobby();
    return;
  }

  const state = tableState(room);
  announceActions(state, !previousRoom);
  const { alive, history, day, eligible, candidates, runoff, done } = standings(room);
  const { schedule, mode } = room.settings;
  const dual = mode === 'camps';
  const world = schedule ? environment() : room.settings;
  const { seats, labels } = room.settings;
  const actions = room.settings.seconds ? {} : room.settings.actions || {};
  const round = Math.floor(room.step / 2);
  const voting = room.step % 2 === 1;

  const name = (id) => escapeHTML(room.players[id]) + (id === fm.uid ? ' (вы)' : '');
  const log = history
    .map(
      ({ ejected, counts, day, repeat, lot, absent }) =>
        '<p>Раунд ' +
        (day + 1) +
        (repeat ? ' · переголосование' : '') +
        (lot ? ' · жребий' : '') +
        (absent ? ' · без голоса ' + absent : '') +
        ' · ' +
        (ejected
          ? 'Исключён — ' + name(ejected)
          : schedule
            ? 'Ничья, повторное голосование'
            : 'Ничья, все остаются') +
        ' · ' +
        Object.entries(counts)
          .map(([id, n]) => name(id) + ' × ' + n)
          .join(', ') +
        '</p>',
    )
    .join('');
  if (alive.length <= seats) {
    showScreen('screen-final');
    $('again-info').textContent = host()
      ? 'Реванш сохранит код и состав. Все вернутся в лобби.'
      : 'Дождитесь реванша от ведущего или вернитесь на главную.';
    if (room.ended)
      $('again-info').textContent +=
        ' Итоги доступны до ' + new Date(room.ended + 86400000).toLocaleString('ru-RU') + '.';
    $('rematch').hidden = true;
    if (room.ended && room.settings.firstHost && !host() && !room.witness?.[fm.uid])
      run(() => fm.board.child('witness/' + fm.uid).set(true));
    $('final-winners').innerHTML = alive.map((id) => '<b>' + name(id) + '</b>').join('');
    $('final-stats').innerHTML = log;
    if (world.loading) $('outcome').textContent = 'Открываем угрозы…';
    else run(() => finishCrew(alive, world));
    return;
  }
  showScreen('screen-game');
  $('status-round').textContent = 'Раунд ' + (day + 1) + (schedule ? ' / ' + schedule.length : '');
  $('status-phase').textContent = voting
    ? runoff
      ? 'Переголосование'
      : 'Голосование'
    : currentTurn(room)
      ? 'Раскрытие'
      : 'Обсуждение';
  $('status-alive').textContent = alive.length + ' игроков · ' + seats + ' мест';
  const content = $('game-phase-content');
  if (!hand) {
    content.textContent = 'Получаем закрытые карты…';
    if (!drawing) {
      drawing = true;
      const categories = [...labels.map((_, i) => 'c' + i), ...Object.keys(actions)];
      Promise.all(categories.map((key) => fm.pick(key, room.count)))
        .then((values) => {
          if (value.match !== room.match) return;
          hand = values.slice(0, labels.length);
          specials = Object.fromEntries(
            Object.keys(actions).map((key, i) => [key, values[labels.length + i]]),
          );
          render(room);
        })
        .catch((e) => {
          content.textContent = 'Не удалось получить карты. Обновите страницу.';
          error(e);
        });
    }
    return;
  }
  const key = 'r' + round;
  const votes = room.votes?.[key] || {};

  const voted = eligible.filter((id) => candidates.includes(votes[id])).length;
  if (host() && !voting && room.settings.seconds && !room.queues?.[key]) {
    run(() => fm.board.child('queues/' + key).set(makeQueue(alive, [], round)));
    return;
  }
  // Keep buttons under the pointer while votes arrive from other clients.
  if (
    voting &&
    $('vote-count') &&
    previousRoom !== room &&
    previousRoom?.step === room.step &&
    previousRoom.host === room.host &&
    JSON.stringify(previousRoom.online) === JSON.stringify(room.online) &&
    previousRoom.votes?.[key]?.[fm.uid] === votes[fm.uid] &&
    JSON.stringify(previousRoom.events) === JSON.stringify(room.events) &&
    JSON.stringify(previousRoom.shown) === JSON.stringify(room.shown)
  ) {
    $('vote-count').textContent = 'Голосов ' + voted + ' / ' + eligible.length;
    if (host()) $('advance').disabled = !!state.pending.length || voted < eligible.length;
    if ($('partial'))
      $('partial').hidden = !voted || voted === eligible.length || !!state.pending.length;
    return;
  }
  const turn = currentTurn(room);
  const mine = state.pending.filter((p) => p.id === fm.uid);
  if (room.settings.firstHost) run(() => publishReveals(state));
  else if (mine.length && !publishing) {
    publishing = true;
    run(async () => {
      try {
        await fm.board
          .child('shown/' + fm.uid)
          .update(Object.fromEntries(mine.map(({ cat }) => [cat, hand[+cat.slice(1)]])));
      } finally {
        publishing = false;
      }
      if (tableState(room).pending.some((p) => p.id === fm.uid)) render(room);
    });
  }
  const { rows } = state;
  const isMine = turn?.uid === fm.uid;
  const required = turn && turn.must !== 'free';
  const need = required ? +turn.must.slice(1) : null;
  let html = '<section class="card command ' + (voting ? 'ballot' : isMine ? 'your-turn' : '') + '">';
  const door = discoveries.get(room.picks?.[key]);
  if (door)
    html +=
      '<div class="discovery">' +
      [
        ...door.facilities.map((text) => '<span>Оборудование · ' + escapeHTML(text) + '</span>'),
        ...door.threats.map((text) => '<span class="risk">Угроза · ' + escapeHTML(text) + '</span>'),
      ].join('') +
      '</div>';
  if (!voting) {
    if (turn && room.settings.research && !room.picks?.[key]) {
      $('status-phase').textContent = 'Исследование';
      html +=
        '<h2>Исследование бункера</h2><p>' +
        (isMine ? 'Выберите дверь' : name(turn.uid) + ' выбирает дверь') +
        '. Откроется новый отсек.</p>';
      if (isMine || host())
        html +=
          '<div class="turns">' +
          schedule
            .map((_, i) =>
              room.discovered?.['d' + i]
                ? ''
                : '<button class="btn-primary" data-door="d' + i + '">Дверь ' + (i + 1) + '</button>',
            )
            .join('') +
          '</div>';
    } else if (state.pending.length)
      html +=
        '<h2>Открываем карты…</h2><p>Ожидание · ' +
        [...new Set(state.pending.map((p) => name(p.id)))].join(', ') +
        '</p>';
    else if (turn) {
      const lap = Math.floor(turn.index / alive.length) * alive.length;
      const queue = room.queues[key];
      html +=
        '<h2>' +
        (isMine ? 'Ваш ход' : 'Ходит ' + name(turn.uid)) +
        '</h2><div class="turns">' +
        alive
          .map((_, j) => {
            const id = queue['t' + (lap + j)].uid;
            return (
              '<span class="' +
              (id === turn.uid ? 'now' : lap + j < turn.index ? 'done' : '') +
              '">' +
              (lap + j < turn.index ? '✓ ' : '') +
              name(id) +
              '</span>'
            );
          })
          .join('') +
        '</div>';
      html += required
        ? '<b>Обязательный круг · ' + escapeHTML(labels[need]) + '</b>'
        : '<b>Свободный круг</b>';
      if (isMine)
        html += required
          ? '<button id="reveal" class="btn-primary">Открыть · ' + escapeHTML(hand[need]) + '</button>'
          : choiceMenu(room, state, alive, fm.uid, hand, specials);
    } else {
      html += '<h2>Обсуждение</h2><p>Все сделали ход. Решите, кому достанется место в убежище.</p>';
      if (host())
        html +=
          '<button id="advance" class="btn-primary">' +
          (schedule && !schedule[day] ? 'Следующий раунд' : 'Начать голосование') +
          '</button>';
    }
  } else {
    if (runoff)
      html +=
        '<p>Ничья. Выберите одного из лидеров · ' +
        runoff.map(name).join(', ') +
        '. При новой ничьей решит жребий.</p>';
    else if (schedule?.[day] > 1)
      html += '<p>Голосование ' + (done + 1) + ' из ' + schedule[day] + '</p>';
    html +=
      '<h2>Кого исключить?</h2><p id="vote-count">Голосов ' + voted + ' / ' + eligible.length + '</p>';
    if (votes[fm.uid])
      html +=
        '<b>Ваш выбор · ' +
        name(votes[fm.uid]) +
        '</b>' +
        '<button id="withdraw-vote" class="btn-ghost">Отменить голос</button>';
    if (host())
      html +=
        '<button id="advance" class="btn-primary" ' +
        (state.pending.length || voted < eligible.length ? 'disabled' : '') +
        '>Подвести итоги</button>';
  }
  if (!schedule && alive.length === 2) html += '<p>Решающий голос также у ' + name(eligible[2]) + '</p>';
  if (!eligible.includes(fm.uid)) html += '<p>Вы выбыли и наблюдаете за игрой</p>';
  if (!state.pending.length) {
    const controls = hostCommands(turn, rows, key, day, voting);
    if (controls) html += '<div class="management"><h3>Ведущий</h3>' + controls + '</div>';
  }
  html += transferPanel();
  html += '</section>';
  if (schedule) {
    html +=
      '<p class="round-plan">' +
      (dual
        ? 'Два лагеря · изгнанные голосуют и играют спецдействия'
        : 'Классика · изгнанные наблюдают') +
      ' · Изгнания по раундам ' +
      schedule.join(' → ') +
      '</p>';
    if (dual && alive.length < room.count)
      html +=
        '<p>Снаружи · ' +
        playerOrder(room)
          .filter((id) => !alive.includes(id))
          .map(name)
          .join(', ') +
        '</p>';
    if (eligible.includes(fm.uid)) {
      const powers = powerMenu(room, state, eligible, fm.uid, specials);
      if (powers)
        html +=
          '<section class="power-zone"><h3>⚡ Спецдействия</h3><p>В любой момент, без потери хода</p>' +
          powers +
          '</section>';
    }
  }
  if (state.log.length)
    html +=
      '<details class="effects"><summary>Журнал действий · ' +
      state.log.length +
      '</summary>' +
      state.log.map((t) => '<p>' + escapeHTML(t) + '</p>').join('') +
      '</details>';
  if (history.length) html += '<details><summary>Итоги голосований</summary>' + log + '</details>';
  html +=
    '<details class="private-hand"><summary>Мои карты · только для меня</summary><div class="tiles">' +
    labels.map((l, i) => tile(l, rows[fm.uid]['c' + i] ?? [hand[i]], i)).join('') +
    '</div>' +
    Object.entries(specials)
      .map(
        ([k, v]) =>
          '<p>' +
          escapeHTML(actionInfo(v).title) +
          ' · ' +
          (state.used[fm.uid].has(k) ? 'использовано' : actionInfo(v).description) +
          '</p>',
      )
      .join('') +
    '</details>';
  html +=
    '<section class="world"><h3>Условия выживания</h3>' +
    briefing(world) +
    (schedule && world.threats.length
      ? '<p>В финале сработает одна случайная угроза из открытых.</p>'
      : '') +
    worldCards(world) +
    '</section>';
  html += '<h3 class="roster-title">Игроки · ' + alive.length + ' в отборе</h3>';
  for (const id of [...alive, ...playerOrder(room).filter((uid) => !alive.includes(uid))]) {
    const out = !alive.includes(id);
    html +=
      '<article data-player="' +
      id +
      '" class="card dossier ' +
      (out ? 'out' : turn?.uid === id ? 'spotlight' : '') +
      '"><div class="identity">' +
      portrait(id, labels, rows[id]) +
      '<div><h2>' +
      name(id) +
      (room.control && !room.online?.[id] ? ' · нет связи' : '') +
      '</h2><p>' +
      (out
        ? dual
          ? 'Внешний лагерь'
          : 'Исключён'
        : turn?.uid === id
          ? 'Сейчас ходит'
          : id === room.host
            ? 'Ведущий'
            : 'Участник') +
      '</p></div></div>';
    if (
      voting &&
      eligible.includes(fm.uid) &&
      candidates.includes(id) &&
      id !== fm.uid &&
      !votes[fm.uid]
    )
      html += '<button class="btn-danger" data-vote="' + id + '">Исключить · ' + name(id) + '</button>';
    html +=
      '<div class="tiles">' +
      labels.map((l, i) => tile(l, rows[id]['c' + i], i)).join('') +
      '</div></article>';
  }
  const open = new Set(
    [...content.querySelectorAll('details[open]')].map((d) => d.querySelector('summary').textContent),
  );
  const previous = new Map(
    [...content.querySelectorAll('select')].map((el) => [
      el.id || el.nextElementSibling.dataset.action,
      el.value,
    ]),
  );
  content.innerHTML = html;
  bindTransfer(content);
  bindCommands(turn);
  if ($('partial')) $('partial').hidden = !voted || voted === eligible.length || !!state.pending.length;
  content.querySelectorAll('select').forEach((el) => {
    const selected = previous.get(el.id || el.nextElementSibling.dataset.action);
    if ([...el.options].some((o) => o.value === selected)) el.value = selected;
  });
  content
    .querySelectorAll('[data-door]')
    .forEach((button) => (button.onclick = () => run(() => fm.explore(key, button.dataset.door))));
  content.querySelectorAll('details').forEach((d, i) => {
    d.open = open.has(d.querySelector('summary').textContent);
  });
  if ($('reveal'))
    $('reveal').onclick = () =>
      run(() => {
        const cat = required ? turn.must : $('choice').value;
        return fm.move(turn, cat, hand[+cat.slice(1)]);
      });

  content.querySelectorAll('[data-action]').forEach((button) => {
    const action = button.dataset.action;
    button.onclick = () =>
      run(() =>
        schedule
          ? fm.play(value.step, action, specials[action], button.previousElementSibling.value)
          : fm.move(turn, action, specials[action], button.previousElementSibling.value),
      );
  });
  if ($('withdraw-vote')) $('withdraw-vote').onclick = () => run(() => fm.withdrawVote(round));
  if ($('advance')) $('advance').onclick = () => run(() => fm.advance(room));
  content.querySelectorAll('[data-vote]').forEach((button) => {
    button.onclick = () => run(() => fm.vote(round, button.dataset.vote));
  });
}

function briefing(settings) {
  const hazards = (settings.disasters || ['Изоляция']).map(scenarioFor);
  return (
    '<div class="brief">' +
    hazards
      .map(
        (s) =>
          '<h2>' +
          escapeHTML(s.title) +
          '</h2><p>' +
          escapeHTML(s.lore) +
          '</p><b>Для выживания · ' +
          s.needs.join(' / ') +
          '</b>',
      )
      .join('') +
    missions(settings)
      .map(
        (g) =>
          '<p>Цель · ' +
          g.goal +
          ' (' +
          g.needs.join(' + ') +
          ')' +
          (g.bonus ? ' · запас убежища +1 ' + g.bonus : '') +
          '</p>',
      )
      .join('') +
    '<details><summary>Как выжить и выполнить цель</summary><p>Карта бункера добавляет один указанный ресурс, угроза отнимает один, если он есть. На каждые четыре места с округлением вверх нужна одна единица каждого ресурса. Для выживания обеспечьте хотя бы две трети общей потребности. Излишки одного ресурса не заменяют другой. Для цели нужны все указанные ресурсы в полном объёме. Их можно использовать и для выживания, и для цели.</p><p>В финале карты экипажа автоматически откроются для подсчёта. В режиме «Два лагеря» изгнанные выживают отдельно, без ресурсов убежища.</p>' +
    settings.labels
      .map((label) => '<p><b>' + escapeHTML(label) + '</b> · ' + escapeHTML(ruleFor(label)) + '</p>')
      .join('') +
    '</details></div>'
  );
}

let sendingCrew = false;
async function finishCrew(alive, world) {
  const dual = world.mode === 'camps';
  const outside = dual ? playerOrder(room).filter((id) => !alive.includes(id)) : [];
  const { labels, disasters = ['Изоляция'] } = room.settings;
  const panel = $('outcome');
  const pending = [...alive, ...outside].filter(
    (id) => !labels.every((_, i) => typeof room.crew?.[id]?.['c' + i] === 'string'),
  );
  if (pending.length) {
    if (room.ended && room.settings.firstHost && room.witness && host() && !sendingCrew) {
      sendingCrew = true;
      panel.textContent = 'Сверяем карты участников…';
      try {
        const data = {};
        await Promise.all(
          pending.flatMap((id) =>
            labels.map(async (_, i) => {
              const cat = 'c' + i;
              if (!room.crew?.[id]?.[cat])
                data['crew/' + id + '/' + cat] = await fm.pick(cat, room.count, id);
            }),
          ),
        );
        await fm.board.update(data);
      } finally {
        sendingCrew = false;
      }
      return;
    }
    panel.textContent =
      'Ждём подтверждения финала и карты участников · ' +
      pending.map((id) => room.players[id]).join(', ') +
      '. Если связь прервалась, вернитесь в комнату.';
    if (!room.settings.firstHost && pending.includes(fm.uid) && !sendingCrew) {
      sendingCrew = true;
      try {
        const cards = hand || (await Promise.all(labels.map((_, i) => fm.pick('c' + i, room.count))));
        const entries = cards.flatMap((card, i) =>
          room.crew?.[fm.uid]?.['c' + i] ? [] : [['c' + i, card]],
        );
        if (entries.length)
          await fm.base.child('board/crew/' + fm.uid).update(Object.fromEntries(entries));
      } catch (e) {
        panel.textContent =
          'Не удалось синхронизировать экипаж. Обновите страницу для повторной попытки.';
        error(e);
      } finally {
        sendingCrew = false;
      }
    }
    return;
  }
  const { rows } = tableState(room);
  const team = (ids) =>
    ids.map((id) => ({ name: room.players[id], cards: { ...room.crew[id], ...rows[id] } }));
  const crew = team(alive),
    exiles = team(outside);
  const wild = { labels, bunkers: [], threats: discoveries.get('outside')?.threats || [] };
  const active = disasters.map(scenarioFor);
  recordGame(world, alive, crew, exiles, wild, active[0]);
  $('rematch').hidden = !host() || !room.ended;
  $('rematch').onclick = () => {
    if (confirm('Вернуть всех в лобби для новой раздачи? Итоги останутся в локальной истории.'))
      run(() => fm.rematch(room));
  };
  const others = scenarios.filter((s) => !active.includes(s));
  function outcome(s) {
    const r = assess(world, crew, s);
    let report = '';
    if (dual) {
      const w = assess(wild, exiles, s);
      const ending = r.survived
        ? w.survived
          ? 'Оба лагеря выжили. На рассвете у шлюза начался обмен припасами.'
          : 'Внутри зажёгся свет. Снаружи на перекличку никто не ответил.'
        : w.survived
          ? 'Изгнанные выжили. Из пустого бункера они вынесли журнал последней смены.'
          : 'Оба лагеря погибли. Автоматический маяк всё ещё просит о помощи.';
      report =
        '<section><h3>Снаружи · ' +
        exiles.map((p) => escapeHTML(p.name)).join(', ') +
        '</h3><p>' +
        (w.survived ? 'Выжили' : 'Погибли') +
        ' · ' +
        w.percent +
        '% потребностей закрыто</p>' +
        w.losses.map((t) => '<p>' + escapeHTML(t) + '</p>').join('') +
        '<details><summary>Ресурсы изгнанных</summary>' +
        s.needs
          .map(
            (k) =>
              '<p>' +
              k +
              ' · ' +
              w.sources[k].length +
              ' из ' +
              w.target +
              ' · ' +
              escapeHTML(w.sources[k].join(' • ') || 'Нет источников') +
              '</p>',
          )
          .join('') +
        '</details><p><b>' +
        ending +
        '</b></p></section>';
    }
    const goals = missions(room.settings);
    const keys = [...new Set([...s.needs, ...goals.flatMap((g) => g.needs)])];
    return (
      '<article><h2>' +
      escapeHTML(s.title) +
      '</h2><p class="highlight">' +
      (r.survived ? 'Экипаж выжил' : 'Экипаж погиб') +
      ' · ' +
      r.percent +
      '% потребностей закрыто</p>' +
      '<meter min="0" max="100" value="' +
      r.percent +
      '"></meter><p>Цель ' +
      (r.completed ? 'выполнена' : 'не выполнена') +
      ' · ' +
      goals.map((g) => g.goal).join(' / ') +
      '</p>' +
      r.losses.map((t) => '<p>' + escapeHTML(t) + '</p>').join('') +
      '<p>' +
      escapeHTML(r.ending) +
      '</p><details><summary>Разбор экипажа</summary><p>Выживание · ' +
      s.needs.join(', ') +
      '</p><p>Цель · ' +
      goals.map((g) => g.needs.join(', ')).join(' / ') +
      '</p>' +
      keys
        .map(
          (k) =>
            '<p><b>' +
            k +
            ' · ' +
            r.sources[k].length +
            ' из ' +
            r.target +
            '</b><br>' +
            escapeHTML(r.sources[k].join(' • ') || 'Нет источников') +
            '</p>',
        )
        .join('') +
      '</details>' +
      report +
      '</article>'
    );
  }
  panel.innerHTML =
    active.map(outcome).join('') +
    '<details><summary>Карты прошедших отбор</summary>' +
    crew
      .map(
        (p) =>
          '<p><b>' +
          escapeHTML(p.name) +
          '</b></p>' +
          labels
            .map(
              (l, i) =>
                '<p>' +
                escapeHTML(l) +
                ' · ' +
                escapeHTML([p.cards['c' + i]].flat().join(' · ') || 'Багаж утрачен') +
                '</p>',
            )
            .join(''),
      )
      .join('') +
    '</details>' +
    '<details><summary>Как бы мы справились с другими катастрофами?</summary>' +
    others.map(outcome).join('') +
    '</details>';
}
