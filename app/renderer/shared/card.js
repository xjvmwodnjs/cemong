/* 기능 카드 공통 렌더러: 어떤 기능이 만든 카드든 한 가지 깔끔한 모양으로 그린다 */
(function (root) {
  'use strict';

  const MESSAGE_MS = 6000;
  const COPY_FEEDBACK_MS = 2000;
  const FALLBACK_ERR = '앗, 이건 하다가 막혔어. 조금 뒤에 다시 해줄래?';
  let seq = 0;

  // 접기 화살표를 안전하게 SVG 없이 문자로 그리되, 회전은 CSS로 처리한다.
  function makeChevron(ui) {
    return ui.el('span', { className: 'fcard-chevron', 'aria-hidden': 'true', text: '▾' });
  }

  // 카드 하나를 DOM 요소로 만든다. 버튼 결과가 새 카드이면 같은 자리에서 내용을 바꾼다.
  function render(initialCard, opts) {
    const o = opts || {};
    const ui = o.ui || root.CEmongUI;
    const messageMs = typeof o.messageMs === 'number' ? o.messageMs : MESSAGE_MS;
    const copyFn = o.copy || ((text) => (root.cemong && root.cemong.app && root.cemong.app.copy
      ? root.cemong.app.copy(text)
      : Promise.resolve({ ok: false })));

    let card = initialCard || { title: '' };
    let expanded = o.collapsible ? o.expanded !== false : true;
    let busy = false;
    let replaced = false;
    let msgTimer = null;
    let copyTimer = null;
    const bodyId = 'fcard-body-' + (++seq);

    const article = ui.el('article', {
      className: 'fcard' + (o.variant ? ' is-' + o.variant : '') + (expanded ? '' : ' is-collapsed'),
      dataset: o.dataset || undefined
    });

    // 버튼 결과를 카드 아래 상태 줄에 잠깐 보여준다.
    function setStatus(statusEl, kind, text, autoClear) {
      clearTimeout(msgTimer);
      if (!text) {
        statusEl.textContent = '';
        statusEl.className = 'fcard-status hidden';
        return;
      }
      statusEl.textContent = String(text);
      statusEl.className = 'fcard-status is-' + kind;
      if (autoClear) {
        msgTimer = setTimeout(() => {
          statusEl.textContent = '';
          statusEl.className = 'fcard-status hidden';
        }, messageMs);
      }
    }

    // 카드 안의 모든 동작 버튼을 한꺼번에 잠그거나 푼다.
    function setButtonsDisabled(disabled) {
      for (const btn of article.querySelectorAll('.fcard-btn')) {
        btn.disabled = disabled;
      }
    }

    async function handlePress(button, btnEl, statusEl) {
      if (busy || typeof o.onPress !== 'function') return;
      busy = true;
      article.dataset.busy = 'true';
      setButtonsDisabled(true);
      setStatus(statusEl, 'busy', '하는 중...', false);

      let res;
      try {
        res = await o.onPress(button, btnEl);
      } catch (_) {
        res = { ok: false, error: FALLBACK_ERR };
      }

      busy = false;
      delete article.dataset.busy;

      if (!res || res.ok === false) {
        setButtonsDisabled(false);
        setStatus(statusEl, 'error', (res && res.error) || FALLBACK_ERR, false);
        return;
      }

      if (res.card) {
        card = res.card;
        expanded = true;
        replaced = true;
        rebuild(res.text ? { kind: 'info', text: res.text, autoClear: true } : null);
        return;
      }

      setButtonsDisabled(false);
      if (res.text) setStatus(statusEl, 'info', res.text, true);
      else setStatus(statusEl, '', '', false);
    }

    function makeActionBtn(button, small, statusEl) {
      return ui.el('button', {
        type: 'button',
        className: 'fcard-btn' + (small ? ' fcard-btn-sm' : ''),
        text: button.label || '',
        onClick: (ev) => handlePress(button, ev.currentTarget || ev.target, statusEl)
      });
    }

    function rebuild(initialStatus) {
      clearTimeout(msgTimer);
      clearTimeout(copyTimer);
      article.classList.toggle('is-collapsed', !expanded);

      const statusEl = ui.el('div', {
        className: 'fcard-status hidden',
        role: 'status',
        'aria-live': 'polite'
      });

      const body = ui.el('div', {
        id: bodyId,
        className: 'fcard-body' + (expanded ? '' : ' hidden')
      });

      // 제목 줄: 접기 지원이면 키보드·클릭 가능한 버튼으로 만든다.
      const metaNode = o.meta ? ui.el('span', { className: 'fcard-meta', text: o.meta }) : null;
      const headInner = [
        ui.el('span', { className: 'fcard-title-wrap' },
          o.badge ? ui.el('span', { className: 'fcard-badge', text: o.badge }) : null,
          ui.el('span', { className: 'fcard-title', text: card.title || '' })
        ),
        ui.el('span', { className: 'fcard-head-right' },
          metaNode,
          o.collapsible ? makeChevron(ui) : null
        )
      ];

      let headEl;
      if (o.collapsible) {
        headEl = ui.el('button', {
          type: 'button',
          className: 'fcard-head ' + (o.toggleClass || 'fcard-toggle'),
          'aria-expanded': expanded ? 'true' : 'false',
          'aria-controls': bodyId,
          onClick: () => {
            expanded = !expanded;
            headEl.setAttribute('aria-expanded', expanded ? 'true' : 'false');
            body.classList.toggle('hidden', !expanded);
            article.classList.toggle('is-collapsed', !expanded);
            if (typeof o.onToggle === 'function') o.onToggle(expanded);
          }
        }, ...headInner);
      } else {
        headEl = ui.el('div', { className: 'fcard-head' }, ...headInner);
      }

      if (card.text) {
        body.appendChild(ui.el('p', { className: 'fcard-text', text: card.text }));
      }

      const items = Array.isArray(card.items) ? card.items : [];
      if (items.length > 0) {
        const listEl = ui.el('ul', { className: 'fcard-items' });
        for (const it of items) {
          if (!it) continue;
          const tone = it.tone === 'good' || it.tone === 'warn' ? it.tone : '';
          const dot = tone ? ui.el('span', { className: 'fcard-dot is-' + tone, 'aria-hidden': 'true' }) : null;
          const itemBtns = Array.isArray(it.buttons) && it.buttons.length > 0
            ? ui.el('div', { className: 'fcard-item-btns' }, ...it.buttons.map((b) => makeActionBtn(b, true, statusEl)))
            : null;
          listEl.appendChild(ui.el('li', { className: 'fcard-item' + (tone ? ' is-' + tone : '') },
            dot,
            ui.el('div', { className: 'fcard-item-main' },
              ui.el('span', { className: 'fcard-item-text', text: it.text || '' }),
              it.sub ? ui.el('span', { className: 'fcard-item-sub', text: it.sub }) : null
            ),
            itemBtns
          ));
        }
        body.appendChild(listEl);
      }

      // 표, 고르기, 적는 칸 같은 내용 조각. 어떤 모양으로 보일지는 blocks.js가 정한다.
      const blocks = root.CEmongBlocks || (typeof require === 'function' ? require('./blocks') : null);
      for (const block of Array.isArray(card.blocks) && blocks ? card.blocks : []) {
        const node = blocks.render(block, { ui: ui, copy: copyFn, press: (b, el) => handlePress(b, el, statusEl), action: (b, small) => makeActionBtn(b, small, statusEl) });
        if (node) body.appendChild(node);
      }

      const cardBtns = Array.isArray(card.buttons) ? card.buttons : [];
      const hasCopy = Boolean(card.copy);
      const hasBack = replaced && typeof o.onBack === 'function';
      if (cardBtns.length > 0 || hasCopy || hasBack) {
        const actionRow = ui.el('div', { className: 'fcard-actions' });
        for (const b of cardBtns) actionRow.appendChild(makeActionBtn(b, false, statusEl));
        if (hasCopy) {
          const copyLabel = ui.el('span', { text: '복사' });
          const copyBtn = ui.el('button', {
            type: 'button',
            className: 'fcard-btn fcard-copy-btn',
            onClick: async () => {
              if (busy) return;
              const res = await Promise.resolve(copyFn(card.copy)).catch(() => ({ ok: false }));
              if (res && res.ok === false) {
                setStatus(statusEl, 'error', '복사하지 못했어. 잠시 뒤 다시 눌러봐.', false);
                return;
              }
              copyLabel.textContent = '복사했어';
              clearTimeout(copyTimer);
              copyTimer = setTimeout(() => { copyLabel.textContent = '복사'; }, COPY_FEEDBACK_MS);
            }
          }, ui.icon('copy', 12), copyLabel);
          actionRow.appendChild(copyBtn);
        }
        // 버튼을 눌러 나온 결과 카드에는 원래 카드로 돌아가는 버튼을 둔다.
        if (hasBack) {
          actionRow.appendChild(ui.el('button', { type: 'button', className: 'fcard-btn fcard-back-btn', text: '닫기', onClick: () => { if (!busy) o.onBack(); } }));
        }
        body.appendChild(actionRow);
      }

      if (card.note) {
        body.appendChild(ui.el('p', { className: 'fcard-note', text: card.note }));
      }

      body.appendChild(statusEl);
      if (initialStatus) {
        setStatus(statusEl, initialStatus.kind, initialStatus.text, initialStatus.autoClear);
      }

      article.replaceChildren(headEl, body);
    }

    rebuild(null);
    return article;
  }

  const exported = { render: render, MESSAGE_MS: MESSAGE_MS };
  if (root && typeof root === 'object') root.CEmongCard = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
