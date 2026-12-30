// Portraits use only revealed information. Unknown attributes never reach the SVG.
function portrait(id, labels, row) {
  const read = (re) => row['c' + labels.findIndex((l) => re.test(l))]?.[0];
  const sex = read(/^(Пол|Гендер)$/i),
    age = read(/^Возраст$/i);
  const years = Number(age?.match(/\d+/)?.[0]);
  const seed = [...id].reduce((n, c) => n + c.charCodeAt(0), 0);
  const coat = ['#67dbc4', '#ffc669', '#ee9588', '#8cc8ff', '#b8a4ff'][seed % 5];
  const senior = years >= 55,
    adult = years >= 35;
  const hair = senior ? '#d8dedf' : adult ? '#65514c' : ['#302432', '#492e25', '#874932'][seed % 3];
  const face = ['#efa876', '#ffd1a0', '#bc775a', '#e19471'][seed % 4];
  const woman = /жен/i.test(sex),
    man = /муж/i.test(sex);
  const label = [sex, age].filter(Boolean).join(' · ') || 'Личность скрыта';
  return `<svg class="avatar" viewBox="0 0 96 108" role="img"><title>${escapeHTML(label)}</title>
    <rect width="96" height="108" rx="10" fill="#192633"/>
    <circle cx="48" cy="50" r="40" fill="${coat}" opacity=".21"/>
    <path d="M8 108V94Q10 80 37 76H59Q86 80 88 94V108" fill="${coat}"/>
    <path d="M31 78L48 94 65 78M48 94V108" fill="none" stroke="#1b2b35" stroke-width="4"/>
    ${
      !sex && !age
        ? '<path fill="#0c151d" d="M17 76V41a31 31 0 0 1 62 0v35L48 87z"/><text x="48" y="61" fill="white" text-anchor="middle" font-size="40">?</text>'
        : `
    ${woman ? '<path d="M18 78L21 37Q22 9 48 10Q75 10 76 37L80 78Z" fill="' + hair + '"/>' : ''}
    <rect x="39" y="63" width="18" height="21" rx="6" fill="${face}"/>
    <rect x="26" y="18" width="44" height="56" rx="${man ? 16 : 21}" fill="${face}"/>
    <path d="${woman ? 'M22 51Q12 9 48 9Q82 9 74 52Q64 41 59 24Q43 39 22 40Z' : man ? 'M24 43L23 24L33 13L46 15L66 10L73 27L71 43L63 30H35Z' : 'M21 39V24Q48 -3 75 24V39Z'}" fill="${hair}"/>
    <path d="M34 42h7M55 42h7" stroke="${hair}" stroke-width="3" stroke-linecap="round"/>
    <path d="M38 48v3M58 48v3M43 62q5 3 10 0" fill="none" stroke="#252330" stroke-width="3" stroke-linecap="round"/>
    ${adult ? '<path d="M31 55h7M58 55h7M41 36h14" stroke="#945a42" stroke-width="1.2"/>' : ''}
    ${senior ? '<g stroke="#293342" stroke-width="2" fill="none"><circle cx="37" cy="50" r="8"/><circle cx="59" cy="50" r="8"/><path d="M45 49h6"/></g>' : ''}
    ${age ? '<rect x="55" y="84" width="38" height="20" rx="5" fill="#101620"/><text fill="white" x="74" y="99" text-anchor="middle" font-size="14">' + (years || '∞') + '</text>' : ''}`
    }
    </svg>`;
}

function tile(label, items, index) {
  const list = items?.length ? items : items ? ['Багаж утрачен'] : ['Закрыто'];
  const tags = items ? [...new Set(items.flatMap((item) => skills(label, item)))] : [];
  return `<div class="tile tone-${index % 9} ${items ? '' : 'sealed'}"><strong>${escapeHTML(label)}</strong><span>${list.map(escapeHTML).join('<br>')}</span><small>${tags.join(' · ')}</small></div>`;
}

function worldCards(settings) {
  const box = (label, text, tone) =>
    '<section class="environment ' +
    tone +
    '"><strong>' +
    label +
    '</strong><p>' +
    escapeHTML(text) +
    '</p></section>';
  return (
    '<div class="environment-grid">' +
    (settings.bunkers || []).map((t) => box('Убежище', t, 'shelter')).join('') +
    (settings.facilities || []).map((t) => box('Карта бункера · +1', t, 'resource')).join('') +
    (settings.threats || []).map((t) => box('Угроза · −1', t, 'threat')).join('') +
    '</div>'
  );
}

function choiceMenu(room, state, alive, uid, hand, specials) {
  const { labels } = room.settings;
  const own = state.rows[uid];
  const hidden = labels.flatMap((label, i) =>
    own['c' + i]
      ? []
      : ['<option value="c' + i + '">' + escapeHTML(label + ' · ' + hand[i]) + '</option>'],
  );
  let html = hidden.length
    ? '<p>Выберите одну закрытую характеристику.</p>'
    : '<p>Все характеристики открыты. Ведущий может передать ход дальше.</p>';
  if (hidden.length)
    html +=
      '<div class="pick"><select id="choice" aria-label="Что открыть">' +
      hidden.join('') +
      '</select><button class="btn-primary" id="reveal">Открыть</button></div>';
  if (!room.settings.schedule) html += powerMenu(room, state, alive, uid, specials);
  return html;
}

function powerMenu(room, state, alive, uid, specials) {
  const { labels } = room.settings;
  let html = '';
  for (const [key, value] of Object.entries(specials)) {
    if (state.used[uid].has(key)) continue;
    const { type, title, description } = actionInfo(value);
    const bag = 'c' + labels.indexOf('Багаж');
    const targets =
      type === 'steal'
        ? alive
            .filter((id) => id !== uid && state.rows[id][bag]?.length !== 0)
            .map((id) => new Option(room.players[id], id).outerHTML)
        : labels.flatMap((label, i) =>
            type === 'reveal' && alive.every((id) => state.rows[id]['c' + i])
              ? []
              : [new Option(label, 'c' + i).outerHTML],
          );
    if (!targets.length) continue;
    html +=
      '<div class="power"><b>' +
      escapeHTML(title) +
      '</b><p>' +
      description +
      '. ' +
      (type === 'steal'
        ? 'Багаж обоих участников станет виден.'
        : 'Карты этой категории станут видны всем.') +
      '</p><div class="pick"><select aria-label="Цель действия">' +
      targets.join('') +
      '</select><button class="btn-primary" data-action="' +
      key +
      '">Применить</button></div></div>';
  }
  return html;
}
