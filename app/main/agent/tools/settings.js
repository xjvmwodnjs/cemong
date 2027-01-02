'use strict';

const path = require('node:path');
const { isDeepStrictEqual: same } = require('node:util');
const { DEFAULTS, ENUMS, RANGES, TIMES } = require('../../config');
const { isPackId } = require('../../pack-id');
const { cleanName } = require('../../../assets/characters/catalog');
const { SETTINGS, valueAt } = require('../../care/settings-map');
const { parsePlace } = require('../../folder/reach');
const places = require('../../../renderer/shared/places');
const seek = require('../../../renderer/shared/seek');

const LOCKED = '팀에서 정해 둔 값이라 못 바꿔.';
const STALE = '그사이에 설정이 바뀌어서 멈췄어. 새 값을 확인하고 다시 말해 줘.';
const FAILED = '설정을 저장하지 못했어.';
const PLACES = 'folder.places';
// 이 값을 고르면 설정 화면도 함께 켜는 칸. 꺼진 채로는 고른 값이 아무 일도 하지 않는다.
const WITH = { 'computer.mode': { key: 'capabilities.computer', text: '화면 대신 하기도 함께 켜.' }, 'folder.scope': { key: 'capabilities.files', text: '파일 찾고 읽고 저장하기도 함께 켜.', alone: true } };
const fail = (summary) => ({ ok: false, verified: false, summary });
const done = (summary, data) => ({ ok: true, verified: true, summary, data });
const oneLine = (value) => String(value ?? '').replace(/[\r\n\t]/g, ' ');
const placeText = (line) => { const p = parsePlace(line); return p ? `${oneLine(p.path)} (${p.deep ? '아래 폴더까지' : '이 폴더만'}, ${p.edit ? '고치기까지' : '읽기만'})` : oneLine(line); };
const sameDir = (a, b) => parsePlace(a)?.path.toLowerCase() === parsePlace(b)?.path.toLowerCase();
const describe = (entry, value) => entry.key === PLACES ? value.map(placeText).join('\n') || '없음' : Array.isArray(value) ? value.map(oneLine).join(', ') || '없음'
  : typeof entry.values === 'object' && Object.hasOwn(entry.values, value) ? entry.values[value] : oneLine(value) || '비워 둠';
// 목록은 앞뒤를 통째로 늘어놓지 않고 달라지는 줄만 보인다
const changeText = (entry, a, b) => {
  if (!Array.isArray(a) || !Array.isArray(b)) return `${entry.name}: ${describe(entry, a)} → ${describe(entry, b)}`;
  const lines = (list, mark) => list.map((x) => `${mark} ${entry.key === PLACES ? placeText(x) : oneLine(x)}`);
  return [entry.name, ...lines(a.filter((x) => !b.includes(x)), '빼기:'), ...lines(b.filter((x) => !a.includes(x)), '더하기:')].join('\n');
};
const choiceText = (entry) => typeof entry.values === 'object' ? Object.values(entry.values).join(', ') : entry.values;
const placeName = (entry) => places.of(entry.place)?.label || entry.place;

function listChange(key, args, before) {
  if (Object.hasOwn(args, 'value') || Object.hasOwn(args, 'add') === Object.hasOwn(args, 'remove')) return;
  const adding = Object.hasOwn(args, 'add');
  const raw = adding ? args.add : args.remove;
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 1000) return;
  if (key === PLACES) {
    const place = parsePlace(raw.trim());
    if (!place || !path.isAbsolute(place.path)) return;
    const rest = before.filter((line) => !sameDir(line, raw.trim()));
    if (!adding) return rest;
    return before.includes(raw.trim()) ? before : rest.length < 50 ? [...rest, raw.trim()] : undefined;
  }
  if (!adding) return before.filter((item) => item !== raw);
  const item = raw.trim();
  if (key === 'packs.enabled' && !isPackId(item)) return;
  if (before.includes(item)) return before;
  const limit = key === 'packs.enabled' ? Infinity : key.startsWith('connections.') ? 2000 : 50;
  if (before.length < limit) return [...before, item];
}

function scalarChange(key, args, before) {
  if (Object.hasOwn(args, 'add') || Object.hasOwn(args, 'remove')) return;
  const value = args.value;
  if (typeof value !== typeof before) return;
  if (ENUMS[key]) return ENUMS[key].includes(value) ? value : undefined;
  if (TIMES.has(key)) return /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : undefined;
  if (RANGES[key]) {
    const [min, max] = RANGES[key];
    return Number.isFinite(value) && value >= min && value <= max ? value : undefined;
  }
  if (typeof value === 'boolean') return value;
  if (value.length > 1000) return;
  const clean = value.trim();
  if (key === 'llm.baseUrl' && clean) {
    try {
      const url = new URL(clean);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return;
    } catch { return; }
  }
  return key === 'pet.name' ? cleanName(clean) : clean;
}

function plan(args, ctx) {
  if (!Object.hasOwn(SETTINGS, args.key)) return { error: '그 이름으로 바꿀 수 있는 설정을 찾지 못했어.' };
  const entry = SETTINGS[args.key];
  const { key } = entry;
  if (ctx.isLocked(key)) return { error: LOCKED };
  const cfg = ctx.getConfig();
  const before = valueAt(cfg, key);
  const list = Array.isArray(valueAt(DEFAULTS, key));
  const after = list ? listChange(key, args, before) : scalarChange(key, args, before);
  if (after === undefined) return { error: `${entry.name}에서 고를 수 있는 값이 아니야. ${choiceText(entry)}.` };
  const bind = { key, before, after };
  const must = !same(before, after) && entry.widens(before, after);
  const also = WITH[key];
  if (also && !same(before, after)) {
    const was = valueAt(cfg, also.key);
    const stuck = must && !was && ctx.isLocked(also.key);
    if (stuck && !also.alone) return { error: LOCKED };
    if (!stuck) bind.also = { key: also.key, before: was, after: must || was };
  }
  return { entry, bind, must };
}

function patchFor({ key, also }, side) {
  const patch = {};
  for (const [at, value] of [[key, side.value], ...(also ? [[also.key, side.also]] : [])]) { const [group, field] = at.split('.'); (patch[group] ||= {})[field] = value; }
  return patch;
}

function currentMatches(ctx, bind, side) {
  const cfg = ctx.getConfig();
  return same(valueAt(cfg, bind.key), bind[side]) && (!bind.also || valueAt(cfg, bind.also.key) === bind.also[side]);
}

function back(ctx, bind) {
  if (ctx.isLocked(bind.key) || (bind.also && ctx.isLocked(bind.also.key) && bind.also.before !== bind.also.after)) return { skipped: '팀에서 정해 둔 설정은 그대로 뒀어' };
  if (!currentMatches(ctx, bind, 'after')) return { skipped: '그 뒤에 또 바뀐 설정은 그대로 뒀어' };
  try {
    ctx.applySettings(patchFor(bind, { value: bind.before, also: bind.also?.before }));
    if (ctx.settingsSaved?.() !== false && currentMatches(ctx, bind, 'before')) return { did: '설정을 원래대로 돌렸어' };
  } catch { /* 설정을 되돌리지 못했다 */ }
  return { skipped: '설정을 되돌리지 못했어' };
}

module.exports = [
  {
    name: 'settings_show', label: '설정 보기', capability: 'settings', risk: 'read', core: true,
    description: '설정을 어떻게 바꿀지 묻거나 사용자가 설정 변경을 부탁했을 때 낱말로 설정을 찾는다. key, 현재 값, 고를 수 있는 값과 잠금을 확인한다. query가 없으면 갈래별 이름만 보여 준다.',
    parameters: { type: 'object', properties: { query: { type: 'string' } } },
    run({ query }, ctx) {
      const entries = Object.values(SETTINGS);
      const grouped = (say) => { const groups = {}; for (const entry of entries) (groups[placeName(entry)] ||= []).push(entry.name); return done(say, groups); };
      if (!query?.trim()) return grouped('갈래별 설정을 모았어.');
      const cfg = ctx.getConfig();
      const exact = Object.hasOwn(SETTINGS, query.trim()) && SETTINGS[query.trim()];
      const found = exact ? [exact] : entries.filter((entry) => seek.hits([...entry.say, entry.key, placeName(entry), ...(typeof entry.values === 'object' ? Object.values(entry.values) : [])], query));
      if (!found.length) return grouped('그 말로는 못 찾았어. 아래 이름 가운데 맞는 것으로 다시 찾을 것.');
      return done('설정에서 찾았어.', found.map((entry) => ({
        key: entry.key, name: entry.name, place: placeName(entry), current: describe(entry, valueAt(cfg, entry.key)),
        choices: entry.values, locked: ctx.isLocked(entry.key), ...(ctx.isLocked(entry.key) ? { note: '팀에서 정해 둔 값' } : {})
      })));
    }
  },
  {
    name: 'settings_change', label: '설정 바꾸기', capability: 'settings', risk: 'write', core: true,
    confirmAfterReading: true, inPc: true,
    description: '사용자가 CE몽의 설정을 바꾸라고 명시했을 때만 쓴다. 먼저 settings_show로 key와 값을 확인한다. 설정 하나에 key와 value를 준다. 목록은 한 항목씩 add 또는 remove만 쓴다. 일을 알아서 해 달라는 일반 부탁에는 쓰지 않는다.',
    parameters: { type: 'object', required: ['key'], properties: { key: { type: 'string' }, value: { type: ['string', 'number', 'boolean'] }, add: { type: 'string' }, remove: { type: 'string' } } },
    preview(args, ctx) {
      const { entry, bind, must, error } = plan(args, ctx);
      if (error) throw Object.assign(new Error(error), { friendly: true });
      const body = changeText(entry, bind.before, bind.after);
      const also = bind.also?.before === false && bind.also.after ? `\n${WITH[bind.key].text}` : '';
      return { title: '이렇게 바꿀까?', body: must ? `${body}\n${entry.effect}${also}` : body, bind: structuredClone(bind), ...(must ? { must: true } : { light: true }) };
    },
    run(args, ctx) {
      ctx.signal?.throwIfAborted();
      if (!ctx.approved || ctx.approved.key !== args.key) return fail(STALE);
      if (ctx.isLocked(args.key)) return fail(LOCKED);
      if (!currentMatches(ctx, ctx.approved, 'before')) return fail(STALE);
      const { entry, bind, error } = plan(args, ctx);
      if (error) return fail(error);
      if (!same(ctx.approved, bind)) return fail(STALE);
      if (same(bind.before, bind.after)) return done('이미 그렇게 되어 있어.');
      let saved = false;
      try {
        ctx.applySettings(patchFor(bind, { value: bind.after, also: bind.also?.after }));
        saved = ctx.settingsSaved?.() !== false;
      } catch { /* 지금 값을 다시 읽어 바뀐 부분을 확인한다 */ }
      if (!currentMatches(ctx, bind, 'after')) return fail(FAILED);
      ctx.undo.add({ kind: 'setting', back: () => back(ctx, bind) });
      return saved ? done('설정을 바꿨어.', { name: entry.name, current: describe(entry, bind.after), ...(bind.key === PLACES && ctx.getConfig().folder.scope === 'pick' ? { note: '아직은 그때그때 골라 주는 방식이라 이 목록을 쓰지 않는다. folder.scope를 list로 바꿀지 물어볼 것.' } : {}) }) : fail(FAILED);
    }
  }
];
