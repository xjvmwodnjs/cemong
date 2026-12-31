/* 내용의 종류와 양을 보고 어떤 모양으로 보일지 정한다. 그리지는 않는다(blocks.js와 pile.js가 그린다).
   기능을 만드는 쪽은 줄과 칸만 준다. 회사에서 무엇을 새로 붙여도 같은 규칙으로 보인다. 규칙은 docs/SCREEN.md에 말로 적어 둔다. */
(function (root) {
  'use strict';

  // 양에 따른 규칙. 적으면 다 보이고, 많아지면 접고, 더 많아지면 거르는 칸이 생긴다.
  const AMOUNT = { all: 12, fold: 6, filter: 20, facetFrom: 8, facetMost: 8, tableFold: 10 };

  const TITLE = /^(title|name|subject|label|제목|이름|항목|건명|품명|과제|업무|할일|할 일)$/i;
  const DUE = /(due|deadline|end|기한|마감|납기|종료|예정)/i;
  const START = /(start|begin|시작|일정)/i;
  const DONE = /(percent|progress|rate|진행률|진척|달성률|비율)/i;
  const TAG = /(status|state|상태|단계|구분|종류|유형|분류|등급|priority|우선|중요|긴급|severity|kind|type|category|result|결과)$/i;
  const ID = /^(id|uid|uuid|key|_id|[a-z]+_?id|번호키)$/i;
  const GOOD = /^(완료|끝|끝남|정상|승인|승인됨|통과|합격|해결|해결됨|종료|done|ok|pass|passed|closed|resolved|success|approved|good)$/i;
  const WARN = /^(지연|지남|실패|오류|긴급|높음|상|위험|반려|보류|불합격|미해결|late|fail|failed|error|high|urgent|critical|blocked|rejected|overdue)$/i;

  const isDate = (s) => /^\d{4}[-./]\d{1,2}[-./]\d{1,2}(?:[T ]\d{1,2}:\d{2}.*)?$/.test(s);
  const isNumber = (s) => /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(s) && !/^0\d/.test(s);
  const isPercent = (s) => /^\d{1,3}(?:\.\d+)?\s*%$/.test(s);
  const blank = (v) => v === null || v === undefined || v === '';
  const say = (v) => (v === true ? '예' : v === false ? '아니오' : blank(v) ? '' : String(v));

  // 날짜로 읽기. 날짜만 있는 값은 현지 날짜다.
  function toDate(v) {
    const s = String(v || '').replace(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/, (_, y, m, d) => y + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0'));
    const at = new Date(s.length === 10 ? s + 'T00:00:00' : s.replace(' ', 'T'));
    return Number.isNaN(at.getTime()) ? null : at;
  }

  // 한 칸의 종류. 열에 여덟이 그러면 그 종류로 본다(빠진 값과 "미정"이 섞이는 일이 흔하다).
  // name: 칸 이름. 줄이 몇 개 없을 때는 이름을 보고 상태 칸인지 안다.
  function kindOf(values, name) {
    const some = values.filter((v) => !blank(v));
    if (!some.length) return 'empty';
    const texts = some.map(say);
    const most = (test) => texts.filter(test).length >= texts.length * 0.8;
    if (some.every((v) => typeof v === 'boolean')) return 'yesno';
    if (most(isDate)) return 'date';
    if (most(isPercent)) return 'percent';
    if (most(isNumber)) return 'number';
    const longest = Math.max(...texts.map((t) => t.length));
    if (longest > 60 || texts.reduce((n, t) => n + t.length, 0) / texts.length > 32) return 'long';
    const kinds = new Set(texts).size;
    if (longest <= 14 && (TAG.test(name || '') || texts.every((t) => GOOD.test(t) || WARN.test(t)) || (texts.length >= 6 && kinds <= Math.min(8, texts.length / 2)))) return 'tag';
    return 'text';
  }

  function toneOf(value) {
    const s = say(value).trim();
    return GOOD.test(s) ? 'good' : WARN.test(s) ? 'warn' : '';
  }

  // 칸마다 종류를 붙이고, 비었거나 사람이 볼 일이 없는 번호 칸은 뺀다. 모든 줄이 같은 칸은 한 번만 적는다(same).
  function readColumns(rows, columns, keep) {
    const all = (columns && columns.length ? columns : [...new Set(rows.flatMap((r) => Object.keys(r)))].map((key) => ({ key: key, label: key })))
      .map((c) => ({ key: c.key, label: c.label || c.key, kind: kindOf(rows.map((r) => r[c.key]), c.label || c.key), status: TAG.test(c.key) || TAG.test(c.label || '') })).filter((c) => c.kind !== 'empty');
    const named = all.filter((c) => TITLE.test(c.key) || TITLE.test(c.label));
    const title = named[0] || all.find((c) => c.kind === 'text' && !ID.test(c.key)) || all.find((c) => c.kind === 'long') || all[0];
    const shown = all.filter((c) => c === title || keep.includes(c.key) || !(ID.test(c.key) && all.length > 1));
    const same = rows.length > 2 ? shown.filter((c) => c !== title && !keep.includes(c.key) && new Set(rows.map((r) => say(r[c.key]))).size === 1) : [];
    // 차례를 적어 두지 않았으면 이름이 맨 앞. 표를 옆으로 밀어도 무엇의 줄인지 보인다.
    const left = shown.filter((c) => !same.includes(c));
    return { title: title, columns: columns && columns.length ? left : left.sort((a, b) => Number(b === title) - Number(a === title)), same: same };
  }

  // 줄 목록을 어떤 모양으로 보일지. as를 적어 두었으면 그대로 따른다.
  // 표로 그렸을 때의 대강의 폭(px). 한글은 글자 하나를 두 칸으로 센다. 긴 글은 한 줄로 자르므로 상한이 있다.
  function tableWidth(block, columns) {
    const wide = (text) => { let n = 0; for (const ch of text) n += ch.charCodeAt(0) > 0x2000 ? 2 : 1; return Math.min(n, 30); };
    const cells = columns.reduce((sum, c) => sum + 34 + 6.6 * Math.max(wide(c.label), ...block.rows.slice(0, 40).map((r) => (c.kind === 'date' ? 9 : wide(say(r[c.key]))))), 0);
    return cells + (block.rowButtons || []).reduce((sum, b) => sum + 44 + 6.6 * wide(b.label), 0);
  }

  // room: 그릴 자리의 폭(px). 표가 들어가지 않으면 목록으로 바꾼다.
  function planRows(block, room) {
    const rows = block.rows || [];
    const group = block.group || '';
    const { title, columns, same } = readColumns(rows, block.columns, group ? [group] : []);
    const others = columns.filter((c) => c !== title);
    const of = (test) => others.find(test);
    const named = (rx) => (c) => rx.test(c.key) || rx.test(c.label);
    const due = of((c) => c.kind === 'date' && named(DUE)(c)) || of((c) => c.kind === 'date' && named(START)(c));
    const date = due || of((c) => c.kind === 'date');
    const bar = of((c) => c.kind === 'percent') || of((c) => c.kind === 'number' && named(DONE)(c));
    const tag = of((c) => c.kind === 'tag' && c.status) || of((c) => c.kind === 'tag');
    const sub = of((c) => c !== date && c !== tag && c !== bar && (c.kind === 'text' || c.kind === 'long'));
    const plan = { as: block.as || '', title: title, columns: columns, same: same, date: date, due: due, bar: bar, tag: tag, sub: sub, others: others };
    // 기능이 적은 모양에 꼭 필요한 칸이 없으면(막대인데 숫자가 없음, 때인데 날짜가 없음) 규칙이 고른다.
    if (plan.as === 'time' && !due) { plan.due = date; if (!date) plan.as = ''; }
    if (plan.as === 'bars' && !bar) { plan.bar = of((c) => c.kind === 'number'); if (!plan.bar) plan.as = ''; }
    if (plan.as || !title) return plan;
    if (rows.length === 1) plan.as = 'facts';
    else if (bar && others.length <= 3) plan.as = 'bars';
    else if (due && others.length <= 3) plan.as = 'time';
    // 제목, 덧붙일 말, 꼬리표, 날짜로 다 말할 수 있으면 목록. 남는 칸이 있으면 표라야 견줘 볼 수 있다.
    else if (others.every((c) => c === date || c === tag || c === sub)) plan.as = 'list';
    else plan.as = room && tableWidth(block, columns) > room ? 'list' : 'table';
    return plan;
  }

  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const HEADS = [['late', '지난 것'], ['today', '오늘'], ['week', '이번 주'], ['later', '그다음'], ['none', '날짜 없음']];
  // 때에 따라 묶는다. 할 일도, 회사 시스템에서 온 기한 있는 목록도 같은 묶음이다. "이번 주"는 일요일까지.
  function byTime(items, dateOf, now, names) {
    const today = midnight(now); const day = (n) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
    const tomorrow = day(1); const monday = day(7 - ((today.getDay() + 6) % 7));
    const box = { late: [], today: [], week: [], later: [], none: [] };
    for (const item of items) { const at = dateOf(item); box[!at ? 'none' : at < today ? 'late' : at < tomorrow ? 'today' : at < monday ? 'week' : 'later'].push({ item: item, at: at }); }
    return HEADS.map(([id, label]) => ({ id: id, label: (names && names[id]) || label, items: box[id].sort((a, b) => (a.at && b.at ? a.at - b.at : 0)).map((x) => x.item) })).filter((g) => g.items.length);
  }
  // 지나온 때에 따라 묶는다(먹인 자료, 지난 대화처럼 쌓이는 것). 새것부터.
  const SINCE = [['today', '오늘'], ['yesterday', '어제'], ['week', '지난 7일'], ['older', '그 전'], ['none', '때를 모름']];
  function bySince(items, dateOf, now) {
    const today = midnight(now); const back = (n) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - n);
    const box = { today: [], yesterday: [], week: [], older: [], none: [] };
    for (const item of items) { const at = dateOf(item); box[!at ? 'none' : at >= today ? 'today' : at >= back(1) ? 'yesterday' : at >= back(7) ? 'week' : 'older'].push({ item: item, at: at }); }
    return SINCE.map(([id, label]) => ({ id: id, label: label, items: box[id].sort((a, b) => (a.at && b.at ? b.at - a.at : 0)).map((x) => x.item) })).filter((g) => g.items.length);
  }
  // 값마다 묶는다. 많은 것부터, 빈 값은 맨 뒤.
  function byValue(items, valueOf) {
    const map = new Map();
    for (const item of items) { const v = say(valueOf(item)); if (!map.has(v)) map.set(v, []); map.get(v).push(item); }
    return [...map].map(([label, list], i) => ({ id: 'g' + i, label: label || '그 밖', items: list, empty: !label })).sort((a, b) => Number(a.empty) - Number(b.empty) || b.items.length - a.items.length);
  }

  // 누르면 그것만 보이는 단추를 둘 만한가. 두 가지 이상이고, 셋에 둘은 값이 있어야 고르는 뜻이 있다.
  function facets(items, valueOf) {
    if (items.length < AMOUNT.facetFrom) return [];
    const groups = byValue(items, valueOf).filter((g) => !g.empty);
    const covered = groups.reduce((n, g) => n + g.items.length, 0);
    if (groups.length < 2 || groups.length > AMOUNT.facetMost || covered < items.length * 0.6 || groups.length > covered / 2) return [];
    return groups.map((g) => ({ label: g.label, count: g.items.length }));
  }

  function dateLabel(value, now) {
    const at = value instanceof Date ? value : toDate(value);
    if (!at) return say(value);
    const days = Math.round((midnight(at) - midnight(now)) / 86400000);
    const near = { '-1': '어제', 0: '오늘', 1: '내일' }[days];
    const day = near || (at.getFullYear() === now.getFullYear() || Math.abs(days) < 180 ? '' : String(at.getFullYear()).slice(2) + '/') + (at.getMonth() + 1) + '/' + at.getDate() + '(' + '일월화수목금토'[at.getDay()] + ')';
    const h = at.getHours(); const m = at.getMinutes();
    const timed = value instanceof Date ? h || m : /[T ]\d/.test(String(value)) && (h || m);
    return timed ? day + ' ' + (h < 12 ? '오전 ' : '오후 ') + (h % 12 || 12) + ':' + String(m).padStart(2, '0') : day;
  }
  // 한 칸을 사람이 읽는 글로
  function cell(value, kind, now) {
    if (blank(value)) return '';
    if (kind === 'date') return dateLabel(value, now);
    if (kind === 'number' && (typeof value === 'number' || isNumber(String(value)))) { const n = Number(String(value).replace(/,/g, '')); return Number.isInteger(n) && Math.abs(n) >= 10000 ? n.toLocaleString('ko-KR') : String(value); }
    return say(value);
  }
  // 막대의 길이(0~100). 0~1로 적은 비율도 받는다.
  function percentOf(value, all) {
    const n = Number(String(value).replace(/[%,\s]/g, ''));
    if (!Number.isFinite(n)) return null;
    const ratio = !String(value).includes('%') && (all || []).every((v) => blank(v) || (Number(v) >= 0 && Number(v) <= 1)) && (all || []).some((v) => !Number.isInteger(Number(v)));
    return Math.max(0, Math.min(100, ratio ? n * 100 : n));
  }
  // 차례 세우기. 숫자와 날짜는 크기로, 글은 가나다로. 빈 값은 언제나 뒤로.
  function sortRows(rows, column, down) {
    const num = (v) => (column.kind === 'date' ? +(toDate(v) || NaN) : Number(String(v).replace(/[%,\s]/g, '')));
    const sized = ['date', 'number', 'percent'].includes(column.kind);
    return rows.slice().sort((a, b) => {
      const x = a[column.key]; const y = b[column.key];
      if (blank(x) || blank(y)) return Number(blank(x)) - Number(blank(y));
      const d = sized && !Number.isNaN(num(x) - num(y)) ? num(x) - num(y) : say(x).localeCompare(say(y), 'ko', { numeric: true });
      return down ? -d : d;
    });
  }
  // 엑셀에 그대로 붙는 글. 탭과 줄바꿈은 칸을 깨므로 빈칸으로 바꾸고, 수식으로 읽히는 글은 글자로 남게 한다.
  function toTsv(rows, columns) {
    const clean = (v) => { const s = say(v).replace(/[\t\r\n]+/g, ' '); return /^[=+@]/.test(s) || (/^-/.test(s) && !isNumber(s)) ? "'" + s : s; };
    return [columns.map((c) => clean(c.label)).join('\t'), ...rows.map((r) => columns.map((c) => clean(r[c.key])).join('\t'))].join('\n');
  }

  const exported = { AMOUNT, kindOf, toneOf, planRows, byTime, bySince, byValue, facets, toDate, dateLabel, cell, percentOf, sortRows, toTsv, say };
  if (root && typeof root === 'object') root.CEmongShape = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
