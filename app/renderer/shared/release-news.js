(function (root) {
  'use strict';

  const asksForNews = (text) => /^(?:새로바뀐(?:거|것|점)(?:이|은)?(?:뭐야|뭔가요|뭐예요|알려줘|보여줘)|(?:릴리즈|릴리스)노트(?:보여줘|열어줘))$/u
    .test(text.trim().replace(/[\s?!.？]+/gu, ''));

  function create({ api, ui, onTry, onFeature, onError }) {
    const { el } = ui;
    let dialog = null, loading = false, requested = null;

    function release(r, tryNote) {
      return el('section', { className: 'release-edition' },
        el('header', { className: 'release-edition-head' },
          el('h3', { text: r.version + (r.site ? ' · 팀 소식' : '') }),
          el('time', { datetime: r.date, text: r.date })),
        el('ul', {}, ...r.items.map((n) => el('li', {},
          el('p', { text: n.text }),
          n.ask && el('div', { className: 'release-try' },
            el('span', { text: n.ask }),
            el('button', { type: 'button', className: 'btn btn-sm', text: '해 볼게', 'aria-label': n.ask + ' — 해 볼게', onClick: () => tryNote(n.ask) }))))));
    }

    async function open(options = {}) {
      const { auto = false, ready = () => true, back = root.document.activeElement } = options;
      if (!api?.update?.news || dialog || !ready()) return;
      if (loading) {
        if (!auto) requested = { ...options, back };
        return;
      }
      loading = true;
      try {
        const data = await api.update.news({ auto, withFeatures: Boolean(onFeature) });
        if (!data?.ok) throw new Error('news');
        if (!ready() || (auto && (requested || !data.releases.length))) return;
        const doc = root.document;
        const tryNote = (text) => { dialog.close(); onTry(text); };
        const close = el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: '닫기', onClick: () => dialog.close() });
        const body = el('div', { className: 'release-body', tabindex: '0', role: 'region', 'aria-label': '바뀐 일 목록' });
        if (data.problems.length) body.append(el('p', { className: 'release-problem', role: 'status', text: data.problems.join(' ') }));
        for (const r of data.releases) body.append(release(r, tryNote));
        if (data.features.length) body.append(el('section', { className: 'release-edition' },
          el('h3', { text: '기능 소식' }),
          el('ul', {}, ...data.features.map((n) => el('li', {},
            el('p', { text: [n.label, n.text].filter(Boolean).join(' · ') }),
            el('button', { type: 'button', className: 'btn btn-sm', text: '소식 열기', onClick: () => { dialog.close(); onFeature(n.id); } }))))));
        if (!data.releases.length && !data.features.length) body.append(el('p', { text: '아직 볼 수 있는 소식이 없어.' }));
        const shown = dialog = el('dialog', { className: 'release-dialog', 'aria-labelledby': 'release-title' },
          el('header', { className: 'release-head' }, el('h2', { id: 'release-title', text: '새로 바뀐 것', tabindex: '-1' })),
          body, el('footer', { className: 'release-foot' }, close));
        shown.addEventListener('keydown', (event) => { if (event.key === 'Escape') event.stopPropagation(); });
        shown.addEventListener('close', () => {
          shown.remove();
          dialog = null;
          if (doc.activeElement === doc.body) back?.focus();
        });
        doc.body.append(shown);
        shown.showModal();
        shown.querySelector('h2').focus();
        {  // 보여 준 바로 뒤에 적는다. 대화창째로 닫아도 같은 소식이 또 뜨지 않는다
          const unread = new Set(data.unread);
          const ids = data.releases.map((r) => r.id).filter((id) => unread.has(id));
          const marks = data.features.filter((n) => !n.seen).map((n) => api.features.seen(n.id));
          if (ids.length) marks.push(api.update.newsSeen(ids));
          void Promise.all(marks).then((results) => {
            if (results.some((r) => r?.ok === false)) onError?.('소식을 본 것으로 저장하지 못했어.');
          }).catch(() => onError?.('소식을 본 것으로 저장하지 못했어.'));
        }
      } catch (_) {
        if (!auto) onError?.('새 소식을 열지 못했어. 다시 눌러 줘.');
      } finally {
        loading = false;
        if (requested) {
          const next = requested;
          requested = null;
          void open(next);
        }
      }
    }
    return { open };
  }

  if (typeof module !== 'undefined') module.exports = { asksForNews };
  else root.CEmongReleaseNews = { asksForNews, create };
})(typeof window !== 'undefined' ? window : globalThis);
