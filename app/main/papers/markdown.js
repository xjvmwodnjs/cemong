'use strict';
const { esc, clean } = require('./xml');
const { decodeEntities } = require('../ingest/mime');

function inline(line) {
  const runs = [];
  const letters = /\\([\\*_|])/g;
  let b = false, i = false, at = 0;
  const markers = [...line.matchAll(/\\.|[*_]+/g)].filter(([token]) => /^[*_]{1,3}$/.test(token) && new Set(token).size === 1);
  const paired = new Set(), waiting = new Map();
  for (const { 0: token, index } of markers) {
    if (waiting.has(token) && !/\s/.test(line[index - 1] ?? ' ')) {
      paired.add(waiting.get(token));
      paired.add(index);
      waiting.delete(token);
    } else if (line[index + token.length] && !/\s/.test(line[index + token.length])) waiting.set(token, index);
  }
  function push(text) { if (text) runs.push({ text: decodeEntities(text.replace(letters, '$1')), b, i }); }
  for (const { 0: token, index } of markers) {
    if (!paired.has(index)) continue;
    push(line.slice(at, index));
    if (token.length >= 2) b = !b;
    if (token.length !== 2) i = !i;
    at = index + token.length;
  }
  push(line.slice(at));
  return { text: runs.map((r) => r.text).join(''), ...(runs.some((r) => r.b || r.i) ? { runs } : {}) };
}

function pipe(line) {
  const cells = [];
  let cell = '', split = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '\\' && line[i + 1] === '|') { cell += '|'; i += 1; }
    else if (ch === '|') { cells.push(cell.trim()); cell = ''; split = true; }
    else cell += ch;
  }
  if (!split) return null;
  cells.push(cell.trim());
  if (line.trimStart().startsWith('|')) cells.shift();
  if (!cell.trim() && line.trimEnd().endsWith('|')) cells.pop();
  return cells;
}

function csvRows(text) {
  const rows = [];
  let row = [], value = '', quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { value += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else value += ch;
    } else if (ch === '"' && !value) quoted = true;
    else if (ch === ',') { row.push(value); value = ''; }
    else if (ch === '\n' || ch === '\r') {
      rows.push([...row, value]);
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row = []; value = '';
    } else value += ch;
  }
  if (row.length || value || text.endsWith('"')) rows.push([...row, value]);
  return rows;
}

const heading = /^(#{1,4})[ \t]+(.+)/;
const bullet = /^([ \t]*)([-+*]|\d{1,9}[.)])[ \t]+(.+)/;
const rule = /^(?:-{3,}|\*{3,}|_{3,})$/;
const fence = /^ {0,3}([~]{3,}|[\x60]{3,})/;
const separator = (cells) => cells?.length && cells.every((x) => /^:?-{3,}:?$/.test(x));

function markdown(value, formulas = false) {
  const lines = clean(value).replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'p', ...inline(paragraph.join('\n')) });
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i], trimmed = line.trim();
    if (!trimmed) { flush(); continue; }
    const code = fence.exec(line);
    const h = heading.exec(line), li = bullet.exec(line);
    const cells = pipe(line);
    if (code) {
      flush();
      const body = [];
      while (++i < lines.length) {
        const end = fence.exec(lines[i]);
        if (end && end[1][0] === code[1][0] && end[1].length >= code[1].length && !lines[i].slice(end[0].length).trim()) break;
        body.push(lines[i]);
      }
      blocks.push({ type: 'p', text: body.join('\n'), code: true });
    } else if (h) {
      flush();
      blocks.push({ type: 'h', level: h[1].length, ...inline(h[2].trim()) });
    } else if (rule.test(trimmed)) {
      flush();
      blocks.push({ type: 'p', text: '', rule: true });
    } else if (li) {
      flush();
      blocks.push({ type: 'li', level: Math.min(2, Math.floor(li[1].replaceAll('\t', '  ').length / 2)), ordered: /^\d/.test(li[2]), ...inline(li[3]) });
    } else if (trimmed.startsWith('>')) {
      flush();
      const quote = trimmed.slice(1).trimStart();
      blocks.push(/^메모\s*:/.test(quote) ? { type: 'note', text: quote.replace(/^메모\s*:\s*/, '') } : { type: 'p', ...inline(quote), quote: true });
    } else if (cells?.length && (separator(pipe(lines[i + 1] ?? '')) || (trimmed.startsWith('|') && pipe(lines[i + 1] ?? '')))) {
      flush();
      const convert = (row) => row.map((cell) => formulas && cell.startsWith('=') ? cell : inline(cell).text);
      const rows = [convert(cells)];
      if (separator(pipe(lines[i + 1] ?? ''))) i += 1;
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (heading.test(next) || bullet.test(next) || next.trimStart().startsWith('>') || fence.test(next)) break;
        const row = pipe(next);
        if (!row?.length) break;
        rows.push(convert(row));
        i += 1;
      }
      blocks.push({ type: 'table', rows, head: true });
    } else paragraph.push(trimmed);
  }
  flush();
  return blocks;
}

function tables(text) {
  const parsed = markdown(text, true);
  const rows = [];
  for (const block of parsed) {
    if (block.type === 'table') rows.push(block.rows);
    else if (block.type === 'p' && !block.code && !block.quote && block.text) {
      const csv = csvRows(block.text);
      if (csv.length) rows.push(csv);
    }
  }
  return rows;
}
function sheets(text) {
  const groups = [{ name: 'Sheet1', lines: [] }];
  let code = '';
  for (const line of clean(text).replace(/\r\n?/g, '\n').split('\n')) {
    const marker = fence.exec(line)?.[1];
    if (marker && (!code || (marker[0] === code[0] && marker.length >= code.length))) code = code ? '' : marker;
    const name = !code && /^##[ \t]+(.+)$/.exec(line)?.[1];
    if (name) groups.push({ name: inline(name.trim()).text, lines: [] });
    else groups.at(-1).lines.push(line);
  }
  if (groups.length > 1 && !groups[0].lines.join('').trim()) groups.shift();
  return groups.map(({ name, lines }) => ({ name, tables: tables(lines.join('\n')) }));
}

function asText(blocks) {
  return blocks.map((b) => b.type === 'table' ? b.rows.map((r) => r.join('\t')).join('\n')
    : b.type === 'li' ? '  '.repeat(b.level) + (b.ordered ? '1. ' : '• ') + b.text : b.rule ? '---' : b.text).join('\n');
}
function asHtml(blocks, title) {
  const rich = (b) => b.runs ? b.runs.map((r) => {
    const s = esc(r.text);
    return (r.b ? '<strong>' : '') + (r.i ? '<em>' : '') + s + (r.i ? '</em>' : '') + (r.b ? '</strong>' : '');
  }).join('') : esc(b.text);
  const body = [];
  const list = [];
  function close(depth) {
    while (list.length > depth) body.push('</li></' + list.pop() + '>');
  }
  for (const b of blocks) {
    if (b.type === 'li') {
      const depth = Math.min(b.level + 1, list.length + 1);
      const tag = b.ordered ? 'ol' : 'ul';
      close(depth);
      if (list.length === depth && list.at(-1) !== tag) close(depth - 1);
      if (list.length < depth) { list.push(tag); body.push('<' + tag + '><li>'); }
      else body.push('</li><li>');
      body.push(rich(b));
      continue;
    }
    close(0);
    if (b.type === 'table') {
      body.push('<table>' + b.rows.map((row, i) => {
        const tag = i === 0 && b.head ? 'th' : 'td';
        return '<tr>' + row.map((v) => '<' + tag + '>' + esc(v) + '</' + tag + '>').join('') + '</tr>';
      }).join('') + '</table>');
    } else if (b.rule) body.push('<hr>');
    else if (b.code) body.push('<pre><code>' + esc(b.text) + '</code></pre>');
    else {
      const tag = b.type === 'h' ? 'h' + b.level : b.quote ? 'blockquote' : 'p';
      body.push('<' + tag + '>' + rich(b).replaceAll('\n', '<br>') + '</' + tag + '>');
    }
  }
  close(0);
  return '<!doctype html><html lang="ko"><meta charset="utf-8"><title>' + esc(title) + '</title><body>' + body.join('\n') + '</body></html>';
}
function asCsv(rows) {
  return '\ufeff' + rows.map((row) => row.map((v) => {
    const safe = /^\s*[=+\-@]/.test(v) ? "'" + v : v;
    return /[",\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
  }).join(',')).join('\r\n');
}
module.exports = { markdown, sheets, tables, csvRows, asText, asHtml, asCsv };
