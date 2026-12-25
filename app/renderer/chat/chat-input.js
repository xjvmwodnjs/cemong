/* 대화창 입력 보조: 키보드(IME·위화살표 이력·Esc), 긴 글 붙여넣기 제안, 파일·글 끌어놓기 */
(function (root) {
  'use strict';

  const LONG_PASTE_CHARS = 360;
  const LONG_PASTE_LINES = 8;

  // 입력창·단축키·드래그앤드롭 이벤트를 한곳에서 연결한다.
  function bindChatInput(opts) {
    const api = opts.api;
    const chatInput = opts.chatInput;
    const composerForm = opts.composerForm;
    const pasteSuggest = opts.pasteSuggest;
    const btnFeedPaste = opts.btnFeedPaste;
    const btnKeepPaste = opts.btnKeepPaste;
    const btnStop = opts.btnStop;
    const btnAttach = opts.btnAttach;
    const fileInput = opts.fileInput;
    const dropOverlay = opts.dropOverlay;

    let isComposing = false;
    let typingTimer = null;
    let pendingPasteText = '';
    let dragDepth = 0;
    let sentHistory = [];
    let historyIdx = -1;

    // 입력창 높이를 글 줄 수에 맞춰 조절한다.
    function autoResize() {
      chatInput.style.height = 'auto';
      chatInput.style.height = Math.min(120, Math.max(36, chatInput.scrollHeight)) + 'px';
    }

    // 긴 글 붙여넣기 제안 배너를 숨긴다.
    function hidePasteSuggest() {
      pendingPasteText = '';
      pasteSuggest.classList.add('hidden');
    }

    // 위 화살표로 불러올 전송 이력을 쌓는다.
    function pushHistory(text) {
      if (!text) return;
      sentHistory.push(text);
      if (sentHistory.length > 50) sentHistory.shift();
      historyIdx = -1;
    }

    // 대화 기록 복원 시 전송 이력을 갈아 끼운다.
    function setHistory(list) {
      sentHistory = Array.isArray(list) ? list.slice(-50) : [];
      historyIdx = -1;
    }

    chatInput.addEventListener('compositionstart', () => { isComposing = true; });
    chatInput.addEventListener('compositionend', () => { isComposing = false; });
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        if (e.isComposing || isComposing || e.keyCode === 229) return;
        e.preventDefault();
        opts.onSubmit(chatInput.value);
      } else if (e.key === 'ArrowUp' && sentHistory.length > 0 && (chatInput.value === '' || historyIdx !== -1)) {
        if ((chatInput.selectionStart === 0 && chatInput.selectionEnd === 0) || historyIdx !== -1) {
          e.preventDefault();
          historyIdx = historyIdx === -1 ? sentHistory.length - 1 : Math.max(0, historyIdx - 1);
          chatInput.value = sentHistory[historyIdx];
          autoResize();
          opts.onInputChanged();
          chatInput.setSelectionRange(chatInput.value.length, chatInput.value.length);
        }
      } else if (e.key === 'ArrowDown' && historyIdx !== -1) {
        e.preventDefault();
        if (historyIdx < sentHistory.length - 1) { historyIdx += 1; chatInput.value = sentHistory[historyIdx]; }
        else { historyIdx = -1; chatInput.value = ''; }
        autoResize();
        opts.onInputChanged();
      }
    });

    chatInput.addEventListener('input', () => {
      historyIdx = -1;
      autoResize();
      opts.onInputChanged();
      if (!api || !api.chat || !api.chat.typing) return;
      api.chat.typing(chatInput.value.trim().length > 0);
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => api.chat.typing(false), 1800);
    });

    chatInput.addEventListener('paste', (e) => {
      const pasted = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
      // 엑셀 칸은 글과 그림이 함께 온다. 글이 있으면 글이 먼저다.
      if (!pasted && e.clipboardData && e.clipboardData.files.length) { e.preventDefault(); opts.onPasteFiles(e.clipboardData.files); return; }
      const lineCount = pasted ? pasted.split(/\r?\n/).length : 0;
      if (pasted && (pasted.length >= LONG_PASTE_CHARS || lineCount >= LONG_PASTE_LINES)) {
        pendingPasteText = pasted;
        pasteSuggest.classList.remove('hidden');
      }
    });

    btnFeedPaste.addEventListener('click', async () => {
      const text = pendingPasteText.trim();
      if (!text) return;
      if (!(await opts.onFeedText(text, 'paste', '붙여넣은 글'))) return;
      if (chatInput.value.includes(pendingPasteText)) {
        chatInput.value = chatInput.value.replace(pendingPasteText, '').trim();
        autoResize();
        opts.onInputChanged();
      }
      hidePasteSuggest();
    });

    btnKeepPaste.addEventListener('click', hidePasteSuggest);
    composerForm.addEventListener('submit', (e) => { e.preventDefault(); opts.onSubmit(chatInput.value); });
    btnStop.addEventListener('click', () => api && api.chat && api.chat.stop && api.chat.stop());
    btnAttach.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      if (fileInput.files && fileInput.files.length > 0) { opts.onFeedFiles(fileInput.files); fileInput.value = ''; }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.isComposing || isComposing) return;
      if (opts.onEscape && opts.onEscape()) e.preventDefault();
    });

    window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth += 1; dropOverlay.classList.remove('hidden'); });
    window.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
    window.addEventListener('dragleave', (e) => { e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) dropOverlay.classList.add('hidden'); });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      dropOverlay.classList.add('hidden');
      const dt = e.dataTransfer;
      if (!dt) return;
      if (dt.files && dt.files.length > 0) opts.onFeedFiles(dt.files);
      else {
        const text = dt.getData('text/plain');
        if (text && text.trim()) opts.onFeedText(text.trim(), 'drop', '끌어온 글');
      }
    });

    return {
      autoResize: autoResize,
      hidePasteSuggest: hidePasteSuggest,
      pushHistory: pushHistory,
      setHistory: setHistory
    };
  }

  root.CEmongChatInput = { bindChatInput: bindChatInput };
})(window);
