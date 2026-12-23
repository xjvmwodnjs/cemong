/* 안전한 마크다운 DOM 렌더러: 굵게, 목록, 코드, 표만 만들고 링크는 글자로만 표시 */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;

  // 인라인 요소(굵게, 인라인 코드, 글자 전용 링크)를 안전하게 노드로 쪼갠다.
  function renderInline(text) {
    const frag = document.createDocumentFragment();
    const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[([^\]]+)\]\(([^)\s]+)\))/g;
    let last = 0;
    let match;

    while ((match = pattern.exec(text)) !== null) {
      if (match.index > last) {
        frag.appendChild(document.createTextNode(text.slice(last, match.index)));
      }
      const token = match[0];
      if (token.startsWith('`')) {
        frag.appendChild(ui.el('code', { className: 'md-inline-code', text: token.slice(1, -1) }));
      } else if (token.startsWith('**')) {
        frag.appendChild(ui.el('strong', { text: token.slice(2, -2) }));
      } else {
        const label = match[2];
        const url = match[3];
        const plain = label && label !== url ? label + ' (' + url + ')' : url;
        frag.appendChild(ui.el('span', { className: 'md-link-text', text: plain }));
      }
      last = pattern.lastIndex;
    }

    if (last < text.length) {
      frag.appendChild(document.createTextNode(text.slice(last)));
    }
    return frag;
  }

  // 마크다운 표의 한 행을 셀 배열로 나눈다.
  function parseTableRow(line) {
    const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return trimmed.split('|').map((cell) => cell.trim());
  }

  // 마크다운 표의 구분선(|---|---|)인지 판별한다.
  function isTableDivider(line) {
    const t = line.trim();
    if (!t.includes('-')) return false;
    return /^\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(t);
  }

  // 코드 블록 DOM과 복사 버튼을 만든다.
  function createCodeBlock(lang, codeText) {
    const copyBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-ghost btn-sm',
      text: '복사',
      onClick: async () => {
        if (root.cemong && root.cemong.app && root.cemong.app.copy) {
          await root.cemong.app.copy(codeText);
        }
        copyBtn.textContent = '복사됨';
        setTimeout(() => { copyBtn.textContent = '복사'; }, 1400);
      }
    });

    return ui.el(
      'div',
      { className: 'md-code-wrap' },
      ui.el('div', { className: 'md-code-head' }, ui.el('span', { text: lang || '코드' }), copyBtn),
      ui.el('pre', { className: 'md-code' }, ui.el('code', { text: codeText }))
    );
  }

  // 모델 답변 문자열을 innerHTML 없이 안전한 DOM Fragment로 변환한다.
  function render(source) {
    const frag = document.createDocumentFragment();
    const lines = String(source || '').replace(/\r\n/g, '\n').split('\n');
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // 1) 코드 펜스 블록
      if (line.trim().startsWith('```')) {
        const lang = line.trim().slice(3).trim();
        const buf = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          buf.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        frag.appendChild(createCodeBlock(lang, buf.join('\n')));
        continue;
      }

      // 2) 빈 줄 건너뛰기
      if (!line.trim()) {
        i += 1;
        continue;
      }

      // 3) 표 블록
      if (line.includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
        const headers = parseTableRow(line);
        const theadRow = ui.el('tr', null, ...headers.map((h) => ui.el('th', null, renderInline(h))));
        const tbody = ui.el('tbody');
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          const cells = parseTableRow(lines[i]);
          const tr = ui.el('tr');
          for (let c = 0; c < headers.length; c += 1) {
            tr.appendChild(ui.el('td', null, renderInline(cells[c] || '')));
          }
          tbody.appendChild(tr);
          i += 1;
        }
        frag.appendChild(
          ui.el('div', { className: 'md-table-wrap' },
            ui.el('table', { className: 'md-table' }, ui.el('thead', null, theadRow), tbody)
          )
        );
        continue;
      }

      // 4) 제목 줄(#, ##, ###)
      const headMatch = /^(#{1,3})\s+(.+)$/.exec(line.trim());
      if (headMatch) {
        frag.appendChild(ui.el('div', { className: 'md-h' }, renderInline(headMatch[2])));
        i += 1;
        continue;
      }

      // 5) 순서 없는 목록
      if (/^\s*[-*•]\s+/.test(line)) {
        const ul = ui.el('ul', { className: 'md-list' });
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          const itemText = lines[i].replace(/^\s*[-*•]\s+/, '');
          ul.appendChild(ui.el('li', null, renderInline(itemText)));
          i += 1;
        }
        frag.appendChild(ul);
        continue;
      }

      // 6) 순서 있는 목록
      if (/^\s*\d+\.\s+/.test(line)) {
        const ol = ui.el('ol', { className: 'md-list' });
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const itemText = lines[i].replace(/^\s*\d+\.\s+/, '');
          ol.appendChild(ui.el('li', null, renderInline(itemText)));
          i += 1;
        }
        frag.appendChild(ol);
        continue;
      }

      // 7) 일반 문단(연속된 보통 줄을 줄바꿈으로 합친다)
      const para = ui.el('p', { className: 'md-p' });
      let firstLine = true;
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith('```') &&
        !/^(#{1,3})\s+/.test(lines[i].trim()) &&
        !/^\s*[-*•]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !(lines[i].includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1]))
      ) {
        if (!firstLine) para.appendChild(document.createElement('br'));
        para.appendChild(renderInline(lines[i]));
        firstLine = false;
        i += 1;
      }
      frag.appendChild(para);
    }

    return frag;
  }

  root.CEmongMarkdown = { render: render };
})(window);
