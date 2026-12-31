/* 마일스톤 길: 캐릭터가 지금 어디쯤 왔는지 걸어서 보여 준다. 누르면 끝냈다고 하거나 날짜를 바꾼다 */
(function (root) {
  'use strict';
  const { el, SVG_NS: SVG, createMascotController } = root.CEmongUI;
  const L = root.CEmongLedger;
  const PET = 56;
  const TOP = 74; // 길의 가운데 높이
  let last = { id: '', at: 0 }; // 같은 과제를 다시 그릴 때는 있던 곳에서 걸어간다

  // 지금 서 있는 곳(점 사이의 소수)과 표정. 늦었으면 그 일정 바로 앞에서 기다린다.
  function whereNow(points) {
    const k = points.findIndex((p, i) => i > 0 && !p.done);
    if (k < 0) return { at: points.length - 1, state: 'cheer', text: '다 왔다!' };
    const left = L.daysTo(points[k].day);
    if (left < 0) return { at: k - 0.2, state: 'ask', text: `${-left}일 지났어. 끝났으면 알려 줘` };
    const from = Date.parse(points[k - 1].day);
    const total = Date.parse(points[k].day) - from;
    const f = total > 0 ? (Date.parse(L.today()) - from) / total : 0.8;
    return { at: k - 1 + Math.min(0.8, Math.max(0.2, f)), state: left <= 3 ? 'focus' : 'hum', text: left ? `다음 일정까지 ${left}일` : '오늘이 그날이야!' };
  }

  L.road = function road({ project, steps, records, due }, done) {
    if (!steps.length) return null;
    const points = [{ title: '시작', day: L.keyOf(new Date(project.createdAt)), done: true, start: true }, ...steps.map((s) => ({ ...s, day: s.done ? s.doneDay || s.due : s.due }))];
    const now = whereNow(points);
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'road-line'); svg.setAttribute('aria-hidden', 'true');
    const [base, walked] = ['road-base', 'road-walked'].map((name) => { const p = document.createElementNS(SVG, 'path'); p.setAttribute('class', name); svg.appendChild(p); return p; });
    const canvas = el('canvas', { className: 'road-pet', 'aria-hidden': 'true' });
    const flag = el('span', { className: 'road-say', text: now.text });
    const stops = points.map((p) => {
      if (p.start) return el('div', { className: 'stop is-start' }, el('i', { className: 'stop-dot' }), el('span', { className: 'stop-title', text: p.title }), el('span', { className: 'stop-day', text: L.monthDay(p.day) }));
      const late = !p.done && L.daysTo(p.due) < 0;
      const b = el('button', { type: 'button', className: `stop${p.done ? ' is-done' : ''}${late ? ' is-late' : ''}`, title: '눌러서 바꾸기', 'aria-label': `${p.title}, ${p.due}, ${p.done ? '끝' : L.dday(p.due)}` },
        el('i', { className: 'stop-dot' }, p.done ? '✓' : null), el('span', { className: 'stop-title', text: p.title }), el('span', { className: 'stop-day', text: `${L.monthDay(p.due)}${p.done ? ' 끝' : ` · ${L.dday(p.due)}`}` }), p.moved ? el('span', { className: 'stop-moved', title: `처음에는 ${p.first}이었어`, text: `${p.moved}번 미뤄짐` }) : null);
      b.addEventListener('click', () => {
        const r = [...due, ...records].find((x) => x.id === p.id) || { id: p.id, title: p.title };
        L.menu(b, [{ label: p.done ? '다시 열기' : '끝냈어!', name: 'check', run: () => L.setDone(r, !p.done, done) }, r.mine && !p.done && { label: '날짜 바꾸기', run: () => moveDay(r, p, done) }]);
      });
      return b;
    });
    const track = el('div', { className: 'road-track' }, svg, stops, el('div', { className: 'road-walker' }, flag, canvas));
    const walker = track.querySelector('.road-walker');
    const box = el('div', { className: 'road', role: 'group', 'aria-label': '마일스톤 길' }, track);
    const pet = root.CEmong ? createMascotController(canvas, { state: now.state, size: PET, shadow: false }) : null;
    const y = (at) => TOP + Math.sin(at * Math.PI) * 7;
    let first = true;
    function draw() {
      const width = Math.max(box.clientWidth, points.length * 112);
      if (!box.clientWidth) return;
      track.style.width = `${width}px`;
      const gap = (width - 120) / (points.length - 1);
      const x = (at) => 60 + at * gap;
      svg.setAttribute('viewBox', `0 0 ${width} 100`); svg.setAttribute('width', width); svg.setAttribute('height', 100);
      const line = (end) => { let d = `M ${x(0)} ${y(0)}`; for (let i = 1; i <= Math.round(end * 12); i += 1) d += ` L ${x(i / 12).toFixed(1)} ${y(i / 12).toFixed(1)}`; return d; };
      base.setAttribute('d', line(points.length - 1)); walked.setAttribute('d', line(now.at));
      stops.forEach((s, i) => { s.style.left = `${x(i)}px`; s.style.top = `${y(i) - 11}px`; });
      const put = (at) => { walker.style.left = `${x(at)}px`; walker.style.top = `${y(at) - PET - 2}px`; };
      if (first && last.id === project.id && last.at !== now.at) { put(last.at); requestAnimationFrame(() => { walker.classList.add('is-walking'); put(now.at); }); } else put(now.at);
      if (first) box.scrollLeft = Math.max(0, x(now.at) - box.clientWidth / 2);
      first = false; last = { id: project.id, at: now.at };
    }
    const watch = new ResizeObserver(draw);
    watch.observe(box);
    box.leave = () => { watch.disconnect(); pet?.destroy(); };
    return box;
  };

  function moveDay(r, p, done) {
    const input = el('input', { type: 'date', max: '9999-12-31', className: 'input', value: p.due, 'data-first': true });
    const msg = el('p', { className: 'form-bad', 'aria-live': 'polite' });
    const s = L.sheet({ title: '날짜 바꾸기', body: [L.field(p.title, input, p.moved ? `지금까지 ${p.moved}번 미뤄졌어. 처음에는 ${p.first}이었어.` : '바꾼 내역은 남아서 나중에 볼 수 있어.'), msg], foot: [L.button('그만', () => s.close(), { cls: 'btn' }), L.button('바꾸기', async () => {
      const x = await L.api.set(r.id, { due: input.value || null });
      if (!x.ok) { msg.textContent = L.failed(x); return; }
      s.close(); L.runRecord(x, '날짜를 바꿨어.', done);
    }, { cls: 'btn btn-primary' })] });
  }
})(window);
