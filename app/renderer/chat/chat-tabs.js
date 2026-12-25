/* 대화창의 보조 탭: 할 일(추가·완료·마감일)과 먹인 자료(검색·미리보기·삭제·이슈 요청) */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const api = root.cemong;

  // 자료 종류 코드를 짧은 한국어 라벨로 바꾼다.
  function feedKindLabel(kind) {
    const map = { mail: '메일', file: '파일', text: '글', chat: '대화' };
    return map[kind] || '자료';
  }

  // 할 일 탭과 먹인 자료 탭을 초기화하고 갱신 함수를 돌려준다.
  function init(callbacks) {
    let issueTerm = '이슈';
    const cb = callbacks || {};
    const todoForm = document.getElementById('todoAddForm');
    const todoTitleInput = document.getElementById('todoTitleInput');
    const todoDueInput = document.getElementById('todoDueInput');
    const todoCustomerInput = document.getElementById('todoCustomerInput');
    const todoListEl = document.getElementById('todoList');
    const filterBtns = Array.from(document.querySelectorAll('[data-todo-filter]'));

    const feedSearchInput = document.getElementById('feedSearchInput');
    const feedSearchIcon = document.getElementById('feedSearchIcon');
    const btnFeedAddFile = document.getElementById('btnFeedAddFile');
    const feedPreviewEl = document.getElementById('feedPreview');
    const feedListEl = document.getElementById('feedList');

    if (feedSearchIcon) feedSearchIcon.appendChild(ui.icon('search', 15));

    let todoFilter = 'open';
    let selectedFeedId = null;
    let confirmDeleteFeedId = null;
    let searchTimer = null;
    const waiting = new Map(); // 안 보이는 탭의 목록은 그 탭을 열 때 그린다

    // 바꾼 것을 알리고 "되돌리기"를 붙인다.
    const tellUndo = (message, res) => { if (cb.onToast) ui.toastUndo(cb.onToast, message, res && res.undo); };

    function draw(listEl, paint) {
      if (listEl.closest('[hidden]')) waiting.set(listEl, paint); else { waiting.delete(listEl); paint(); }
    }
    function shown() {
      for (const [listEl, paint] of [...waiting]) draw(listEl, paint);
    }

    // 할 일 목록을 불러와 화면과 탭 배지를 갱신한다.
    async function loadTodos() {
      if (!api || !api.todo) return;
      const openTask = api.todo.list({ status: 'open' });
      const [listRes, openRes] = await Promise.all([
        todoFilter === 'open' ? openTask : api.todo.list({ status: todoFilter === 'all' ? undefined : todoFilter }),
        openTask
      ]);
      if (cb.onTodoCount && openRes && openRes.ok) {
        cb.onTodoCount((openRes.items || []).length);
      }
      if (!listRes || listRes.ok === false) {
        draw(todoListEl, () => {
          ui.clear(todoListEl);
          todoListEl.appendChild(ui.el('p', { className: 'sub-empty', text: (listRes && listRes.error) || '할 일을 못 불러왔어. 잠시 뒤 다시 열어봐.' }));
        });
        return;
      }
      draw(todoListEl, () => renderTodos(listRes.items || []));
    }

    // 할 일 항목 배열을 카드 목록으로 그린다.
    function renderTodos(items) {
      ui.clear(todoListEl);
      if (items.length === 0) {
        const msg = todoFilter === 'done'
          ? '아직 끝낸 할 일이 없어.'
          : '등록된 할 일이 없어. 위에 적거나 대화로 시켜봐!';
        todoListEl.appendChild(ui.el('p', { className: 'sub-empty', text: msg }));
        return;
      }

      for (const item of items) {
        const isDone = item.status === 'done';
        const dueInfo = ui.formatDue(item.due);
        const checkbox = ui.el('input', {
          type: 'checkbox',
          className: 'todo-check',
          checked: isDone,
          'aria-label': item.title + (isDone ? ' 완료 취소' : ' 완료 표시'),
          onChange: async () => {
            const nextStatus = checkbox.checked ? 'done' : 'open';
            const res = await api.todo.update(item.id, { status: nextStatus });
            if (res && res.ok === false && cb.onToast) {
              cb.onToast(res.error || '할 일 상태를 못 바꿨어. 다시 눌러봐.', 'error');
            } else if (nextStatus === 'done') tellUndo('다 했구나! 멋지다.', res);
            loadTodos();
          }
        });

        const metaRow = ui.el('div', { className: 'todo-meta' });
        if (item.customer) {
          metaRow.appendChild(ui.el('span', { className: 'badge badge-cream', text: item.customer }));
        }
        if (dueInfo) {
          metaRow.appendChild(ui.el('span', {
            className: dueInfo.urgent && !isDone ? 'badge badge-warn' : 'badge',
            text: dueInfo.label
          }));
        }
        const dateInput = ui.el('input', {
          type: 'date',
          className: 'input todo-date-edit',
          value: item.due ? String(item.due).slice(0, 10) : '',
          'aria-label': item.title + ' 마감일 변경',
          onChange: async () => {
            const res = await api.todo.update(item.id, { due: dateInput.value || null });
            if (res && res.ok === false) { if (cb.onToast) cb.onToast(res.error || '마감일을 못 바꿨어.', 'error'); } else tellUndo(dateInput.value ? '마감일을 바꿨어.' : '마감일을 지웠어.', res);
            loadTodos();
          }
        });
        metaRow.appendChild(dateInput);

        const delBtn = ui.el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-icon',
          'aria-label': item.title + ' 삭제',
          title: '삭제',
          onClick: async () => {
            const res = await api.todo.remove(item.id);
            if (res && res.ok === false && cb.onToast) {
              cb.onToast(res.error || '할 일을 못 지웠어.', 'error');
            } else tellUndo('할 일을 지웠어.', res);
            loadTodos();
          }
        }, ui.icon('trash', 14));

        const card = ui.el(
          'article',
          { className: 'item-card todo-item' + (isDone ? ' is-done' : '') },
          checkbox,
          ui.el('div', { className: 'todo-body' },
            ui.el('p', { className: 'todo-title', text: item.title }),
            metaRow
          ),
          delBtn
        );
        todoListEl.appendChild(card);
      }
    }

    // 먹인 자료 목록을 검색어로 불러와 그린다.
    async function loadFeeds() {
      if (!api || !api.feed) return;
      const query = (feedSearchInput.value || '').trim();
      const res = await api.feed.list({ query: query, limit: 50 });
      if (!res || res.ok === false) {
        draw(feedListEl, () => {
          ui.clear(feedListEl);
          feedListEl.appendChild(ui.el('p', { className: 'sub-empty', text: (res && res.error) || '먹인 자료를 못 불러왔어. 잠시 뒤 다시 확인해 봐.' }));
        });
        return;
      }
      const items = res.items || [];
      if (!query && cb.onFeedCount) cb.onFeedCount(items.length);
      draw(feedListEl, () => renderFeeds(items, query));
    }

    // 먹인 자료 카드를 그린다.
    function renderFeeds(items, query) {
      ui.clear(feedListEl);
      if (items.length === 0) {
        const msg = query
          ? '"' + query + '"에 맞는 자료가 없어. 다른 단어로 찾아볼래?'
          : '아직 먹인 자료가 없어. 문서, 메일, PDF, 캡처한 그림, 긴 글을 끌어다 놔봐!';
        feedListEl.appendChild(ui.el('p', { className: 'sub-empty', text: msg }));
        return;
      }

      for (const item of items) {
        const card = ui.el(
          'article',
          {
            className: 'item-card feed-card' + (selectedFeedId === item.id ? ' is-selected' : ''),
            tabindex: '0',
            role: 'button',
            'aria-label': item.title + ' 미리보기 열기',
            onClick: () => openFeedPreview(item.id),
            onKeydown: (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openFeedPreview(item.id);
              }
            }
          },
          ui.el('div', { className: 'feed-head' },
            ui.el('p', { className: 'feed-title', text: item.title || '제목 없는 자료' }),
            ui.el('span', { className: 'badge', text: feedKindLabel(item.kind) })
          ),
          ui.el('p', { className: 'feed-snippet', text: (item.text || '').slice(0, 140) })
        );
        feedListEl.appendChild(card);
      }
    }

    // 선택한 자료 원문을 안전하게 미리보기로 띄우고 이슈 만들기·삭제 버튼을 제공한다.
    async function openFeedPreview(id) {
      if (!api || !api.feed) return;
      selectedFeedId = id;
      confirmDeleteFeedId = null;
      const res = await api.feed.get(id);
      if (!res || res.ok === false || !res.item) {
        if (cb.onToast) cb.onToast((res && res.error) || '자료 내용을 못 열었어.', 'error');
        return;
      }
      renderFeedPreview(res.item);
      loadFeeds();
    }

    // 자료 미리보기 패널 내용을 조립한다.
    function renderFeedPreview(item) {
      ui.clear(feedPreviewEl);
      feedPreviewEl.classList.remove('hidden');

      const closeBtn = ui.el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-icon',
        'aria-label': '미리보기 닫기',
        onClick: () => {
          selectedFeedId = null;
          confirmDeleteFeedId = null;
          feedPreviewEl.classList.add('hidden');
          loadFeeds();
        }
      }, ui.icon('close', 14));

      // 계약: app.open('team')이나 team.draft를 직접 부르지 않고 chat.send로 요청한다.
      const issueBtn = ui.el('button', {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        text: '이걸로 ' + issueTerm + ' 만들기',
        onClick: () => {
          if (cb.onRequestIssueFromFeed) {
            cb.onRequestIssueFromFeed(item);
          }
        }
      });

      const actions = ui.el('div', { className: 'feed-preview-actions' }, issueBtn);

      if (confirmDeleteFeedId === item.id) {
        actions.appendChild(ui.el('button', {
          type: 'button',
          className: 'btn btn-danger btn-sm',
          text: '진짜 지우기',
          onClick: async () => {
            const delRes = await api.feed.remove(item.id);
            if (delRes && delRes.ok === false && cb.onToast) {
              cb.onToast(delRes.error || '자료를 못 지웠어.', 'error');
              return;
            }
            selectedFeedId = null;
            confirmDeleteFeedId = null;
            feedPreviewEl.classList.add('hidden');
            tellUndo('자료를 지웠어.', delRes);
            loadFeeds();
          }
        }));
        actions.appendChild(ui.el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          text: '취소',
          onClick: () => {
            confirmDeleteFeedId = null;
            renderFeedPreview(item);
          }
        }));
      } else {
        actions.appendChild(ui.el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          text: '삭제',
          onClick: () => {
            confirmDeleteFeedId = item.id;
            renderFeedPreview(item);
          }
        }));
      }

      feedPreviewEl.appendChild(ui.el('div', { className: 'feed-preview-head' },
        ui.el('p', { className: 'feed-preview-title', text: item.title || '제목 없는 자료' }),
        closeBtn
      ));
      feedPreviewEl.appendChild(ui.el('pre', { className: 'feed-preview-body', text: item.text || '' }));
      feedPreviewEl.appendChild(actions);
    }

    todoForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = todoTitleInput.value.trim();
      if (!title || !api || !api.todo) return;
      const res = await api.todo.add({
        title: title,
        due: todoDueInput.value || null,
        customer: todoCustomerInput.value.trim()
      });
      if (res && res.ok === false) {
        if (cb.onToast) cb.onToast(res.error || '할 일을 못 넣었어. 다시 시도해 봐.', 'error');
        return;
      }
      todoTitleInput.value = '';
      todoDueInput.value = '';
      todoCustomerInput.value = '';
      if (cb.onToast) cb.onToast('할 일에 적어뒀어!');
      loadTodos();
    });

    for (const btn of filterBtns) {
      btn.addEventListener('click', () => {
        todoFilter = btn.dataset.todoFilter || 'open';
        for (const b of filterBtns) b.classList.toggle('is-active', b === btn);
        loadTodos();
      });
    }

    feedSearchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadFeeds, 120);
    });

    if (btnFeedAddFile && cb.onPickFile) {
      btnFeedAddFile.addEventListener('click', cb.onPickFile);
    }

    loadTodos();
    loadFeeds();

    return {
      setIssueTerm: (value) => { issueTerm = value; },
      openFeed: (id) => openFeedPreview(id),
      shown: shown,
      // 바뀐 종류(data:changed의 kind)에 맞는 것만 다시 읽는다.
      refresh: (kinds) => {
        if (kinds.has('todo') || kinds.has('all')) loadTodos();
        if (kinds.has('feed') || kinds.has('all')) loadFeeds();
      },
      refreshTodos: loadTodos,
      refreshFeeds: loadFeeds
    };
  }

  root.CEmongChatTabs = { init: init };
})(window);
