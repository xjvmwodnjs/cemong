/* 기록 목록: 날짜별로 묶고, 답은 원래 기록 아래에 단다. 한 기록에서 할 수 있는 일도 여기서 한다 */
(function (root) {
  'use strict';
  const { el, formatTime } = root.CEmongUI;
  const L = root.CEmongLedger;
  const FROM = { mail: '메일에서', chat: '대화에서', file: '파일에서', text: '붙여넣은 글에서', event: '일정에서', issue: '이슈에서' };
  const flat = (v) => String(v || '').replace(/\s+/g, ' ').trim();

  // 첫 줄이 곧 제목인 기록은 같은 말을 두 번 보여 주지 않는다.
  function split(r) {
    const [first = '', ...rest] = String(r.text || '').split('\n');
    return flat(first).startsWith(r.title) ? { title: flat(first), body: rest.join('\n').trim() } : { title: r.title, body: String(r.text || '').trim() };
  }
  async function run(r, said, done, state) {
    if (!r.ok) { L.act('error'); L.toast(L.failed(r), 'error'); return; }
    if (state) L.act(state, 3000);
    L.toast(r.waiting ? r.note || '적어 뒀어. 연결되면 보낼게.' : said, r.waiting ? 'warn' : undefined);
    done();
  }
  L.setDone = (r, isDone, done) => L.api.set(r.id, { status: isDone ? 'done' : 'open' }).then((x) => run(x, isDone ? '하나 끝냈다! 잘했어.' : '다시 열어 뒀어.', done, isDone ? 'cheer' : ''));

  function more(r, project, done, anchor) {
    L.menu(anchor, [
      r.mine && { label: '고치기', run: () => L.editRecord(r, done) },
      r.mine && { label: '지우기', name: 'trash', danger: true, run: async () => {
        if (await L.ask({ title: '이 기록을 지울까?', text: '팀 저장소의 내 파일에서도 내용이 지워지고, 되돌릴 수 없어.', yes: '지울래', danger: true })) run(await L.api.erase(r.id), '지웠어. 저장소에서도 사라졌어.', done);
      } },
      !r.mine && { label: '개인정보가 보여', name: 'alert', danger: true, run: async () => {
        if (await L.ask({ title: '개인정보가 보이는 기록이야?', text: '바로 모두에게 안 보이게 가리고, 쓴 사람에게 고쳐 달라고 알려 줄게. 누가 알렸는지는 말하지 않아.', yes: '가려 줘' })) run(await L.api.report(r.id), '가렸어. 알려 줘서 고마워!', done, 'nod');
      } },
      { label: '글 복사', name: 'copy', run: async () => { const { title, body } = split(r); const x = await root.cemong.app.copy(body ? `${title}\n${body}` : title); L.toast(x.ok ? '복사했어.' : L.failed(x), x.ok ? undefined : 'error'); } }
    ]);
  }

  function item(r, { project, done, replies = [], where = '' }) {
    const { title, body } = split(r);
    const track = L.KINDS[r.kind]?.track;
    const open = track && r.status !== 'done';
    const late = open && r.due && L.daysTo(r.due) <= 0;
    const long = body.length > 420 || body.split('\n').length > 7;
    const text = body ? el('p', { className: `rec-text${long ? ' is-short' : ''}` }, L.masked(body)) : null;
    const foot = el('div', { className: 'rec-foot' },
      el('span', { className: 'rec-by', text: [r.mine ? `${r.by} (나)` : r.by, formatTime(r.createdAt), FROM[r.from], r.edited ? '고침' : ''].filter(Boolean).join(' · ') }), r.tags.map((t) => el('span', { className: 'rec-tag', text: `#${t}` })),
      el('span', { className: 'rec-acts' },
        r.thanks ? el('span', { className: 'rec-thanks', title: '고맙다는 표시', text: `고마움 ${r.thanks}` }) : null,
        !r.mine && !r.thanked ? L.button('고마워', async () => run(await L.api.thank(r.id), '고마움을 전했어!', done, 'heart'), { cls: 'btn btn-ghost btn-sm' }) : null,
        L.button('답', () => L.replyTo(r, project, done), { cls: 'btn btn-ghost btn-sm' }),
        track ? L.button(open ? '끝냈어' : '다시 열기', () => L.setDone(r, open, done), { cls: `btn btn-sm${open ? '' : ' btn-ghost'}`, name: open ? 'check' : undefined }) : null,
        L.button('⋯', (_e, b) => more(r, project, done, b), { cls: 'btn btn-ghost btn-sm rec-more', title: '더 보기' })));
    return el('li', { className: `rec${track && !open ? ' is-done' : ''}`, dataset: { id: r.id }, tabindex: -1 },
      el('div', { className: 'rec-top' }, L.kindBadge(r.kind), el('span', { className: 'rec-title' }, L.masked(title)), where ? el('span', { className: 'rec-where', text: where }) : null,
        open && r.due ? el('span', { className: `due${late ? ' is-late' : ''}`, text: `${L.monthDay(r.due)} · ${L.dday(r.due)}` }) : null, track && !open ? el('span', { className: 'due is-done', text: '끝' }) : null),
      text, long ? L.button('더 보기', (_e, b) => { b.textContent = text.classList.toggle('is-short') ? '더 보기' : '접기'; }, { cls: 'linkish' }) : null, foot,
      replies.length ? el('ul', { className: 'rec-replies' }, replies.map((x) => item(x, { project, done }))) : null);
  }

  // 날짜별 목록. 답은 원래 기록이 보일 때만 그 아래로 옮긴다.
  L.timeline = function timeline(records, { project, done }) {
    const ids = new Set(records.map((r) => r.id));
    const kids = new Map();
    for (const r of records) if (r.reply && ids.has(r.reply)) kids.set(r.reply, [r, ...(kids.get(r.reply) || [])]);
    const deep = (r) => (kids.get(r.id) || []).flatMap((x) => [x, ...deep(x)]);
    const days = new Map();
    for (const r of records) if (!r.reply || !ids.has(r.reply)) days.set(r.day, [...(days.get(r.day) || []), r]);
    return [...days].map(([day, list]) => el('section', { className: 'day' }, el('h4', { className: 'day-label', text: L.dayLabel(day) }), el('ul', { className: 'recs' }, list.map((r) => item(r, { project, done, replies: deep(r) })))));
  };
  L.recordItem = item;
  L.runRecord = run;
})(window);
