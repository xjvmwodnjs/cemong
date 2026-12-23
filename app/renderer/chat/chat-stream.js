/* 대화 스트리밍 렌더러: 도구 진행 칩, 승인 카드(기본 포커스 '안 할래'), 스트림 이벤트 처리 */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const md = root.CEmongMarkdown;
  const HIGH_RISK_SET = new Set(['write', 'external', 'control']);

  // 스트리밍 메시지 턴과 승인 카드를 관리하는 컨트롤러를 만든다.
  function createStreamController(opts) {
    const messageList = opts.messageList;
    const api = opts.api;
    let currentTurn = null;
    const approvalCards = new Map();

    // 진행 중인 어시스턴트 턴 컨테이너가 없으면 새로 만든다.
    function ensureTurn() {
      if (currentTurn) return currentTurn;
      const row = ui.el('div', { className: 'msg-row is-assistant' });
      const toolStack = ui.el('div', { className: 'tool-stack hidden' });
      const approvalSlot = ui.el('div', { className: 'approval-slot' });
      const bubble = ui.el('div', { className: 'msg-bubble md-body' });
      const thinking = ui.el('div', { className: 'msg-thinking' },
        ui.el('span', { className: 'dot-pulse', 'aria-hidden': 'true' }),
        ui.el('span', { text: '생각 정리하는 중...' })
      );
      bubble.appendChild(thinking);
      row.appendChild(toolStack);
      row.appendChild(approvalSlot);
      row.appendChild(bubble);
      messageList.appendChild(row);
      opts.onSyncEmpty();
      opts.onScroll();

      currentTurn = { row: row, toolStack: toolStack, approvalSlot: approvalSlot, bubble: bubble, thinking: thinking, text: '', tools: new Map() };
      return currentTurn;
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
      if (ev.status === 'running') chip.appendChild(ui.el('span', { className: 'dot-pulse', 'aria-hidden': 'true' }));
      else if (ev.status === 'done') chip.appendChild(ui.icon('check', 13));
      else if (ev.status === 'sent') chip.appendChild(ui.el('span', { text: '확인 필요' })); // 요청은 보냈지만 결과는 확인하지 못했다
      else if (ev.status === 'failed') chip.appendChild(ui.icon('alert', 13));
      else chip.appendChild(ui.icon('close', 13));

      chip.appendChild(ui.el('span', { text: ev.label || ev.name || '작업' }));
      if (ev.summary) chip.appendChild(ui.el('span', { className: 'tool-summary', text: '· ' + ev.summary }));
      opts.onScroll();
    }

    // 승인 결과를 화면 카드에 잠그고 안내 문구를 보여준다.
    function closeApprovalCard(id, decision) {
      const entry = approvalCards.get(id);
      if (!entry) return;
      for (const btn of entry.actionRow.querySelectorAll('button')) btn.disabled = true;
      const labels = { once: '이번 한 번만 하기로 했어.', session: '이번 대화 동안 허용했어.', deny: '안 하기로 했어.' };
      entry.resultNote.textContent = labels[decision] || '처리가 끝났어.';
      entry.resultNote.classList.remove('hidden');
    }

    // 사용자의 승인 선택을 메인 프로세스로 전달한다.
    async function respondApproval(id, decision) {
      closeApprovalCard(id, decision);
      if (api && api.approval && api.approval.respond) {
        const res = await api.approval.respond(id, decision);
        if (res && res.ok === false) {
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
        role: 'region',
        'aria-label': '실행 승인 요청: ' + (ev.title || '')
      });

      const btnOnce = ui.el('button', {
        type: 'button',
        className: highRisk ? 'btn btn-warn btn-sm' : 'btn btn-primary btn-sm',
        text: ev.confirmLabel || '이대로 해줘',
        onClick: () => respondApproval(ev.id, 'once')
      });

      const btnDeny = ui.el('button', {
        type: 'button',
        className: 'btn btn-sm',
        text: '안 할래',
        onClick: () => respondApproval(ev.id, 'deny')
      });

      const actionRow = ui.el('div', { className: 'approval-actions' }, btnOnce);
      if (ev.allowSession) {
        actionRow.appendChild(ui.el('button', {
          type: 'button',
          className: 'btn btn-sm',
          text: '이번 대화 동안 허용',
          onClick: () => respondApproval(ev.id, 'session')
        }));
      }
      actionRow.appendChild(btnDeny);

      const resultNote = ui.el('div', { className: 'approval-result hidden' });
      card.appendChild(ui.el('div', { className: 'approval-head' },
        ui.el('h2', { className: 'approval-title', text: ev.title || '이 작업을 진행할까?' }),
        ui.el('span', { className: highRisk ? 'badge badge-warn' : 'badge', text: highRisk ? '주의 확인' : '권한 확인' })
      ));
      card.appendChild(ui.el('pre', { className: 'approval-body', text: ev.body || '' }));
      card.appendChild(actionRow);
      card.appendChild(resultNote);

      turn.approvalSlot.appendChild(card);
      approvalCards.set(ev.id, { actionRow: actionRow, resultNote: resultNote });
      opts.onScroll();
      requestAnimationFrame(() => btnDeny.focus());
    }

    // chat:event 이벤트를 해석해 말풍선·도구·승인 상태를 갱신한다.
    function handleEvent(ev) {
      if (!ev || !ev.type) return;
      if (ev.type === 'start') {
        if (ev.session) opts.onSession(ev.session);
        opts.onStreaming(true);
        currentTurn = null;
        ensureTurn();
      } else if (ev.type === 'reasoning') {
        const turn = ensureTurn();
        turn.thinking.lastChild.textContent = '생각 정리하는 중...';
        if (!turn.text) { ui.clear(turn.bubble); turn.bubble.appendChild(turn.thinking); }
      } else if (ev.type === 'waiting') {
        // 호출 한도 때문에 기다릴 때, 멈춘 게 아니라는 걸 알려준다.
        ensureTurn().thinking.lastChild.textContent = ev.message || '차례를 기다리는 중...';
      } else if (ev.type === 'tool') {
        upsertToolChip(ev);
      } else if (ev.type === 'approval') {
        renderApprovalCard(ev);
      } else if (ev.type === 'approval_closed') {
        closeApprovalCard(ev.id, ev.decision);
      } else if (ev.type === 'delta') {
        const turn = ensureTurn();
        turn.text += ev.text || '';
        ui.clear(turn.bubble);
        turn.bubble.appendChild(md.render(turn.text));
        opts.onScroll();
      } else if (ev.type === 'final') {
        const turn = ensureTurn();
        const finalText = typeof ev.content === 'string' && ev.content ? ev.content : turn.text;
        ui.clear(turn.bubble);
        turn.bubble.appendChild(md.render(finalText || '응답이 비어 있어.'));
        turn.row.appendChild(ui.el('span', { className: 'msg-time', text: ui.formatTime(new Date().toISOString()) }));
        currentTurn = null;
        opts.onStreaming(false);
        opts.onScroll();
      } else if (ev.type === 'error') {
        const turn = ensureTurn();
        if (!turn.text) ui.clear(turn.bubble);
        turn.bubble.appendChild(ui.el('div', {
          className: 'msg-error',
          text: ev.message || '답변을 못 받았어. 설정에서 사내 AI 연결을 확인해 볼래?'
        }));
        currentTurn = null;
        opts.onStreaming(false);
        opts.onScroll();
      } else if (ev.type === 'stopped') {
        if (currentTurn) {
          if (!currentTurn.text) ui.clear(currentTurn.bubble);
          currentTurn.bubble.appendChild(ui.el('p', { className: 'msg-stopped', text: '여기서 멈췄어.' }));
          currentTurn = null;
        }
        opts.onStreaming(false);
        opts.onScroll();
      }
    }

    // 새 대화 시작 시 진행 중인 턴과 승인 목록을 비운다.
    function reset() {
      currentTurn = null;
      approvalCards.clear();
    }

    return { handleEvent: handleEvent, reset: reset };
  }

  root.CEmongChatStream = { createStreamController: createStreamController };
})(window);
