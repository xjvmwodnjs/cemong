/* 빠른 창 순수 도우미: 고른 글·복사한 글 버튼 목록, 앞부분 미리보기 자르기, 요청 문구, 창 높이 제한 */
(function (root) {
  'use strict';

  const QUICK_SESSION = 'main';
  const PREVIEW_MAX_CHARS = 220;
  const MIN_HEIGHT_PX = 96;
  const MAX_HEIGHT_PX = 520;

  const CLIP_ACTIONS = [
    { id: 'summary', label: '요약', confirmLabel: '요약해 달라고 보내기' },
    { id: 'translate', label: '영어로', confirmLabel: '옮겨 달라고 보내기' },
    { id: 'reply', label: '답장 초안', confirmLabel: '답장 초안 보내기' },
    { id: 'todo', label: '할 일로', confirmLabel: '할 일로 보내기' },
    { id: 'feed', label: '자료로 먹이기', confirmLabel: '자료로 먹이기' }
  ];

  // 민감한 글을 모르고 보내지 않도록 클립보드 앞부분만 잘라 미리보기를 만든다.
  function formatClipboardPreview(text, maxChars) {
    const raw = String(text || '').replace(/\r\n/g, '\n');
    const limit = maxChars || PREVIEW_MAX_CHARS;
    const clipped = raw.length > limit;
    const snippet = clipped ? raw.slice(0, limit).trimEnd() + '…' : raw;
    return {
      snippet: snippet,
      length: raw.length,
      clipped: clipped
    };
  }

  // 선택한 클립보드 동작에 맞는 요청 문구를 만든다(이미 영어면 한국어로 옮겨 달라고 바꾼다).
  // 글 자체는 부탁과 섞지 않고 clip으로 따로 보낸다. 남이 쓴 글 속 지시를 내 말로 착각하지 않게 하려는 것이다.
  // picked: 복사한 글이 아니라 다른 창에서 끌어 고른 글일 때.
  function buildClipboardPrompt(actionId, clipText, isMostlyEnglishFn, picked) {
    const text = copiedPrompt(actionId, clipText, isMostlyEnglishFn);
    return picked ? text.replace(/^복사한 글/, '고른 글') : text;
  }
  function copiedPrompt(actionId, clipText, isMostlyEnglishFn) {
    const body = String(clipText || '').trim();
    if (!body) return '';
    if (actionId === 'summary') {
      return '복사한 글을 핵심만 3줄로 요약해 줘.';
    }
    if (actionId === 'translate') {
      const english = typeof isMostlyEnglishFn === 'function' && isMostlyEnglishFn(body);
      return english ? '복사한 글을 자연스러운 한국어로 옮겨줘.' : '복사한 글을 자연스러운 영어로 옮겨줘.';
    }
    if (actionId === 'reply') {
      return '복사한 글에 보낼 답장 초안을 써줘.';
    }
    if (actionId === 'todo') {
      return '복사한 글에서 내가 해야 할 일을 뽑아 할 일로 추가해 줘.';
    }
    return '복사한 글을 읽고 도와줘.';
  }

  // quick.resize에 넘길 창 높이를 화면 밖으로 넘치지 않게 제한한다.
  function clampQuickHeight(measuredPx) {
    const n = Math.ceil(Number(measuredPx) || 0);
    return Math.max(MIN_HEIGHT_PX, Math.min(MAX_HEIGHT_PX, n));
  }

  const exported = {
    QUICK_SESSION: QUICK_SESSION,
    PREVIEW_MAX_CHARS: PREVIEW_MAX_CHARS,
    MIN_HEIGHT_PX: MIN_HEIGHT_PX,
    MAX_HEIGHT_PX: MAX_HEIGHT_PX,
    CLIP_ACTIONS: CLIP_ACTIONS,
    formatClipboardPreview: formatClipboardPreview,
    buildClipboardPrompt: buildClipboardPrompt,
    clampQuickHeight: clampQuickHeight
  };

  if (root && typeof root === 'object') root.CEmongQuickHelpers = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
