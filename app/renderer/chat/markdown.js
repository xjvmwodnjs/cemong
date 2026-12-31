/* 안전한 마크다운 DOM 렌더러 + 메일용 평문 변환, 영어 판별, 할 일 제목 추출 */
(function (root) {
  'use strict';

  const ui = root && root.CEmongUI;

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
        copyBtn.textContent = '복사했어';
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

      if (!line.trim()) {
        i += 1;
        continue;
      }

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

      const headMatch = /^(#{1,3})\s+(.+)$/.exec(line.trim());
      if (headMatch) {
        frag.appendChild(ui.el('div', { className: 'md-h' }, renderInline(headMatch[2])));
        i += 1;
        continue;
      }

      if (/^\s*[-*•]\s+/.test(line)) {
        const ul = ui.el('ul', { className: 'md-list' });
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          const box = /^\s*[-*•]\s+\[([ xX])\]\s+(.*)$/.exec(lines[i]);
          const itemText = box ? box[2] : lines[i].replace(/^\s*[-*•]\s+/, '');
          ul.appendChild(ui.el('li', box ? { className: 'md-task' + (box[1] === ' ' ? '' : ' is-done') } : null, renderInline(itemText)));
          i += 1;
        }
        frag.appendChild(ul);
        continue;
      }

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

      // 인용("> "). 겹친 기호도 한 번에 떼어 안쪽을 한 겹으로 그린다.
      if (/^\s*>/.test(line)) {
        const quoted = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) { quoted.push(lines[i].replace(/^(?:\s*>)+\s?/, '')); i += 1; }
        frag.appendChild(ui.el('blockquote', { className: 'md-quote' }, render(quoted.join('\n'))));
        continue;
      }

      const para = ui.el('p', { className: 'md-p' });
      let firstLine = true;
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith('```') &&
        !/^(#{1,3})\s+/.test(lines[i].trim()) &&
        !/^\s*(?:[-*•]\s+|>)/.test(lines[i]) &&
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

  // 글을 쓰는 도중에, 뒤에 무엇이 와도 모양이 바뀌지 않는 데까지의 위치. from은 앞서 받은 위치다.
  // 빈 줄은 문단·목록·표를 끝낸다. 코드 칸 안의 빈 줄만 예외다.
  function settledEnd(text, from) {
    let end = from;
    let fence = false;
    for (let at = from; ;) {
      const next = text.indexOf('\n', at);
      if (next < 0) return end;
      const line = text.slice(at, next).trim();
      at = next + 1;
      if (line.startsWith('```')) fence = !fence;
      else if (!line && !fence) end = at;
    }
  }

  // 인라인 마크다운 기호를 제거해 메일에 바로 붙여 넣기 좋은 줄로 바꾼다.
  function stripInlineMarkdown(line) {
    return String(line || '')
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => (label && label !== url ? label + ' (' + url + ')' : url))
      .replace(/`([^`\n]+)`/g, '$1')
      .replace(/\*\*([^*\n]+)\*\*/g, '$1')
      .replace(/__([^_\n]+)__/g, '$1')
      .replace(/~~([^~\n]+)~~/g, '$1')
      .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1$2')
      .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, '$1$2');
  }

  // 메일에 바로 붙여 넣어도 깨지지 않게 마크다운 기호만 걷어낸다.
  function stripMarkdownForMail(source) {
    const lines = String(source || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let inFence = false;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (line.trim().startsWith('```')) {
        inFence = !inFence;
        continue;
      }
      if (inFence) {
        out.push(line.replace(/\s+$/, ''));
        continue;
      }
      if (isTableDivider(line)) continue;
      if (line.includes('|') && /^\s*\|?[^|]+\|/.test(line)) {
        const nextIsDiv = i + 1 < lines.length && isTableDivider(lines[i + 1]);
        const prevWasTable = i > 0 && (isTableDivider(lines[i - 1]) || lines[i - 1].includes('|'));
        if (nextIsDiv || prevWasTable) {
          out.push(parseTableRow(line).map(stripInlineMarkdown).join(' | '));
          continue;
        }
      }
      let clean = line
        .replace(/^\s*#{1,6}\s+/, '')
        .replace(/^\s*>\s?/, '')
        .replace(/^(\s*)[*•]\s+/, '$1- ');
      clean = stripInlineMarkdown(clean).replace(/\s+$/, '');
      out.push(clean);
    }

    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  // 이미 영어로 쓰인 답변인지 판별해 "영어로/한국어로" 버튼 라벨을 정한다.
  function isMostlyEnglish(text) {
    const clean = String(text || '').replace(/https?:\/\/\S+/g, ' ').replace(/`[^`\n]+`/g, ' ');
    const latin = (clean.match(/[A-Za-z]/g) || []).length;
    const hangul = (clean.match(/[\uAC00-\uD7A3\u3131-\u318E]/g) || []).length;
    if (latin < 12) return false;
    return latin / (latin + hangul) >= 0.75;
  }

  // 답변 본문에서 할 일 제목으로 쓰기 좋은 한 줄을 골라 80자 안으로 줄인다.
  function extractTodoTitle(source) {
    const plain = stripMarkdownForMail(source);
    const lines = plain.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) return '확인할 일';
    const bullet = lines.find((l) => /^([-•]|\d+\.)\s+/.test(l));
    let picked = bullet ? bullet.replace(/^([-•]|\d+\.)\s+/, '').trim() : lines[0];
    if (!bullet && lines.length > 1 && /(정리해 봤어|정리했어|요약했어|안내해 줄게|초안이야)[:!.]?$/.test(picked)) {
      picked = lines[1];
    }
    picked = picked.replace(/\s+/g, ' ').trim();
    return picked.length > 80 ? picked.slice(0, 79).trim() + '…' : picked;
  }

  const exported = {
    render: render,
    settledEnd: settledEnd,
    stripMarkdownForMail: stripMarkdownForMail,
    isMostlyEnglish: isMostlyEnglish,
    extractTodoTitle: extractTodoTitle
  };

  if (root && typeof root === 'object') root.CEmongMarkdown = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
