/* 대화 스트리밍 렌더러: 즉시 점 말풍선, 상태 전환, 10초 안내, rAF 묶음 렌더, 도구·승인 카드 */
(function (root) {
  'use strict';

  const HIGH_RISK_SET = new Set(['write', 'external', 'control']);
  const SLOW_HINT_MS = 10000;
  const PHASE_TEXT = { think: '생각하는 중', read: '자료 읽는 중', write: '쓰는 중' };

  // 스트리밍 메시지 턴, 도구 칩, 승인 카드, 답변 액션을 관리하는 컨트롤러를 만든다.
  function createStreamController(opts) {
    const ui = opts.ui || root.CEmongUI;
    const md = opts.md || root.CEmongMarkdown;
    const actions = opts.actions || root.CEmongChatActions;
    const messageList = opts.messageList;
    const api = opts.api;
    const slowMs = typeof opts.slowMs === 'number' ? opts.slowMs : SLOW_HINT_MS;
    const raf = opts.raf || (typeof root.requestAnimationFrame === 'function'
      ? root.requestAnimationFrame.bind(root) : (fn) => setTimeout(fn, 16));
    const caf = opts.caf || (typeof root.cancelAnimationFrame === 'function'
      ? root.cancelAnimationFrame.bind(root) : clearTimeout);

    let currentTurn = null;
    let lastActionsEl = null;
    let chipsEl = null;
    let swapping = null; // 답하던 중에 AI를 바꿨다. 멈추고 나면 같은 말을 다시 한다
    const approvalCards = new Map();

    // 움직이는 점 3개와 상태 문구가 담긴 표시줄을 만든다.
    function createStatusBar(initialText) {
      const dots = ui.el('span', { className: 'typing-dots', 'aria-hidden': 'true' },
        ui.el('span', { className: 'typing-dot' }),
        ui.el('span', { className: 'typing-dot' }),
        ui.el('span', { className: 'typing-dot' })
      );
      const label = ui.el('span', { className: 'msg-status-text', text: initialText || PHASE_TEXT.think });
      const slowHint = ui.el('span', { className: 'msg-slow-hint hidden', text: '조금만 더!' });
      const bar = ui.el('div', { className: 'msg-status-bar', role: 'status', 'aria-live': 'polite' }, dots, label, slowHint);
      return { bar: bar, label: label, slowHint: slowHint };
    }

    // 턴에 붙은 타이머와 예약된 rAF를 정리한다.
    function clearTurnTimers(turn) {
      if (!turn) return;
      if (turn.rafId !== null) { caf(turn.rafId); turn.rafId = null; }
      turn.rafPending = false;
      if (turn.slowTimer !== null) { clearTimeout(turn.slowTimer); turn.slowTimer = null; }
      clearSwap(turn);
    }
    function clearSwap(turn) { if (turn.swapEl && turn.swapEl.parentNode) turn.swapEl.parentNode.removeChild(turn.swapEl); turn.swapEl = null; }

    // 답이 늦다. 기다려도 되고, 바꾸면 멈춘 뒤 같은 말을 새 AI에게 한다.
    function offerSwap(turn, ev) {
      if (turn.writingStarted || turn.swapEl || !root.CEmongModels) return;
      const payload = turn.sentPayload || (opts.getLastSent ? opts.getLastSent() : null);
      const row = payload && payload.text ? root.CEmongModels.swapRow({ ui: ui, api: api, ev: ev, ask: ev.message, onToast: opts.onToast, onUsed: (name) => { if (currentTurn !== turn) return; swapping = { payload: payload, name: name }; api.chat.stop(); } }) : null;
      if (!row) return;
      if (turn.slowTimer !== null) { clearTimeout(turn.slowTimer); turn.slowTimer = null; }
      turn.slowShown = true; turn.slowHint.classList.add('hidden');
      turn.swapEl = row; turn.bubble.appendChild(row);
      if (opts.onScroll) opts.onScroll();
    }

    // 이전 마지막 답변 아래 버튼 줄을 치워 마지막 답변에만 버튼이 남게 한다.
    function clearPreviousActions() {
      if (lastActionsEl && lastActionsEl.parentNode) lastActionsEl.parentNode.removeChild(lastActionsEl);
      lastActionsEl = null;
    }

    function clearChips() { if (chipsEl && chipsEl.parentNode) chipsEl.parentNode.removeChild(chipsEl); chipsEl = null; }

    // 진행 상태를 "생각하는 중 → 자료 읽는 중 → 쓰는 중"으로 갱신한다.
    function setPhase(turn, phase, customText) {
      if (!turn || !turn.statusLabel) return;
      const text = customText || PHASE_TEXT[phase] || PHASE_TEXT.think;
      turn.phase = phase;
      turn.statusLabel.textContent = text;
      turn.statusBar.classList.toggle('is-writing', phase === 'write');
      turn.statusBar.classList.toggle('is-asking', phase === 'ask');
      if (opts.onPhase) opts.onPhase(phase, text);
    }

    // 새 어시스턴트 턴을 만들고 10초 넘을 때 "조금만 더!"를 한 번만 띄우게 예약한다.
    function createTurn(sentPayload, pending) {
      const row = ui.el('div', { className: 'msg-row is-assistant' });
      const toolStack = ui.el('div', { className: 'tool-stack hidden' });
      const approvalSlot = ui.el('div', { className: 'approval-slot' });
      const contentEl = ui.el('div', { className: 'msg-content' });
      const status = createStatusBar(PHASE_TEXT.think);
      const bubble = ui.el('div', { className: 'msg-bubble md-body' }, contentEl, status.bar);
      row.appendChild(toolStack);
      row.appendChild(approvalSlot);
      row.appendChild(bubble);
      clearChips();
      messageList.appendChild(row);

      const turn = {
        row: row, toolStack: toolStack, approvalSlot: approvalSlot, bubble: bubble, contentEl: contentEl,
        statusBar: status.bar, statusLabel: status.label, slowHint: status.slowHint,
        text: '', settled: 0, tail: [], phase: 'think', writingStarted: false, dirty: false,
        rafId: null, rafPending: false, slowTimer: null, slowShown: false, swapEl: null,
        pending: Boolean(pending), sentPayload: sentPayload || null, tools: new Map()
      };

      turn.slowTimer = setTimeout(() => {
        turn.slowTimer = null;
        if (currentTurn !== turn || turn.slowShown) return;
        turn.slowShown = true;
        turn.slowHint.classList.remove('hidden');
        if (opts.onScroll) opts.onScroll();
      }, slowMs);

      currentTurn = turn;
      if (opts.onPhase) opts.onPhase('think', PHASE_TEXT.think);
      if (opts.onSyncEmpty) opts.onSyncEmpty();
      if (opts.onScroll) opts.onScroll();
      return turn;
    }

    // 보내자마자(100ms 안) 점 말풍선을 먼저 띄워 두고, 직후 start 이벤트가 오면 재사용한다.
    function beginPendingTurn(sentPayload) {
      if (currentTurn) clearTurnTimers(currentTurn);
      return createTurn(sentPayload, true);
    }

    // 진행 중인 어시스턴트 턴이 없으면 만든다.
    function ensureTurn() {
      return currentTurn || createTurn(opts.getLastSent ? opts.getLastSent() : null, false);
    }

    // 한 프레임에 한 번만 반영한다. 다 쓴 문단은 그대로 두고 아직 쓰는 끝부분만 다시 그려서, 답이 길어져도 느려지지 않고 드래그해 둔 글도 풀리지 않는다.
    function flushDelta(turn) {
      turn.rafPending = false;
      turn.rafId = null;
      if (turn !== currentTurn || !turn.dirty) return;
      turn.dirty = false;
      for (const node of turn.tail) turn.contentEl.removeChild(node);
      const end = md.settledEnd(turn.text, turn.settled);
      if (end > turn.settled) turn.contentEl.appendChild(md.render(turn.text.slice(turn.settled, end)));
      const rest = md.render(turn.text.slice(end));
      turn.settled = end;
      turn.tail = Array.from(rest.children);
      turn.contentEl.appendChild(rest);
      if (opts.onScroll) opts.onScroll();
    }

    // 도구 진행 칩을 추가하거나 상태를 갱신한다.
    function upsertToolChip(ev) {
      const turn = ensureTurn();
      turn.toolStack.classList.remove('hidden');
      let chip = turn.tools.get(ev.callId);
      if (!chip) {
        chip = ui.el('div', { className: 'tool-chip' });
        turn.tools.set(ev.callId, chip);
        turn.toolStack.appendChild(chip);
      }
      ui.clear(chip);
      chip.className = 'tool-chip is-' + (ev.status || 'running');
      if (ev.status === 'running') {
        chip.appendChild(ui.el('span', { className: 'dot-pulse', 'aria-hidden': 'true' }));
        if (!turn.writingStarted) setPhase(turn, 'read', /^screen_/.test(ev.name) ? '화면에서 하는 중' : '');
      } else if (ev.status === 'done') chip.appendChild(ui.icon('check', 13));
      else if (ev.status === 'sent') chip.appendChild(ui.el('span', { text: '확인 필요' }));
      else if (ev.status === 'failed') chip.appendChild(ui.icon('alert', 13));
      else chip.appendChild(ui.icon('close', 13));

      chip.appendChild(ui.el('span', { text: (ev.label || ev.name || '작업') + (ev.free && ev.status !== 'running' ? ' (묻지 않고 함)' : '') }));
      if (ev.summary) chip.appendChild(ui.el('span', { className: 'tool-summary', text: '· ' + ev.summary }));
      if (opts.onScroll) opts.onScroll();
    }

    // 승인 결과를 카드에 잠그고 안내 문구를 보여준다.
    function closeApprovalCard(id, decision) {
      const entry = approvalCards.get(id);
      if (!entry) return;
      entry.actionRow.classList.add('hidden'); // 끝난 단추를 남겨 두면 다시 누를 수 있는 것처럼 보인다
      const labels = { once: '하기로 했어.', session: '이번 대화에서는 바로 할게.', always: '이제부터 바로 할게. 설정에서 언제든 바꿀 수 있어.', deny: '안 하기로 했어.' };
      if (entry.offer === 'folder') labels.always = '이 폴더 일이 끝날 때까지 고치기는 묻지 않을게. 명령은 계속 물어볼게.';
      entry.resultNote.textContent = labels[decision] || '처리가 끝났어.';
      entry.resultNote.classList.remove('hidden');
      if (currentTurn && currentTurn.phase === 'ask') setPhase(currentTurn, 'think');
    }

    // 사용자의 승인 선택을 메인 프로세스로 전달한다.
    async function respondApproval(id, decision) {
      closeApprovalCard(id, decision);
      if (api && api.approval && api.approval.respond) {
        const res = await api.approval.respond(id, decision);
        if (res && res.ok === false && opts.onToast) {
          opts.onToast(res.error || '승인 응답을 못 보냈어. 다시 시도해 봐.', 'error');
        }
      }
    }

    // 승인 카드를 그려 실행 내용 전문을 보여주고 기본 포커스를 '안 할래'에 둔다.
    function renderApprovalCard(ev) {
      if (approvalCards.has(ev.id)) return;
      const turn = ensureTurn();
      const highRisk = HIGH_RISK_SET.has(ev.risk);
      const card = ui.el('section', {
        className: 'approval-card' + (highRisk ? ' is-high-risk' : ''),
        role: 'region', 'aria-label': '실행 승인 요청: ' + (ev.title || '')
      });

      const btnOnce = ui.el('button', {
        type: 'button', className: highRisk ? 'btn btn-warn btn-sm' : 'btn btn-primary btn-sm',
        text: ev.confirmLabel || '이대로 해줘', onClick: () => respondApproval(ev.id, 'once')
      });
      const btnDeny = ui.el('button', {
        type: 'button', className: 'btn btn-sm', text: '안 할래', onClick: () => respondApproval(ev.id, 'deny')
      });

      const actionRow = ui.el('div', { className: 'approval-actions' }, btnOnce);
      if (ev.allowSession) {
        actionRow.appendChild(ui.el('button', {
          type: 'button', className: 'btn btn-sm', text: '이번 대화 동안 허용',
          onClick: () => respondApproval(ev.id, 'session')
        }));
      }
      if (ev.offer === 'direct' || ev.offer === 'folder') {
        actionRow.appendChild(ui.el('button', {
          type: 'button', className: 'btn btn-sm', text: ev.offer === 'folder' ? '이 폴더에서는 묻지 않고 고치기' : '앞으로는 바로 해 줘',
          onClick: () => respondApproval(ev.id, 'always')
        }));
      }
      actionRow.appendChild(btnDeny);

      const resultNote = ui.el('div', { className: 'approval-result hidden' });
      card.appendChild(ui.el('div', { className: 'approval-head' },
        ui.el('h2', { className: 'approval-title', text: ev.title || '이 작업을 진행할까?' }),
        ui.el('span', { className: highRisk ? 'badge badge-warn' : 'badge', text: highRisk ? '주의 확인' : '권한 확인' })
      ));
      const body = ui.el('pre', ev.look === 'code' ? { className: 'approval-body is-code', tabIndex: 0 } : { className: 'approval-body', text: ev.body || '' });
      if (ev.look === 'code') for (const line of String(ev.body || '').split('\n')) body.appendChild(ui.el('span', { className: `code-line${line.startsWith('+ ') ? ' is-plus' : line.startsWith('- ') ? ' is-minus' : line.startsWith('⚠') ? ' is-warn' : ''}`, text: `${line}\n` }));
      card.appendChild(body);
      card.appendChild(actionRow);
      card.appendChild(resultNote);

      turn.approvalSlot.appendChild(card);
      approvalCards.set(ev.id, { actionRow: actionRow, resultNote: resultNote, offer: ev.offer });
      // 이제 기다리는 것은 사용자의 답이다. "생각하는 중"이나 "조금만 더!"라고 하지 않는다.
      if (turn.slowTimer !== null) { clearTimeout(turn.slowTimer); turn.slowTimer = null; }
      turn.slowHint.classList.add('hidden');
      setPhase(turn, 'ask', '위에서 골라 주면 이어서 할게');
      if (opts.onScroll) opts.onScroll();
      raf(() => { if (btnDeny.focus) btnDeny.focus(); });
    }

    // chat:event 이벤트를 해석해 상태·도구·승인·답변·오류를 갱신한다.
    function handleEvent(ev) {
      if (!ev || !ev.type) return;
      if (ev.type === 'start') {
        if (ev.session && opts.onSession) opts.onSession(ev.session);
        if (opts.onStreaming) opts.onStreaming(true);
        if (currentTurn && currentTurn.pending) currentTurn.pending = false;
        else { if (currentTurn) clearTurnTimers(currentTurn); createTurn(opts.getLastSent ? opts.getLastSent() : null, false); }
      } else if (ev.type === 'reasoning') {
        const turn = ensureTurn();
        if (!turn.writingStarted) setPhase(turn, 'think');
      } else if (ev.type === 'waiting') {
        setPhase(ensureTurn(), 'wait', ev.message || '차례를 기다리는 중...');
      } else if (ev.type === 'slow') {
        offerSwap(ensureTurn(), ev);
      } else if (ev.type === 'tool') {
        upsertToolChip(ev);
      } else if (ev.type === 'approval') {
        renderApprovalCard(ev);
      } else if (ev.type === 'approval_closed') {
        closeApprovalCard(ev.id, ev.decision);
      } else if (ev.type === 'delta') {
        const turn = ensureTurn();
        turn.text += ev.text || '';
        if (!turn.writingStarted) { turn.writingStarted = true; clearSwap(turn); setPhase(turn, 'write'); }
        turn.dirty = true;
        if (!turn.rafPending) {
          turn.rafPending = true;
          const id = raf(() => flushDelta(turn));
          if (turn.rafPending) turn.rafId = id;
        }
      } else if (ev.type === 'final') {
        const turn = ensureTurn(); swapping = null; // 바꾸는 사이에 답이 왔으면 그 답이면 된다
        clearTurnTimers(turn);
        if (turn.statusBar && turn.statusBar.parentNode) turn.statusBar.parentNode.removeChild(turn.statusBar);
        const finalText = typeof ev.content === 'string' && ev.content ? ev.content : turn.text;
        ui.clear(turn.contentEl);
        turn.contentEl.appendChild(md.render(finalText || '응답이 비어 있어.'));

        decorate(turn.row, finalText, ev, { isLast: true, at: new Date().toISOString() });
        if (ev.card && opts.onCard) opts.onCard(turn.row, ev.card);
        if (ev.offer === 'screen' && opts.onOffer) opts.onOffer(turn.row);
        if (ev.keep && opts.learned) opts.learned.keep(turn.row, lastActionsEl, ev);
        if (ev.ask && opts.learned) opts.learned.ask(turn.row, ev.ask);

        currentTurn = null;
        if (opts.onStreaming) opts.onStreaming(false);
        if (opts.onScroll) opts.onScroll();
        if (opts.onTurnFinished) opts.onTurnFinished('final');
      } else if (ev.type === 'error') {
        const turn = ensureTurn();
        clearTurnTimers(turn);
        if (turn.statusBar && turn.statusBar.parentNode) turn.statusBar.parentNode.removeChild(turn.statusBar);
        const retryPayload = turn.sentPayload || (opts.getLastSent ? opts.getLastSent() : null);
        turn.bubble.appendChild(actions.buildErrorBlock(ev.message, ev.private ? null : retryPayload, Object.assign({}, opts, { swap: ev.swap })));
        currentTurn = null;
        if (opts.onStreaming) opts.onStreaming(false);
        if (opts.onScroll) opts.onScroll();
        if (opts.onTurnFinished) opts.onTurnFinished('error');
      } else if (ev.type === 'stopped') {
        if (currentTurn) {
          clearTurnTimers(currentTurn);
          if (currentTurn.statusBar && currentTurn.statusBar.parentNode) currentTurn.statusBar.parentNode.removeChild(currentTurn.statusBar);
          currentTurn.bubble.appendChild(ui.el('p', { className: 'msg-stopped', text: swapping ? swapping.name + '(으)로 바꿔서 이어 할게.' : '여기서 멈췄어.' }));
          currentTurn = null;
        }
        if (opts.onStreaming) opts.onStreaming(false);
        if (opts.onScroll) opts.onScroll();
        if (opts.onTurnFinished) opts.onTurnFinished('stopped');
        const again = swapping; swapping = null;
        if (again && opts.onRetry) setTimeout(() => opts.onRetry(again.payload), 0);
      }
    }

    // 답 아래에 참고한 자료, (마지막 답이면) 동작 버튼, 시각을 붙인다. 지난 대화를 다시 그릴 때도 같은 모양을 쓴다.
    function decorate(row, text, ev, how) {
      const answer = root.CEmongChatAnswer; const copy = api && api.app ? (t) => api.app.copy(t) : null;
      if (root.CEmongBlocks) root.CEmongBlocks.dressTables(row, { ui: ui, copy: copy });
      if (how.isLast) {
        clearChips();
        // 물음과 함께 늘어놓은 것은 그대로 눌러서 답할 수 있게 한다.
        const choices = !ev.chips && !ev.instant && answer ? answer.choicesIn(text).map((c) => ({ label: c, say: c })) : [];
        chipsEl = actions.buildChips(ev.chips || choices, opts);
        if (chipsEl) row.appendChild(chipsEl);
        const fix = (ev.instant || ev.practice) && ui.fixButton ? ui.fixButton(text) : null; // "설정에서 켜 줘"라고 답했으면 그 자리로 가는 단추
        if (fix) row.appendChild(fix);
      }
      if (answer) for (const view of answer.viewsOf(ev.views, { ui: ui, copy: copy })) row.appendChild(view);
      const srcBar = actions.buildSourcesBar(ev.sources, opts);
      if (srcBar) row.appendChild(srcBar);
      if (how.isLast) {
        clearPreviousActions();
        lastActionsEl = actions.buildActionsBar(text, ev, opts);
        row.appendChild(lastActionsEl);
      }
      row.appendChild(ui.el('span', { className: 'msg-time', text: ui.formatTime(how.at) }));
    }

    // 새 대화 시작 시 진행 중인 턴, 타이머, 승인 목록, 액션 바를 정리한다.
    function reset() {
      clearTurnTimers(currentTurn);
      currentTurn = null;
      lastActionsEl = null; chipsEl = null;
      approvalCards.clear();
    }

    return { beginPendingTurn: beginPendingTurn, handleEvent: handleEvent, decorate: decorate, reset: reset };
  }

  const exported = { SLOW_HINT_MS: SLOW_HINT_MS, PHASE_TEXT: PHASE_TEXT, createStreamController: createStreamController };
  if (root && typeof root === 'object') root.CEmongChatStream = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
