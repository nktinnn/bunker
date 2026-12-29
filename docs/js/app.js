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
  if (last) {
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
  location.reload();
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
    fm.base
      .child('chat')
      .limitToLast(60)
      .on(
        'value',
        (snap) => {
          const list = $('messages');
          list.replaceChildren();
          snap.forEach((child) => {
            const { uid, text } = child.val();
            const line = document.createElement('p');
            line.textContent = (room?.players[uid] || 'Игрок') + ' · ' + text;
            list.append(line);
          });
          list.scrollTop = list.scrollHeight;
        },
        error,
      );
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
    const seconds = $('seconds').valueAsNumber;
    if (!Number.isInteger(seconds) || seconds < 15 || seconds > 3600)
      throw Error('Обсуждение от 15 до 3600 секунд');
    const deal = distributeCards(selected(), room.count, $('seats').valueAsNumber, seconds);
    if (!deal.settings.world.length) delete deal.settings.world;
    await fm.start(deal);
  });
}

function render(value) {
  room = value;
  timerController.stop();
  if (room.step == null) {
    if (!$('screen-editor').classList.contains('active')) showScreen('screen-lobby');
    lobby();
    return;
  }
  $('chat').hidden = false;
  const { alive, history } = standings(room);
  const { seats, labels, actions = {}, world = [], seconds } = room.settings;
  const round = Math.floor(room.step / 2);
  const voting = room.step % 2 === 1;
  const active = alive.includes(fm.uid);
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
    $('chat').hidden = true;
    showScreen('screen-final');
    $('final-winners').innerHTML = alive.map((id) => '<b>' + name(id) + '</b>').join('');
    $('final-stats').innerHTML = log;
    run(() => finishCrew(alive));
    return;
  }
  showScreen('screen-game');
  $('status-round').textContent = 'Раунд ' + (round + 1);
  $('status-phase').textContent = voting ? 'Голосование' : 'Обсуждение';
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
  const opened = room.open?.[key] || {};
  let html =
    '<div class="card"><h3>' +
    escapeHTML(room.settings.deck) +
    '</h3>' +
    world.map((text) => '<p>' + escapeHTML(text) + '</p>').join('') +
    briefing(room.settings) +
    '</div>';
  if (history.length) html += '<details open><summary>Итоги голосований</summary>' + log + '</details>';
  html += '<section class="card">';
  if (alive.length === 2)
    html += '<p>Последний выбывший участвует в решающем голосовании · ' + name(eligible[2]) + '</p>';
  if (!eligible.includes(fm.uid)) html += '<b>Вы выбыли и наблюдаете за игрой</b>';
  if (!voting) {
    html += '<h2>Обсуждение · <span id="clock"></span></h2>';
    if (round < labels.length) {
      html +=
        '<p>Раскрываем · ' +
        escapeHTML(labels[round]) +
        ' · ' +
        escapeHTML(ruleFor(labels[round])) +
        '</p>';
      if (active && !opened[fm.uid])
        html +=
          '<button id="reveal" class="btn-primary">Раскрыть · ' + escapeHTML(hand[round]) + '</button>';
    } else html += '<p>Свободное обсуждение</p>';
    if (active)
      for (const [action, title] of Object.entries(actions)) {
        if (!room.played?.[action]?.[fm.uid])
          html +=
            '<button class="btn-ghost" data-action="' +
            escapeHTML(action).replaceAll('"', '&quot;') +
            '">' +
            escapeHTML(title) +
            ' · ' +
            escapeHTML(specials[action]) +
            '</button>';
      }
    html += '<p>Обсудите в чате, кто нужен убежищу. Спецдействия выполняйте по договорённости.</p>';
    if (host()) html += '<button id="advance" class="btn-ghost">Начать голосование</button>';
  } else {
    html += '<h2>Кого исключить?</h2><p>Голосов ' + voted + ' / ' + eligible.length + '</p>';
    if (votes[fm.uid]) html += '<b>Ваш выбор · ' + name(votes[fm.uid]) + '</b>';
    if (host())
      html +=
        '<button id="advance" class="btn-primary" ' +
        (voted < eligible.length ? 'disabled' : '') +
        '>Подвести итоги</button>';
  }
  html +=
    '</section><details class="card"><summary>Мои карты · только для меня</summary>' +
    labels
      .map(
        (label, i) =>
          '<p>' +
          escapeHTML(label) +
          ' · ' +
          escapeHTML(hand[i]) +
          ' <b>' +
          skills(label, hand[i]).join(' · ') +
          '</b></p>',
      )
      .join('') +
    '</details>';
  for (const id of Object.keys(room.players)) {
    const out = !alive.includes(id);
    html +=
      '<article class="card player ' +
      (out ? 'out' : '') +
      '"><b>' +
      name(id) +
      (out ? ' · исключён' : '') +
      '</b>';
    labels.forEach((label, i) => {
      const card = room.open?.['r' + i]?.[id];
      if (card)
        html +=
          '<p>' +
          escapeHTML(label) +
          ' · ' +
          escapeHTML(card) +
          ' <b>' +
          skills(label, card).join(' · ') +
          '</b></p>';
    });
    for (const [action, title] of Object.entries(actions)) {
      const played = room.played?.[action]?.[id];
      if (played)
        html += '<p class="highlight">' + escapeHTML(title) + ' · ' + escapeHTML(played) + '</p>';
    }
    if (voting && eligible.includes(fm.uid) && !out && id !== fm.uid && !votes[fm.uid])
      html += '<button class="btn-danger" data-vote="' + id + '">Исключить · ' + name(id) + '</button>';
    html += '</article>';
  }
  content.innerHTML = html;
  content.querySelectorAll('[data-action]').forEach((button) => {
    const action = button.dataset.action;
    button.onclick = () =>
      run(() => fm.base.child('board/played/' + action + '/' + fm.uid).set(specials[action]));
  });
  if ($('reveal')) $('reveal').onclick = () => run(() => fm.submit('open', round, hand[round]));
  if ($('advance')) $('advance').onclick = () => run(() => fm.advance(value.step));
  content.querySelectorAll('[data-vote]').forEach((button) => {
    button.onclick = () => run(() => fm.submit('votes', round, button.dataset.vote));
  });
  if (!voting) {
    const tick = (n) => ($('clock').textContent = n ? timerController.formatTime(n) : 'время вышло');
    tick(Math.max(0, seconds - Math.floor((Date.now() - room.started) / 1000)));
    timerController.start({ duration: seconds, phaseStartedAt: room.started, onTick: tick });
  }
}

$('chat').onsubmit = (e) => {
  e.preventDefault();
  const text = $('message').value.trim();
  if (!text) return;
  $('message').value = '';
  run(() => fm.base.child('chat').push({ uid: fm.uid, text }));
};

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
    '<details><summary>Как выжить и выполнить цель</summary><p>На каждые четыре места с округлением вверх нужна одна единица каждого ресурса. Для выживания обеспечьте хотя бы две трети общей потребности. Излишки одного ресурса не заменяют другой. Для цели нужны все указанные ресурсы в полном объёме. Их можно использовать и для выживания, и для цели.</p><p>В финале карты экипажа автоматически откроются для подсчёта. Карты выбывших не учитываются.</p>' +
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
  const crew = alive.map((id) => ({ name: room.players[id], cards: room.crew[id] }));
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
            .map((l, i) => '<p>' + escapeHTML(l) + ' · ' + escapeHTML(p.cards['c' + i]) + '</p>')
            .join(''),
      )
      .join('') +
    '</details>' +
    '<details><summary>Как бы мы справились с другими катастрофами?</summary>' +
    others.map(outcome).join('') +
    '</details>';
}
