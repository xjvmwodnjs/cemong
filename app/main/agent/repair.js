'use strict';
// AI가 도구를 부르며 자주 하는 실수를 고친다. 뜻이 하나로 정해지는 것만 고치고, 짐작이 필요한 것은 그대로 두어 검사(registry.js)가 되돌려 보내게 한다.
// 고친 값이 승인 카드에 보이고 그대로 실행된다. 승인이나 보호 규칙은 여기서 바뀌지 않는다.
const WRAPS = ['arguments', 'args', 'input', 'parameters', 'params', 'kwargs', 'tool_input', 'properties'];
const LABELS = new Set(['name', 'tool', 'tool_name', 'type', 'id', 'function']); // 감싼 껍데기에 함께 적는 이름표
// 같은 뜻으로 자주 바꿔 적는 칸 이름. 도구에 그 칸이 있고 비어 있을 때만 옮긴다.
const KEYS = {
  do: ['action', 'type', 'op', 'operation', 'command'], text: ['value', 'content', 'input', 'message'], target: ['element', 'selector', 'field', 'label', 'name', 'ref'],
  steps: ['actions', 'operations'], query: ['q', 'keyword', 'keywords', 'search', 'search_query'], title: ['subject', 'task', 'name'], due: ['deadline', 'date', 'due_date'],
  body: ['content', 'text'], content: ['text', 'body'], path: ['file', 'filename', 'file_path'], window: ['app', 'application', 'window_title', 'title'], goal: ['purpose', 'objective', 'task'],
  id: ['item_id', 'todo_id', 'feed_id'], name: ['filename', 'title'], project: ['project_name', 'project_id'], records: ['record', 'items', 'entries']
};
const VALUES = {
  click: ['press', 'tap', 'push', 'left_click', '누르기', '클릭'], double: ['double_click', 'dblclick', 'open'], type: ['input', 'write', 'fill', 'set', 'enter_text', 'type_text', '입력', '적기'],
  add: ['append'], choose: ['select', 'pick', 'select_option', '고르기', '선택'], check: ['tick'], uncheck: ['untick'], key: ['hotkey', 'press_key', 'keypress', 'shortcut'], scroll: ['scroll_down'], wait: ['wait_for', 'sleep'],
  open: ['todo', 'opened', 'active'], done: ['closed', 'complete', 'completed', 'finished'], high: ['높음', 'critical'], mid: ['medium', '보통'], low: ['낮음']
};
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const flat = (key) => String(key).toLowerCase().replace(/[\s_-]/g, '');

// JSON을 조금 틀리게 적은 글을 읽는다: 코드 울타리, 앞뒤 설명, 끝 쉼표, 줄바꿈이 그대로 든 글, 작은따옴표, 따옴표 없는 이름, True/None, 마지막 괄호 빠뜨림.
function readJson(text) {
  try { return JSON.parse(text); } catch { /* 아래에서 고쳐 읽는다 */ }
  const s = String(text).replace(/```[a-z]*\n?/gi, '').trim();
  const at = s.search(/[[{]/);
  if (at < 0) return undefined;
  let out = '';
  const open = [];
  for (let i = at; i < s.length; i += 1) {
    const c = s[i];
    if (c === '"') { // 글 하나를 통째로 옮긴다
      let j = i + 1;
      while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
      if (j >= s.length) return undefined; // 글 중간에서 끊겼다. 이어 붙이면 지어내는 것이다
      out += s.slice(i, j + 1).replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t');
      i = j;
    } else if (c === "'" || c === '\u201c') { // 뒤에 쉼표나 괄호가 오는 따옴표가 글의 끝이다. 글 속의 따옴표와 헷갈리지 않는다
      const end = c === "'" ? /'(?=\s*(?:[:,}\]]|$))/g : /\u201d/g;
      end.lastIndex = i + 1;
      const hit = end.exec(s);
      if (!hit) return undefined;
      out += JSON.stringify(s.slice(i + 1, hit.index).replace(/\\'/g, "'"));
      i = hit.index;
    } else if ('{['.includes(c)) { open.push(c === '{' ? '}' : ']'); out += c; } else if ('}]'.includes(c)) {
      if (open.pop() !== c) return undefined;
      out = out.replace(/,\s*$/, '') + c;
      if (!open.length) break;
    } else if (/[A-Za-z_]/.test(c)) {
      const word = s.slice(i).match(/^\w+/)[0];
      if (/[{,]\s*$/.test(out) && /^\s*:/.test(s.slice(i + word.length))) { out += JSON.stringify(word); i += word.length - 1; continue; }
      const known = { true: 'true', false: 'false', none: 'null', null: 'null' }[word.toLowerCase()];
      if (!known) return undefined;
      out += known; i += word.length - 1;
    } else out += c;
  }
  try { return JSON.parse(out.replace(/,\s*$/, '') + open.reverse().join('')); } catch { return undefined; }
}

// 껍데기를 벗긴다: {"name":"todo_add","arguments":{…}}, [{…}], "{…}"
function unwrap(schema, given, fixed) {
  let v = given;
  for (let n = 0; n < 4; n += 1) {
    if (typeof v === 'string') {
      const inner = readJson(v);
      if (inner === undefined || inner === v) return v;
      v = inner; fixed('json');
    } else if (Array.isArray(v) && v.length === 1 && plain(v[0])) { v = v[0]; fixed('list'); } else if (plain(v)) {
      const own = schema.properties || {};
      const wrap = WRAPS.find((k) => Object.hasOwn(v, k) && !Object.hasOwn(own, k) && (plain(v[k]) || typeof v[k] === 'string'));
      if (!wrap || Object.keys(v).some((k) => k !== wrap && !LABELS.has(k))) return v;
      if (typeof v[wrap] === 'string' && !plain(readJson(v[wrap]))) return v;
      v = v[wrap]; fixed('wrap');
    } else return v;
  }
  return v;
}

function fixObject(schema, given, fixed) {
  const own = schema.properties;
  if (!own) return given;
  const v = { ...given };
  const spare = () => Object.keys(v).filter((k) => !Object.hasOwn(own, k) && v[k] !== undefined && v[k] !== null);
  const move = (from, to) => { v[to] = v[from]; delete v[from]; fixed('key'); };
  const empty = (k) => v[k] === undefined || v[k] === null || v[k] === '';
  for (const key of Object.keys(own)) if (empty(key)) { const same = spare().find((k) => flat(k) === flat(key)); if (same) move(same, key); }
  for (const key of Object.keys(own)) if (empty(key)) { const alike = (KEYS[key] || []).find((k) => spare().includes(k)); if (alike) move(alike, key); }
  const verb = own.do ? 'do' : own.action ? 'action' : ''; // press는 대상이 있으면 누르기, 키 이름만 있으면 키 누르기다
  if (verb && /^press$/i.test(v[verb]) && !v.target && v.x === undefined && (v.text || v.keys)) { v[verb] = 'key'; fixed('value'); }
  for (const [key, sub] of Object.entries(own)) if (v[key] !== undefined && v[key] !== null) v[key] = fix(sub, v[key], fixed);
  return v;
}

// "click 저장", "type 이름 = 홍보팀"처럼 한 줄로 적은 단계
function readStep(items, line, fixed) {
  const kinds = items.properties?.do?.enum;
  const m = kinds && /^[-*\d.)\s]*([A-Za-z_]+)\s*[:(]?\s*(.*?)\)?$/.exec(line.trim());
  const kind = m && fixEnum(kinds, m[1], () => {});
  if (!m || !kinds.includes(kind)) return line;
  const rest = m[2].trim();
  fixed('step');
  if (['key', 'wait', 'scroll'].includes(kind)) return { do: kind, ...(rest ? { text: rest } : {}) };
  if (!['type', 'add', 'choose'].includes(kind)) return { do: kind, target: rest };
  const pair = /^(.+?)\s*(?:=|->|→|:)\s*([\s\S]+)$/.exec(rest);
  return pair ? { do: kind, target: pair[1], text: pair[2] } : line;
}

function fixEnum(list, value, fixed) {
  if (list.includes(value) || typeof value !== 'string') return value;
  const same = list.find((x) => flat(x) === flat(value)) || list.find((x) => (VALUES[x] || []).some((y) => flat(y) === flat(value)));
  if (same) fixed('value');
  return same || value;
}

function fix(schema, value, fixed) {
  let v = value;
  if (['object', 'array'].includes(schema.type) && typeof v === 'string' && /^\s*(?:```|[[{])/.test(v)) {
    const inner = readJson(v);
    if (inner !== undefined) { v = inner; fixed('json'); }
  }
  if (schema.type === 'object') return plain(v) ? fixObject(schema, v, fixed) : v;
  if (schema.type === 'array') {
    const items = schema.items || {};
    if (typeof v === 'string' && v.trim() && ['string', 'object'].includes(items.type)) {
      v = v.split(/\r?\n/).map((x) => (items.type === 'string' ? x.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '') : x).trim()).filter(Boolean);
      fixed('list');
    } else if (plain(v) && items.type === 'object') { v = [v]; fixed('list'); }
    return Array.isArray(v) ? v.map((x) => fix(items, items.type === 'object' && typeof x === 'string' ? readStep(items, x, fixed) : x, fixed)) : v;
  }
  if (schema.type === 'boolean' && typeof v === 'string' && /^(true|false)$/i.test(v)) return v.toLowerCase() === 'true';
  if (schema.type === 'string') {
    if (typeof v === 'number' || typeof v === 'boolean') { fixed('text'); v = String(v); } else if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string')) { fixed('text'); v = v.join('\n'); }
    return schema.enum ? fixEnum(schema.enum, v, fixed) : v;
  }
  return v;
}

// 돌려주는 값: {args, fixes}. 고치지 못했으면 받은 그대로 준다.
function repair(schema, raw) {
  const fixes = new Set();
  const fixed = (what) => fixes.add(what);
  let v = raw;
  if (typeof v === 'string') {
    if (!v.trim()) return { args: '{}', fixes: [] };
    try { v = JSON.parse(v); } catch { /* unwrap이 고쳐 읽는다 */ }
  }
  v = unwrap(schema, v, fixed);
  if (typeof v === 'string') { // 꼭 필요한 칸이 글 하나뿐인 도구에 그 글만 적은 경우
    const [only, more] = schema.required || [];
    if (!only || more || schema.properties?.[only]?.type !== 'string' || !v.trim() || /[{}[\]<>]/.test(v)) return { args: raw, fixes: [] };
    return { args: { [only]: v.trim() }, fixes: ['bare'] };
  }
  if (!plain(v)) return { args: raw, fixes: [] };
  return { args: fixObject(schema, v, fixed), fixes: [...fixes] };
}

// "cemong_todo_add", "functions.todo_add", "todo-add", "todoAdd" → todo_add
function toolName(name) {
  return String(name || '').trim().replace(/^(?:functions?|tools?|cemong|mcp)[.:/]/i, '').replace(/^(?:mcp__)?cemong_+/i, '')
    .replace(/([a-z])([A-Z])/g, '$1_$2').replace(/[\s-]+/g, '_').toLowerCase();
}

// 부른 말을 도구와 값으로 푼다. 간단히 모드의 tool_use는 안에 적힌 진짜 도구로 바꾼다. 승인도 그 도구의 것을 따른다.
function readCall(registry, call) {
  let tool = registry.get(call.name) || registry.get(toolName(call.name));
  let given = call.arguments;
  if (tool?.wraps) {
    const v = typeof given === 'string' ? readJson(given || '{}') : given;
    const inner = plain(v) ? v : {};
    const { name, tool: other, arguments: args, args: short, input, ...rest } = inner;
    tool = registry.get(toolName(name || other));
    if (!tool || tool.wraps) return { tool: null, name: String(name || other || call.name).slice(0, 60), args: null, fixes: [], unknown: true };
    given = args ?? short ?? input ?? rest;
  }
  if (!tool) return { tool: null, name: call.name, args: null, fixes: [] };
  const { args, fixes } = repair(tool.parameters, given);
  return { tool, name: tool.name, args, fixes };
}
module.exports = { repair, readCall, readJson, toolName };
