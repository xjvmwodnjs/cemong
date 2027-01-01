/* 동료 탭의 왼쪽: 찾기, 동료 목록, 대화 목록. 동료가 몇 명이든 별명·맡은 일·초성으로 바로 찾는다 */
(function (root) {
  'use strict';
  const { el, icon } = root.CEmongUI;
  const L = root.CEmongLedger;
  const R = root.CEmongRooms;
  const P = root.CEmongPeers;
  const { S } = P;
  let tab = ''; // 'people' | 'chats'. 처음에는 읽을 것이 있는지 보고 정한다
  let word = '';
  let nodes = null;

  const two = (n) => String(n).padStart(2, '0');
  function whenOf(iso) { const d = new Date(iso); const day = L.keyOf(d); return day === L.today() ? `${two(d.getHours())}:${two(d.getMinutes())}` : L.daysTo(day) === -1 ? '어제' : L.monthDay(day); }

  // 한 줄. { id, face, name, line, when, n, tag, run }
  function row(it) {
    const on = it.id === S.at;
    return el('button', { type: 'button', className: `pk-row${on ? ' is-on' : ''}`, dataset: { id: it.key || it.id }, 'aria-current': on ? 'true' : undefined, onClick: it.run },
      it.face, el('span', { className: 'pk-row-main' }, el('span', { className: 'pk-name' }, el('b', { text: it.name }), it.tag), it.line ? el('span', { className: 'pk-line', text: it.line }) : null),
      it.when || it.n ? el('span', { className: 'pk-row-end' }, it.when ? el('span', { text: it.when }) : null, it.n ? el('span', { className: 'tab-count', text: String(it.n), 'aria-label': `새 소식 ${it.n}개` }) : null) : null);
  }
  const label = (text) => el('h3', { className: 'pk-label', text });
  const none = (text) => el('p', { className: 'pk-none', text });
  const personRow = (p) => row({ id: p.id, face: P.face(p), name: P.nameOf(p), line: p.changed ? '확인 번호가 바뀌었어. 눌러서 확인해 줘' : R.lineOf(p),
    tag: (p.role || p.where) && p.notes.length ? el('span', { className: 'pk-tag', text: p.notes[0].title }) : null, run: () => P.go(p.id) });
  const roomRow = (r, event) => row({ id: r.id, key: `room-${r.id}`, face: P.face({ ...(r.person || r), all: r.all }), name: r.person ? P.nameOf(r.person) : r.alias, n: event ? 0 : r.unread, when: whenOf((event || r.last).at),
    line: event ? (event.rec || event.g).q : R.lastText(r), run: () => { if (event) S.goal = { id: event.id }; P.go(r.id); } });
  const allRow = (text, draft) => row({ id: R.ALL, face: P.face({ all: true }), name: text, line: '아는 CE몽만 답해. 모르는 사람은 귀찮게 하지 않아', run: () => P.go(R.ALL, draft ? { draft } : {}) });

  function peopleRows() {
    const { status, people, role, team } = S.data;
    const asks = P.allow.asks();
    const near = people.filter((p) => p.near); // 조직을 나눈 팀이면 나와 같은 조직 사람을 먼저 보인다
    const groups = near.length && near.length < people.length ? [[`우리 ${team.home.kind} ${near.length}명`, near], [`다른 동료 ${people.length - near.length}명`, people.filter((p) => !p.near)]] : [[`동료 ${people.length}명`, people]];
    return [row({ id: 'me', face: P.face({ id: 'me', alias: status.alias, look: status.look }), name: status.alias || '나', tag: el('span', { className: 'pk-tag is-me', text: '나' }), n: asks, line: asks ? `보여도 되는지 물어볼 자료가 ${asks}개 있어` : role || '맡은 일을 적어 두면 동료가 찾기 쉬워', run: () => P.go('me') }),
      people.length ? allRow('모두에게 물어보기') : null, ...(people.length ? groups.flatMap(([text, list]) => [label(text), ...list.map(personRow)]) : [label('동료 0명'), none('아직 동료 기능을 켠 사람이 없어.')])];
  }
  const chatRows = () => (S.rooms.length ? S.rooms.map((r) => roomRow(r)) : [none('아직 나눈 이야기가 없어. 동료를 눌러서 물어봐. 묻고 답한 것은 내 PC에만 30일 동안 남아.')]);
  function foundRows() {
    const [people, talks] = [R.findPeople(S.data.people, word), R.findTalks(S.rooms, word)];
    return [people.length ? label(`동료 ${people.length}명`) : null, ...people.map(personRow), talks.length ? label('나눈 이야기') : null, ...talks.map((t) => roomRow(t.room, t.event)),
      people.length || talks.length ? null : none(`"${word}"에 맞는 동료가 없어.`), S.data.people.length ? label('누가 아는지 모르겠으면') : null, S.data.people.length ? allRow(`"${word.slice(0, 20)}" 모두에게 물어보기`, word) : null];
  }

  function make() {
    const input = el('input', { type: 'search', className: 'input pk-find', placeholder: S.data?.team ? '별명, 맡은 일, 파트로 찾기' : '별명이나 맡은 일로 찾기', 'aria-label': '동료 찾기', maxlength: '40', autocomplete: 'off' });
    input.value = word;
    const list = el('div', { className: 'pk-list', role: 'group' });
    const pick = (name) => { tab = name; paint(); };
    const tabs = Object.fromEntries([['people', '동료'], ['chats', '대화']].map(([name, text]) => [name, el('button', { type: 'button', className: 'pk-tab', onClick: () => pick(name) }, text)]));
    const bar = el('div', { className: 'pk-tabs', role: 'group', 'aria-label': '목록 고르기' }, tabs.people, tabs.chats);
    const rows = () => [...list.querySelectorAll('.pk-row')];
    input.addEventListener('input', () => { word = input.value.trim(); list.scrollTop = 0; paint(); });
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter' || e.key === 'ArrowDown') { const first = rows()[0]; if (!first || (e.key === 'Enter' && !word)) return; e.preventDefault(); if (e.key === 'Enter') first.click(); else first.focus(); }
      if (e.key === 'Escape' && word) { e.stopPropagation(); word = input.value = ''; paint(); }
    });
    list.addEventListener('keydown', (e) => {
      const at = rows().indexOf(document.activeElement);
      if (at < 0 || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      (rows()[at + (e.key === 'ArrowDown' ? 1 : -1)] || input).focus();
    });
    nodes = { input, list, tabs, bar };
    return el('aside', { className: 'pk-side', 'aria-label': '동료와 대화' }, el('div', { className: 'pk-search' }, icon('search', 15), input), bar, list);
  }
  function paint() {
    const unread = S.rooms.reduce((n, r) => n + r.unread, 0);
    tab ||= unread ? 'chats' : 'people';
    for (const [name, b] of Object.entries(nodes.tabs)) { b.classList.toggle('is-on', name === tab); b.setAttribute('aria-pressed', String(name === tab)); }
    nodes.tabs.chats.replaceChildren('대화', ...(unread ? [el('span', { className: 'tab-count', text: String(unread), 'aria-label': `새 소식 ${unread}개` })] : []));
    nodes.bar.classList.toggle('hidden', Boolean(word));
    const [top, held] = [nodes.list.scrollTop, nodes.list.contains(document.activeElement) ? document.activeElement.dataset.id : ''];
    nodes.list.replaceChildren(...(word ? foundRows() : tab === 'chats' ? chatRows() : peopleRows()).filter(Boolean));
    nodes.list.scrollTop = top; // 소식이 와서 다시 그려도 보던 자리와 고른 줄은 그대로
    if (held) [...nodes.list.querySelectorAll('.pk-row')].find((b) => b.dataset.id === held)?.focus();
  }
  P.list = { make, paint };
})(window);
