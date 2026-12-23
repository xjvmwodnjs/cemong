/* 답변 아래 보조 UI: 출처 자료 칩, 액션 버튼(복사/취소/더 짧게/영어로·한국어로/할 일로), 오류 다시 해보기 */
(function (root) {
  'use strict';

  // 참고한 먹인 자료 출처 버튼을 답 아래에 작게 붙인다.
  function buildSourcesBar(sources, opts) {
    const ui = opts.ui || root.CEmongUI;
    if (!Array.isArray(sources) || sources.length === 0) return null;
    const valid = sources.filter((s) => s && s.id);
    if (valid.length === 0) return null;
    const bar = ui.el('div', { className: 'msg-sources', 'aria-label': '참고한 자료' },
      ui.el('span', { className: 'msg-sources-label', text: '자료' })
    );
    for (const src of valid) {
      bar.appendChild(ui.el('button', {
        type: 'button',
        className: 'source-pill',
        title: (src.title || '자료') + ' 열기',
        onClick: () => opts.onOpenFeed && opts.onOpenFeed(src.id)
      }, ui.icon('file', 12), ui.el('span', { className: 'source-pill-text', text: src.title || '자료' })));
    }
    return bar;
  }

  // 마지막 답변 아래 액션 버튼을 만든다. instant 답은 복사(및 undo 시 취소)만 보인다.
  function buildActionsBar(finalText, ev, opts) {
    const ui = opts.ui || root.CEmongUI;
    const md = opts.md || root.CEmongMarkdown;
    const api = opts.api;
    const bar = ui.el('div', { className: 'msg-actions', role: 'group', 'aria-label': '답변 동작' });

    const copyBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm msg-action-btn',
      text: '복사',
      onClick: async () => {
        const mailText = md.stripMarkdownForMail(finalText);
        if (api && api.app && api.app.copy) await api.app.copy(mailText);
        else if (root.navigator && root.navigator.clipboard) {
          try { await root.navigator.clipboard.writeText(mailText); } catch (_) { /* 무시 */ }
        }
        copyBtn.textContent = '복사했어';
        copyBtn.classList.add('is-done');
        setTimeout(() => {
          copyBtn.textContent = '복사';
          copyBtn.classList.remove('is-done');
        }, 1800);
      }
    });
    bar.appendChild(copyBtn);

    if (ev && ev.undo && ev.undo.todoId) {
      const undoTodoId = ev.undo.todoId;
      const undoBtn = ui.el('button', {
        type: 'button',
        className: 'btn btn-sm msg-action-btn',
        text: '취소',
        onClick: async () => {
          if (!api || !api.todo || !api.todo.remove) return;
          undoBtn.disabled = true;
          const res = await api.todo.remove(undoTodoId);
          if (res && res.ok === false) {
            undoBtn.disabled = false;
            if (opts.onToast) opts.onToast(res.error || '취소하지 못했어.', 'error');
            return;
          }
          undoBtn.textContent = '취소했어';
          undoBtn.classList.add('is-done');
          if (opts.onToast) opts.onToast('방금 추가한 할 일을 취소했어.');
          if (opts.onTodosChanged) opts.onTodosChanged();
        }
      });
      bar.appendChild(undoBtn);
    }

    if (!ev || !ev.instant) {
      bar.appendChild(ui.el('button', {
        type: 'button',
        className: 'btn btn-sm msg-action-btn',
        text: '더 짧게',
        onClick: () => opts.onFollowUp && opts.onFollowUp('방금 답을 핵심만 남기고 더 짧게 줄여줘.')
      }));

      const alreadyEn = md.isMostlyEnglish(finalText);
      bar.appendChild(ui.el('button', {
        type: 'button',
        className: 'btn btn-sm msg-action-btn',
        text: alreadyEn ? '한국어로' : '영어로',
        onClick: () => opts.onFollowUp && opts.onFollowUp(
          alreadyEn ? '방금 답을 자연스러운 한국어로 옮겨줘.' : '방금 답을 자연스러운 영어로 옮겨줘.'
        )
      }));

      const todoBtn = ui.el('button', {
        type: 'button',
        className: 'btn btn-sm msg-action-btn',
        text: '할 일로',
        onClick: async () => {
          if (!opts.onAddTodoFromAnswer) return;
          todoBtn.disabled = true;
          const ok = await opts.onAddTodoFromAnswer(finalText);
          if (ok) {
            todoBtn.textContent = '할 일에 넣었어';
            todoBtn.classList.add('is-done');
          } else {
            todoBtn.disabled = false;
          }
        }
      });
      bar.appendChild(todoBtn);
    }

    return bar;
  }

  // 오류 안내와 같은 말·같은 자료로 다시 보내는 "다시 해보기" 버튼을 만든다.
  function buildErrorBlock(message, retryPayload, opts) {
    const ui = opts.ui || root.CEmongUI;
    const wrap = ui.el('div', { className: 'msg-error-wrap' },
      ui.el('div', {
        className: 'msg-error',
        text: message || '답변을 못 받았어. 설정에서 사내 AI 연결을 확인해 볼래?'
      })
    );
    if (retryPayload && retryPayload.text && opts.onRetry) {
      const retryBtn = ui.el('button', {
        type: 'button',
        className: 'btn btn-sm retry-btn',
        text: '다시 해보기',
        onClick: () => {
          retryBtn.disabled = true;
          opts.onRetry(retryPayload);
        }
      });
      wrap.appendChild(retryBtn);
    }
    return wrap;
  }

  const exported = {
    buildSourcesBar: buildSourcesBar,
    buildActionsBar: buildActionsBar,
    buildErrorBlock: buildErrorBlock
  };

  if (root && typeof root === 'object') root.CEmongChatActions = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
