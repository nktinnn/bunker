const $ = (id) => document.getElementById(id);
let decks = [],
  draft,
  current,
  previous,
  dirty;
const storageKey = 'bunker.decks.v1';

const builtins = ['cards', 'archive', 'sector-13'];
async function loadDecks() {
  decks = await Promise.all(
    builtins.map(async (file) =>
      validateDeck(await (await fetch('./data/cards/' + file + '.json?v=4')).json()),
    ),
  );
  try {
    decks.push(...JSON.parse(localStorage.getItem(storageKey) || '[]').map(validateDeck));
  } catch {
    showToast('Не удалось открыть сохранённые колоды');
  }
  options($('deck'), decks, 0);
}

function options(select, items, index) {
  select.replaceChildren(...items.map((item, i) => new Option(item.name, String(i))));
  select.selectedIndex = index;
}

function editDecks() {
  previous = document.querySelector('.screen.active').id;
  showScreen('screen-editor');
  edit(Number($('deck').value));
}

function edit(index, source = decks[index]) {
  current = index;
  draft = structuredClone(source);
  dirty = index < 0;
  options($('library'), decks, index);
  $('delete').disabled = index < builtins.length;
  $('deck-name').value = draft.name;
  $('save').textContent = index >= 0 && index < builtins.length ? 'Сохранить как копию' : 'Сохранить';
  category(0);
}

function category(index) {
  options($('categories'), draft.categories, index);
  const c = draft.categories[index],
    panel = $('category');
  panel.replaceChildren();
  if (!c) return;
  panel.innerHTML = `<label>Название категории<input id="cat-name" maxlength="500"></label>
    <div class="row"><label><input id="enabled" type="checkbox"> В игре</label>
    <select aria-label="Назначение" id="kind"><option value="trait">Карта игрока</option>
    <option value="action">Спецдействие</option><option value="disaster">Катастрофа</option><option value="bunker">Убежище</option><option value="threat">Угроза</option><option value="facility">Карта бункера</option></select>
    <button class="btn-danger" id="remove-cat">Удалить категорию</button></div>
    <label id="mandatory"><input id="required" type="checkbox"> Обязательно раскрыть до свободных ходов</label>
    <p id="category-rule"></p><p>Для ручного выбора ресурсов добавьте в конец карты, например, [Вода, Ремонт]. Возможные ресурсы — Пища, Вода, Энергия, Медицина, Ремонт, Связь, Разведка, Организация. Без скобок действуют ключевые слова.</p>
    <p>Вес 0 исключает карту. При весе 2 шанс на первом вытягивании вдвое выше, чем при 1. Карты выбираются без повторов до исчерпания набора.</p>
    <div class="edit-line"><span>Текст карты</span><span>Вес</span></div>
    <div class="stack" id="lines"></div><button class="btn-ghost" id="add-card">+ Карта</button>`;
  $('category-rule').textContent = ruleFor(c.name);
  $('cat-name').value = c.name;
  $('cat-name').oninput = (e) => {
    c.name = e.target.value;
    $('categories').options[index].text = c.name;
  };
  $('enabled').checked = c.enabled;
  $('enabled').onchange = (e) => (c.enabled = e.target.checked);
  $('kind').value = c.kind;
  $('mandatory').hidden = c.kind !== 'trait';
  $('required').checked = c.required ?? ['Профессия', 'Пол', 'Гендер', 'Возраст'].includes(c.name);
  $('required').onchange = (e) => (c.required = e.target.checked);
  $('kind').onchange = (e) => {
    c.kind = e.target.value;
    category(index);
  };
  $('remove-cat').onclick = () => {
    if (!confirm('Удалить категорию вместе с картами?')) return;
    draft.categories.splice(index, 1);
    dirty = true;
    category(0);
  };
  function line(card) {
    const row = document.createElement('div');
    row.className = 'edit-line';
    row.innerHTML =
      '<input aria-label="Текст карты" maxlength="500"><input type="number" min="0" step="any" aria-label="Вес"><button aria-label="Удалить карту" class="btn-danger">×</button>';
    const [input, weight, remove] = row.children;
    input.value = card.text;
    weight.value = card.weight;
    input.oninput = () => (card.text = input.value);
    weight.oninput = () => (card.weight = weight.valueAsNumber);
    remove.onclick = () => {
      c.cards.splice(c.cards.indexOf(card), 1);
      row.remove();
      dirty = true;
    };
    if (c.kind === 'action') {
      const effect = document.createElement('select');
      effect.setAttribute('aria-label', 'Эффект карты');
      effect.innerHTML =
        '<option value="reveal">Открыть категорию у всех</option><option value="shuffle">Перемешать категорию</option><option value="steal">Украсть багаж</option>';
      effect.value = card.effect || 'reveal';
      effect.onchange = () => (card.effect = effect.value);
      row.append(effect);
    }
    $('lines').append(row);
    return input;
  }
  c.cards.forEach(line);
  $('add-card').onclick = () => {
    const card = { text: '', weight: 1 };
    c.cards.push(card);
    dirty = true;
    line(card).focus();
  };
}

function persist(next, index) {
  localStorage.setItem(storageKey, JSON.stringify(next.slice(builtins.length)));
  decks = next;
  options($('deck'), decks, index);
  edit(index);
}

function discard() {
  return !dirty || confirm('Отменить несохранённые изменения?');
}
$('screen-editor').oninput = (e) => {
  if (!['library', 'categories', 'import'].includes(e.target.id)) dirty = true;
};
$('deck-name').oninput = (e) => (draft.name = e.target.value);
$('library').onchange = (e) => (discard() ? edit(+e.target.value) : (e.target.selectedIndex = current));
$('categories').onchange = (e) => category(+e.target.value);
$('copy').onclick = () => edit(-1, { ...draft, name: draft.name + ' · копия' });
$('blank').onclick = () => {
  if (discard()) edit(-1, { name: 'Новая колода', categories: [] });
};
$('add-category').onclick = () => {
  dirty = true;
  category(
    draft.categories.push({ name: 'Новая категория', kind: 'trait', enabled: true, cards: [] }) - 1,
  );
};
$('save').onclick = () =>
  run(() => {
    const next = decks.slice(),
      index = current < builtins.length ? decks.length : current;
    next[index] = validateDeck(draft);
    persist(next, index);
    showToast('Колода сохранена');
  });
$('delete').onclick = () =>
  run(() => {
    if (current >= builtins.length && confirm('Удалить колоду?'))
      persist(
        decks.filter((_, i) => i !== current),
        0,
      );
  });
$('back').onclick = () => {
  if (!discard()) return;
  showScreen(previous);
  if (previous === 'screen-lobby') lobby();
};
$('export').onclick = () =>
  run(() => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(validateDeck(draft), null, 2)], { type: 'application/json' }),
    );
    a.download = 'bunker.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
$('import').onchange = (e) =>
  run(async () => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file && discard()) edit(-1, validateDeck(JSON.parse(await file.text())));
  });
