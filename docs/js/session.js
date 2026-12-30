// Only summaries of finished games live here. No hands or Firebase reads.
const journalKey = 'bunker.history.v1';
function loadJournal() {
  try {
    const list = JSON.parse(localStorage.getItem(journalKey) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function showJournal() {
  const list = loadJournal();
  const totals = list.reduce(
    (n, g) => [n[0] + Number(g.survived), n[1] + Number(g.out), n[2] + Number(g.goal)],
    [0, 0, 0],
  );
  $('history-list').textContent = list.length
    ? 'Игр ' +
      list.length +
      ' · Выжили ' +
      totals[0] +
      ' · Вас изгнали ' +
      totals[1] +
      ' · Целей выполнено ' +
      totals[2]
    : 'Здесь появятся последние 30 завершённых партий.';
  for (const g of list) {
    const row = document.createElement('p');
    row.textContent = [
      new Date(g.time).toLocaleString('ru-RU'),
      g.deck,
      g.scenario,
      g.out ? 'Изгнание' : 'В бункере',
      g.survived ? 'Выжили' : 'Погибли',
      g.goal ? 'Цель выполнена' : 'Цель не выполнена',
    ].join(' · ');
    $('history-list').append(row);
  }
  $('clear-history').hidden = !list.length;
}
function recordGame(world, alive, crew, exiles, wild, scenario) {
  if (!room.ended) return;
  const list = loadJournal(),
    id = code + '-' + room.ended;
  if (list.some((g) => g.id === id)) return;
  const out = !alive.includes(fm.uid);
  const inside = assess(world, crew, scenario);
  const survived = out ? !!exiles.length && assess(wild, exiles, scenario).survived : inside.survived;
  list.unshift({
    id,
    out,
    survived,
    goal: inside.completed,
    scenario: scenario.title,
    deck: world.deck,
    time: room.ended,
  });
  try {
    localStorage.setItem(journalKey, JSON.stringify(list.slice(0, 30)));
  } catch {
    showToast('Не удалось сохранить историю на устройстве');
  }
}
function transferPanel() {
  if (!room.control) return '';
  const connected = Object.keys(room.players).filter((id) => room.online?.[id] && id !== fm.uid);
  const status =
    '<p>Ведущий · ' +
    escapeHTML(room.players[room.host]) +
    (room.online?.[room.host]
      ? ''
      : ' · нет связи. Ждём возвращения 3 минуты.' +
        (room.gone?.[room.host]
          ? ' Смена ведущего в ' +
            new Date(room.gone[room.host] + hostGraceMs).toLocaleTimeString('ru-RU')
          : '')) +
    '</p>';
  if (!host() || !connected.length) return status;
  return (
    status +
    '<details><summary>Передать ведение</summary><div class="pick"><select id="successor" aria-label="Новый ведущий">' +
    connected.map((id) => new Option(room.players[id], id).outerHTML).join('') +
    '</select><button class="btn-ghost" id="transfer">Передать</button></div></details>'
  );
}
function bindTransfer(parent) {
  const button = parent.querySelector('#transfer');
  if (button)
    button.onclick = () => {
      const id = parent.querySelector('#successor').value;
      if (confirm('Передать управление игроку ' + room.players[id] + '?'))
        run(() => fm.updateBallot({ host: id }));
    };
}
function hostCommands(turn, rows, key, day, voting) {
  if (!host() || !room.settings.firstHost) return '';
  if (voting) return '<button id="partial" class="btn-ghost">Завершить по полученным голосам</button>';
  if (!turn) return '';
  let html = '';
  if (!room.settings.research || room.picks?.[key]) {
    const choices = room.settings.labels.flatMap((label, i) => {
      const cat = 'c' + i;
      if (turn.must === 'free' ? rows[turn.uid][cat] : turn.must !== cat) return [];
      return [new Option(label, cat).outerHTML];
    });
    html +=
      '<div class="pick"><select id="skip-category" aria-label="Открыть при пропуске">' +
      (choices.join('') || '<option value="pass">Всё открыто</option>') +
      '</select><button class="btn-ghost" id="skip-turn">Пропустить ход · ' +
      escapeHTML(room.players[turn.uid]) +
      '</button></div>';
  }
  return (
    html +
    '<button class="btn-ghost" id="cut">' +
    (room.settings.schedule[day] ? 'Начать голосование досрочно' : 'Завершить раунд досрочно') +
    '</button>'
  );
}
function bindCommands(turn) {
  if ($('skip-turn'))
    $('skip-turn').onclick = () => {
      const menu = $('skip-category');
      const key = menu.value;
      if (
        confirm(
          'Пропустить ход игрока ' +
            room.players[turn.uid] +
            '? ' +
            (key === 'pass' ? '' : 'Все увидят карту «' + menu.selectedOptions[0].text + '».'),
        )
      )
        run(() => fm.skip(turn, key));
    };
  if ($('cut'))
    $('cut').onclick = () => {
      if (confirm('Завершить оставшиеся ходы без раскрытия карт?')) run(() => fm.advance(room, true));
    };
  if ($('partial'))
    $('partial').onclick = () => {
      if (confirm('Завершить голосование сейчас? Учитываются только поданные голоса.'))
        run(() => fm.advance(room, true));
    };
}
// The host retrieves only committed public reveals. Firebase checks the
// turn or special action first, and validates every value against its slot.
let resolving = false;
async function publishReveals(state) {
  if (resolving || !host() || !state.pending.length) return;
  resolving = true;
  const snapshot = room;
  try {
    const releases = {};
    for (const { id, cat } of state.pending) {
      if (!room.releases?.[id]?.[cat])
        releases['releases/' + id + '/' + cat] = state.sources[id + '/' + cat];
    }
    if (Object.keys(releases).length) await fm.board.update(releases);
    const shown = {};
    await Promise.all(
      state.pending.map(async ({ id, cat }) => {
        shown['shown/' + id + '/' + cat] = await fm.pick(cat, snapshot.count, id);
      }),
    );
    if (host() && room.match === snapshot.match) await fm.board.update(shown);
  } finally {
    resolving = false;
  }
  if (host() && room.step != null && !room.ended && tableState(room).pending.length) render(room);
}
