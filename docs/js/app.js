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

function error(e) {
  console.error(e);
  showToast(
    e.code === 'PERMISSION_DENIED' ? 'Доступ закрыт. Проверьте код и стадию игры.' : e.message,
    'error',
  );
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
  fillInvite();
  await loadDecks();
  await fm.init();
  ready = true;
  $('connection').textContent = 'Связь установлена';
  const last = localStorage.getItem('lastRoom');
  if (
    last &&
    /^[A-HJ-NP-Z2-9]{4}$/.test(last) &&
    (await fm.db.ref('rooms/' + last + '/board/players/' + fm.uid).get()).exists()
  ) {
    $('resume').hidden = false;
    $('resume').textContent = 'Вернуться · ' + last;
    $('resume').onclick = () => enter(last, '', false);
  }
}
init().catch((e) => {
  $('connection').textContent = e.message;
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
  entering = true;
  code = key;
  try {
    await fm.enter(key, name, create, render, error);
  } catch (e) {
    entering = false;
    if (create && e.collision && retries > 0) return enter(generateRoomCode(), name, true, retries - 1);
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

function lobby() {
  if (host()) drawInvite();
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
  const required = selected().categories.filter(
    (c) =>
      c.enabled &&
      c.kind === 'trait' &&
      (c.required ?? ['Профессия', 'Пол', 'Гендер', 'Возраст'].includes(c.name)),
  );
  $('mandatory-info').textContent =
    'Обязательные круги · ' +
    (required.map((c) => c.name).join(', ') || 'нет') +
    '. Затем свободный ход каждого игрока.';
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
    const deal = distributeCards(selected(), room.count, $('seats').valueAsNumber);
    await fm.start(deal, room);
  });
}

function render(value) {
  room = value;

  if (room.step == null) {
    if (!$('screen-editor').classList.contains('active')) showScreen('screen-lobby');
    lobby();
    return;
  }

  const { alive, history } = standings(room);
  const { seats, labels } = room.settings;
  const actions = room.settings.seconds ? {} : room.settings.actions || {};
  const round = Math.floor(room.step / 2);
  const voting = room.step % 2 === 1;

  const name = (id) => escapeHTML(room.players[id]) + (id === fm.uid ? ' (вы)' : '');
  const log = history
    .map(
      ({ ejected, counts }, i) =>
        '<p>Раунд ' +
        (i + 1) +
        ' · ' +
        (ejected ? 'Исключён — ' + name(ejected) : 'Ничья, все остаются') +
        ' · ' +
        Object.entries(counts)
          .map(([id, n]) => name(id) + ' × ' + n)
          .join(', ') +
        '</p>',
    )
    .join('');
  if (alive.length <= seats) {
    showScreen('screen-final');
    $('final-winners').innerHTML = alive.map((id) => '<b>' + name(id) + '</b>').join('');
    $('final-stats').innerHTML = log;
    run(() => finishCrew(alive));
    return;
  }
  showScreen('screen-game');
  $('status-round').textContent = 'Раунд ' + (round + 1);
  $('status-phase').textContent = voting
    ? 'Голосование'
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
  const eligible = voters(alive, history);
  const voted = eligible.filter((id) => alive.includes(votes[id])).length;
  if (host() && !voting && room.settings.seconds && !room.queues?.[key]) {
    run(() => fm.board.child('queues/' + key).set(makeQueue(alive, [], round)));
    return;
  }
  const state = tableState(room);
  const turn = currentTurn(room);
  const mine = state.pending.filter((p) => p.id === fm.uid);
  if (mine.length && !publishing) {
    publishing = true;
    run(async () => {
      try {
        await fm.board
          .child('shown/' + fm.uid)
          .update(Object.fromEntries(mine.map(({ cat }) => [cat, hand[+cat.slice(1)]])));
      } finally {
        publishing = false;
      }
      if (room.step % 2 === 0 && tableState(room).pending.some((p) => p.id === fm.uid)) render(room);
    });
  }
  const { rows } = state;
  const isMine = turn?.uid === fm.uid;
  const required = turn && turn.must !== 'free';
  const need = required ? +turn.must.slice(1) : null;
  let html = '<section class="card command">';
  if (!voting) {
    if (state.pending.length)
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
      if (host()) html += '<button id="advance" class="btn-primary">Начать голосование</button>';
    }
  } else {
    html += '<h2>Кого исключить?</h2><p>Голосов ' + voted + ' / ' + eligible.length + '</p>';
    if (votes[fm.uid])
      html +=
        '<b>Ваш выбор · ' +
        name(votes[fm.uid]) +
        '</b>' +
        '<button id="withdraw-vote" class="btn-ghost">Отменить голос</button>';
    if (host())
      html +=
        '<button id="advance" class="btn-primary" ' +
        (voted < eligible.length ? 'disabled' : '') +
        '>Подвести итоги</button>';
  }
  if (alive.length === 2) html += '<p>Решающий голос также у ' + name(eligible[2]) + '</p>';
  if (!eligible.includes(fm.uid)) html += '<p>Вы выбыли и наблюдаете за игрой</p>';
  html += '</section>';
  if (state.log.length)
    html +=
      '<div class="effects">' + state.log.map((t) => '<p>' + escapeHTML(t) + '</p>').join('') + '</div>';
  if (history.length) html += '<details><summary>Итоги голосований</summary>' + log + '</details>';
  html +=
    '<details class="card"><summary>Мои карты · только для меня</summary><div class="tiles">' +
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
  html += '<section class="card">' + briefing(room.settings) + worldCards(room.settings) + '</section>';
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
      '</h2><p>' +
      (out
        ? 'Исключён'
        : turn?.uid === id
          ? 'Сейчас ходит'
          : id === room.host
            ? 'Ведущий'
            : 'Участник') +
      '</p></div></div>';
    if (voting && eligible.includes(fm.uid) && !out && id !== fm.uid && !votes[fm.uid])
      html += '<button class="btn-danger" data-vote="' + id + '">Исключить · ' + name(id) + '</button>';
    html +=
      '<div class="tiles">' +
      labels.map((l, i) => tile(l, rows[id]['c' + i], i)).join('') +
      '</div></article>';
  }
  const open = new Set(
    [...content.querySelectorAll('details[open]')].map((d) => d.querySelector('summary').textContent),
  );
  content.innerHTML = html;
  content.querySelectorAll('details').forEach((d, i) => {
    d.open = open.has(d.querySelector('summary').textContent);
  });
  if ($('reveal'))
    $('reveal').onclick = () =>
      run(() => {
        const cat = required ? turn.must : $('choice').value;
        return fm.move(turn, cat, hand[+cat.slice(1)]);
      });
  if ($('pass')) $('pass').onclick = () => run(() => fm.move(turn, 'pass'));
  content.querySelectorAll('[data-action]').forEach((button) => {
    const action = button.dataset.action;
    button.onclick = () =>
      run(() => fm.move(turn, action, specials[action], button.previousElementSibling.value));
  });
  if ($('withdraw-vote')) $('withdraw-vote').onclick = () => run(() => fm.withdrawVote(round));
  if ($('advance')) $('advance').onclick = () => run(() => fm.advance(value));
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
    '<details><summary>Как выжить и выполнить цель</summary><p>Карта бункера добавляет один указанный ресурс, угроза отнимает один, если он есть. На каждые четыре места с округлением вверх нужна одна единица каждого ресурса. Для выживания обеспечьте хотя бы две трети общей потребности. Излишки одного ресурса не заменяют другой. Для цели нужны все указанные ресурсы в полном объёме. Их можно использовать и для выживания, и для цели.</p><p>В финале карты экипажа автоматически откроются для подсчёта. Карты выбывших не учитываются.</p>' +
    settings.labels
      .map((label) => '<p><b>' + escapeHTML(label) + '</b> · ' + escapeHTML(ruleFor(label)) + '</p>')
      .join('') +
    '</details></div>'
  );
}

let sendingCrew = false;
async function finishCrew(alive) {
  const { labels, disasters = ['Изоляция'] } = room.settings;
  const panel = $('outcome');
  const pending = alive.filter(
    (id) => !labels.every((_, i) => typeof room.crew?.[id]?.['c' + i] === 'string'),
  );
  if (pending.length) {
    panel.textContent =
      'Ждём карты экипажа · ' +
      pending.map((id) => room.players[id]).join(', ') +
      '. Если связь прервалась, вернитесь в комнату.';
    if (pending.includes(fm.uid) && !sendingCrew) {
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
  const crew = alive.map((id) => ({ name: room.players[id], cards: { ...room.crew[id], ...rows[id] } }));
  const active = disasters.map(scenarioFor);
  const others = scenarios.filter((s) => !active.includes(s));
  function outcome(s) {
    const r = assess(room.settings, crew, s);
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
      '</details></article>'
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
