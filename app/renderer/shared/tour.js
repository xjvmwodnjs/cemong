/* 화면 둘러보기: 한 군데씩 밝게 짚고 한두 줄로 알려 준다. 창마다 짚을 곳(steps)만 적으면 된다.
   steps: [{ at: CSS 선택자, title, text }]. 지금 안 보이는 곳은 알아서 건너뛴다.
   한 번 본 안내는 guide.seen에 남아서 다시 먼저 나서지 않는다. */
(function (root) {
  'use strict';

  const EDGE = 12;
  const GAP = 12;
  const PAD = 6;

  // 본 안내를 여러 창이 함께 쓴다. ready가 끝나기 전에는 아직 모르는 것이라 먼저 나서지 않는다.
  function createGuide(api) {
    let seen = [];
    const read = (s) => { if (s && s.guide && Array.isArray(s.guide.seen)) seen = [...new Set(seen.concat(s.guide.seen))]; };
    const ready = Promise.resolve(api && api.settings && api.settings.get ? api.settings.get() : null).then((r) => { read(r && (r.item || r)); return Boolean(r); }).catch(() => false);
    if (api && api.on) api.on('settings:changed', read);
    return {
      ready: ready,
      has: (id) => seen.includes(id),
      mark: async (id) => { if (seen.includes(id)) return; seen = seen.concat(id); if (api && api.guide) await Promise.resolve(api.guide.seen(id)).catch(() => {}); }
    };
  }

  // 말풍선 자리: 아래 → 위 → 짚은 곳 안쪽. 창 밖으로 나가지 않는다.
  function place(at, size, view) {
    const left = Math.max(EDGE, Math.min(at.left + at.width / 2 - size.width / 2, view.width - size.width - EDGE));
    if (at.bottom + GAP + size.height <= view.height - EDGE) return { left: left, top: at.bottom + GAP };
    if (at.top - GAP - size.height >= EDGE) return { left: left, top: at.top - GAP - size.height };
    return { left: left, top: Math.max(EDGE, view.height - size.height - EDGE) };
  }

  function createTour(opts) {
    const ui = opts.ui || root.CEmongUI;
    const doc = opts.doc || root.document;
    const zoom = opts.zoom || root.CEmongZoom;
    const guide = opts.guide;
    const id = 'tour:' + opts.id;
    let box = null; let now = 0; let list = []; let back = null;

    const find = (step) => { const n = doc.querySelector(step.at); return n && n.getClientRects && n.getClientRects().length ? n : null; };

    function draw() {
      const step = list[now];
      const node = find(step);
      if (!node) { move(1); return; }
      if (node.scrollIntoView) node.scrollIntoView({ block: 'nearest' });
      const at = zoom.rect(node);
      const last = now === list.length - 1;
      const hole = ui.el('div', { className: 'tour-hole', 'aria-hidden': 'true' });
      const next = ui.el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: last ? '알겠어' : '다음', onClick: () => move(1) });
      const talk = ui.el('div', { className: 'tour-talk', role: 'dialog', 'aria-modal': 'true', 'aria-label': step.title, onClick: (e) => e.stopPropagation() },
        ui.el('p', { className: 'tour-title', text: step.title }),
        ui.el('p', { className: 'tour-text', text: step.text }),
        ui.el('div', { className: 'tour-foot' },
          ui.el('span', { className: 'tour-count', text: (now + 1) + ' / ' + list.length }),
          last ? null : ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: '그만 볼래', onClick: () => end() }),
          now ? ui.el('button', { type: 'button', className: 'btn btn-sm', text: '이전', onClick: () => move(-1) }) : null,
          next));
      ui.clear(box);
      box.appendChild(hole); box.appendChild(talk);
      hole.style.left = (at.left - PAD) + 'px'; hole.style.top = (at.top - PAD) + 'px';
      hole.style.width = (at.width + PAD * 2) + 'px'; hole.style.height = (at.height + PAD * 2) + 'px';
      const spot = place(at, { width: talk.offsetWidth, height: talk.offsetHeight }, zoom.view());
      talk.style.left = spot.left + 'px'; talk.style.top = spot.top + 'px';
      next.focus();
    }

    // 짚을 곳이 사라졌으면 가던 쪽으로 한 칸 더 간다
    function move(by) {
      now += by;
      if (now < 0) { now = 0; return; }
      if (now >= list.length) { end(); return; }
      draw();
    }

    function onKey(e) {
      if (!box || e.isComposing) return;
      if (e.key === 'Tab') { // 안내 안에서만 돈다
        const all = Array.from(box.querySelectorAll('button')); const i = all.indexOf(doc.activeElement);
        all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
      } else if (e.key === 'Escape') end();
      else if (e.key === 'ArrowRight') move(1);
      else if (e.key === 'ArrowLeft') move(-1);
      else return;
      e.preventDefault(); e.stopPropagation();
    }
    const again = () => { if (box) draw(); };

    function start() {
      if (box) return false;
      list = opts.steps().filter(find);
      if (!list.length) return false;
      now = 0; back = doc.activeElement;
      box = ui.el('div', { className: 'tour', onClick: () => move(1) });
      doc.body.appendChild(box);
      doc.addEventListener('keydown', onKey, true); // Esc가 창을 닫기 전에 먼저 받는다
      root.addEventListener('resize', again);
      guide.mark(id);
      draw();
      return true;
    }

    function end() {
      if (!box) return;
      box.remove(); box = null;
      doc.removeEventListener('keydown', onKey, true);
      root.removeEventListener('resize', again);
      if (back && back.focus) back.focus();
      if (opts.onEnd) opts.onEnd();
    }

    // 처음 한 번, 하던 일을 막지 않는 작은 띠로만 묻는다
    async function offer(slot, text) {
      if (!await guide.ready || guide.has(id) || box) return false;
      const strip = ui.el('div', { className: 'tour-offer', role: 'note' },
        ui.el('span', { className: 'tour-offer-text', text: text }),
        ui.el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: '둘러보기', onClick: () => { strip.remove(); start(); } }),
        ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: '괜찮아', onClick: () => { strip.remove(); guide.mark(id); } }));
      ui.clear(slot);
      slot.appendChild(strip);
      return true;
    }

    return { start: start, end: end, offer: offer, isOpen: () => Boolean(box) };
  }

  const exported = { createGuide: createGuide, createTour: createTour, place: place };
  if (root && typeof root === 'object') root.CEmongTour = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
