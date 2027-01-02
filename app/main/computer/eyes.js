'use strict';
// 접근성 정보가 적은 창에서 글과 자리를 읽는다.
const guard = require('./guard');
const { norm } = require('./direct');
const { match, many } = require('./pick');
const { SAY } = require('./words');
const site = require('../site');

const FRAME = /^(?:닫기|최소화|최대화|이전크기로복원|복원|close|minimize|maximize|restoredown|restore)$/;
function needsEyes(s, browser) {
  if (browser || s.more || s.windows?.length || s.items.some((i) => i.password)) return false;
  const useful = s.items.filter((i) => !['TitleBar', 'MenuBar', 'Menu', 'MenuItem'].includes(i.type) && !(i.type === 'Button' && FRAME.test(norm(i.name))));
  const text = [...s.text, ...(s.cells ?? []).map((c) => c.text)].map(norm).filter(Boolean);
  return useful.length <= 3 && (text.length === 0 || (!useful.length && text.length === 1 && text[0].length <= 3));
}

const height = (r) => r[3] - r[1];
const middle = (rect) => ({ x: Math.round((rect[0] + rect[2]) / 2), y: Math.round((rect[1] + rect[3]) / 2) });
const nearRow = (a, b) => Math.abs(middle(a).y - middle(b).y) <= Math.max(height(a), height(b)) * 0.6;
const join = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const rectOK = (r) => r?.length === 4 && r.every(Number.isFinite) && r[0] < r[2] && r[1] < r[3];

function groups(lines) {
  const rows = [];
  for (const line of lines) {
    const words = line.words.filter((w) => rectOK(w.rect) && norm(w.text)).sort((a, b) => a.rect[0] - b.rect[0]);
    const row = [];
    for (const { text, rect } of words) {
      const last = row.at(-1);
      if (last && rect[0] - last.rect[2] <= 0.75 * Math.max(height(last.rect), height(rect))) {
        last.name += ` ${text}`; last.rect = join(last.rect, rect);
      } else row.push({ name: text, rect });
    }
    if (row.length) rows.push(row);
  }
  return rows.sort((a, b) => middle(a[0].rect).y - middle(b[0].rect).y || a[0].rect[0] - b[0].rect[0]).flat();
}

function merge(s, shot) {
  const used = new Set(s.items.map((i) => i.id));
  const seen = groups(shot.lines).map((group) => {
    let hash = 0;
    for (const c of `${norm(group.name)}@${group.rect}`) hash = (Math.imul(hash, 31) + c.codePointAt(0)) >>> 0;
    let id = 1_000_000_000 + hash % 1_000_000_000;
    while (used.has(id)) id += 1;
    used.add(id);
    return { id, ...group, type: 'Seen', enabled: true, seen: true };
  });
  const rows = shot.lines.map((l) => ({ text: l.text, rect: l.words.map((w) => w.rect).filter(rectOK).reduce((a, b) => a ? join(a, b) : b, null) })).filter((l) => l.rect);
  return { ...s, seen: true, fingerprint: shot.fingerprint, rect: shot.rect ?? s.rect, items: [...s.items, ...seen],
    text: [...s.text, ...rows.map((l) => l.text)], spots: [...(s.spots ?? []), ...rows.map((l) => l.rect)] };
}

const visible = (s) => s.items.filter((i) => i.seen);
const stop = (message, extra) => Object.assign(new Error(message), { friendly: true }, extra);
const allowed = (no, item) => { if (no) throw stop(no, { refused: true, rect: item?.rect }); };
const samePlace = (a, b) => a.every((v, n) => Math.abs(v - b[n]) <= Math.max(3, Math.min(height(a), height(b)) * 0.25));
function pick(s, step) {
  if (!String(step.target ?? '').trim()) throw stop('무엇에 할지 target에 번호나 이름이 필요해.');
  const screen = { ...s, items: visible(s), cells: [] };
  const hits = match(screen, step.target, undefined, step.exact);
  if (!hits.length) throw stop(`화면에 "${String(step.target).slice(0, 40)}"이(가) 없어.`);
  if (hits.length > 1) throw stop(`맞는 글이 여러 개야. 번호로 고를 것: ${many(screen, hits)}`);
  return hits[0];
}

// 글자를 한 획 잘못 읽었을 수도 있다. "삭저"로 읽힌 단추가 실제로는 "삭제"면 안 되므로, 한 획만 다른 위험한 말로도 바꿔 보고 안전 검사를 한 번 더 한다.
const RISKY = '보내기 전송 발송 송신 결재 승인 반려 상신 제출 신청 등록 삭제 제거 폐기 결제 구매 송금 이체 해지 초기화 확정 접수 발행 발주 회수 종결 합의 확인 계속 진행 적용'.split(' ');
const USUAL = /해제|협의|횟수|점수|발생|확장|이제|제고|전승/; // 한 획 차이지만 흔히 쓰는 다른 말
const LATIN = ['send', 'submit', 'approve', 'reject', 'delete', 'remove', 'pay', 'post', 'publish', 'sign', 'agree', 'accept', 'decline', 'transfer', 'ok', 'yes', 'confirm', 'apply'];
const alike = (v) => v.toLowerCase().replace(/[il1|!]/g, 'l').replace(/0/g, 'o').replace(/5/g, 's').replace(/rn/g, 'm');
const jamo = (c) => { const n = c.charCodeAt(0) - 0xac00; return n < 0 || n > 11171 ? [c] : [Math.floor(n / 588), Math.floor(n / 28) % 21, n % 28]; };
const strokes = (a, b) => { const [x, y] = [jamo(a), jamo(b)]; return x.length === y.length ? x.filter((v, n) => v !== y[n]).length : 3; };
function maybe(name) {
  const said = norm(name);
  if (said.length > 8 || USUAL.test(said)) return [];
  const found = [];
  for (const risky of [...RISKY, ...site.words().final.map(norm).filter((w) => /^[가-힣]{2,}$/.test(w))]) {
    for (let at = 0; at + risky.length <= said.length; at += 1) {
      if ([...risky].reduce((sum, c, n) => sum + strokes(c, said[at + n]), 0) === 1) found.push(said.slice(0, at) + risky + said.slice(at + risky.length));
    }
  }
  const latin = LATIN.find((w) => w !== said && alike(w) === alike(said));
  return latin ? [...found, latin] : found;
}
function refuseSeen(name, near) {
  const as = (v) => guard.refusePress({ name: v, type: 'Custom', enabled: true }, near);
  const no = as(name); if (no) return no;
  const other = maybe(name).find(as);
  return other ? `"${name.slice(0, 20)}"(으)로 읽었는데 "${other}"일 수도 있어서, 직접 보고 눌러 줘.` : '';
}

// OCR이 한글을 낱자로 나눠도 안전 검사가 같은 말로 읽게 한다.
const korean = (text) => text.replace(/([가-힣])\s+(?=[가-힣])/g, '$1');
function around(s, item, { x, y }, write = false) {
  const h = height(item.rect);
  return visible(s).filter((i) => i !== item && i.rect[0] <= x + (write ? h : 10 * h) && i.rect[2] >= x - 12 * h
    && i.rect[3] >= y - 4 * h && i.rect[1] <= y + (write ? h / 2 : 4 * h))
    .flatMap((i) => { const joined = korean(i.name); return joined === i.name ? [joined] : [i.name, joined]; }).join(' / ');
}

function field(s, item) {
  const r = item.rect; const h = height(r);
  const right = visible(s).filter((i) => i !== item && nearRow(r, i.rect) && i.rect[2] > r[2] && i.rect[0] >= r[2] - 2)
    .sort((a, b) => a.rect[0] - b.rect[0])[0];
  const edge = Math.min(s.rect[2] - h, right?.rect[0] ?? Infinity);
  // 같은 높이에 바로 글이 있으면 이미 적힌 값일 수 있다.
  const filled = right && right.rect[0] - r[2] <= 3 * h ? right : null;
  const point = filled ? middle(filled.rect) : { x: Math.round(r[2] + 1.5 * h), y: middle(r).y };
  const fieldRect = [r[2], Math.floor(point.y - 0.8 * h), Math.min(s.rect[2], point.x + 2 * h), Math.ceil(point.y + 0.8 * h)];
  return { point, filled, fieldRect, room: filled || point.x + h / 2 < edge };
}

const writing = (text) => String(text ?? '').toLowerCase().replace(/\s/g, '');
function sameWriting(written, read) {
  const text = writing(written);
  return text.length > 0 && text === writing(read);
}

// 화소가 바뀌고 같은 모습이 두 번 이어지면 글을 한 번 읽는다.
async function settleEyes(before, ms, { ask, see, now, pause, done, selfPid }) {
  const late = now() + ms;
  const sampleUntil = late - 400; // 마지막에 글을 읽을 시간을 남겨 둔다.
  let last = before.fingerprint;
  while (now() + 120 < sampleUntil) {
    await pause(120);
    const left = sampleUntil - now();
    if (left <= 0) break;
    const r = await ask({ op: 'fingerprint', title: before.title, selfPid }, left);
    done(r.code);
    if (r.fingerprint === last && last !== before.fingerprint) return see({ late });
    last = r.fingerprint;
  }
  return null;
}

function createEyes({ ask, see, settle, lines, key, done, saw }) {
  return async function stepWithEyes(step, before, app) {
    if (step.do === 'key') return key(step, before);
    if (['cells', 'choose', 'check', 'uncheck'].includes(step.do)) throw stop('글자 인식으로 읽은 화면에서는 할 수 없어.');
    const write = ['type', 'add'].includes(step.do);
    const scroll = step.do === 'scroll';
    const old = scroll && step.target === undefined ? null : pick(before, step);
    if (write && norm(step.target) !== norm(old.name)) {
      const wanted = norm(step.target); const shown = norm(old.name);
      if (shown.startsWith(wanted)) throw stop(`이미 "${shown.slice(wanted.length, wanted.length + 60)}"이(가) 적혀 있어.`);
      throw stop('적을 칸의 이름을 화면에 보이는 그대로 target에 써 줘.');
    }
    const fresh = await see({ forPoint: true });
    if (!fresh.seen) throw stop(SAY.changed);
    const hits = old ? visible(fresh).filter((i) => norm(i.name) === norm(old.name) && samePlace(old.rect, i.rect)) : [];
    if (old && hits.length !== 1) throw stop(SAY.changed);
    const [item] = hits;
    const text = write ? lines(step.text) : '';
    let point = middle(item?.rect ?? fresh.rect);
    let fieldRect;
    if (write) {
      const { point: at, filled, room, fieldRect: area } = field(fresh, item);
      point = at; fieldRect = area;
      allowed(guard.refuseWrite({ name: korean(item.name), type: 'Edit', help: around(fresh, item, point, true) }, text), item);
      if (filled) throw stop(`이미 "${filled.name.slice(0, 60)}"이(가) 적혀 있어.`);
      if (!room) throw stop('이름 오른쪽에 적을 자리가 없어.');
      if (!writing(text)) throw stop('적을 글이 비어 있어.');
      if (/[\u0000-\u001f]/.test(text)) throw stop(SAY.oneline);
    } else if (!scroll) {
      allowed((step.hand && '이건 직접 눌러 줘.') || (step.do === 'double' && guard.refuseOpen(app)) ||
        refuseSeen(korean(item.name), around(fresh, item, point)), item);
    }
    const pages = Math.max(-10, Math.min(10, Math.trunc(Number(step.text) || 1))) || 1;
    done((await ask({ op: 'point', ...point, targetRect: item?.rect ?? fresh.rect, clicks: scroll ? 0 : step.do === 'double' ? 2 : 1, wheel: scroll ? pages * 5 : 0, ...(write ? { text, fieldRect } : {}) })).code);
    if (write) {
      const s = await settle(fresh, 2500, true);
      const h = height(item.rect); const name = writing(item.name);
      const ok = Boolean(s?.seen && visible(s).some((i) => {
        const r = i.rect; const read = writing(i.name);
        if (!nearRow(r, item.rect) || r[2] < point.x - h || r[0] > point.x + 2 * h) return false;
        if (r[0] >= item.rect[2] - 2) return sameWriting(text, read) && !visible(fresh).some((j) => sameWriting(j.name, read) && samePlace(j.rect, r));
        return Math.abs(r[0] - item.rect[0]) <= 3 && read.startsWith(name) && sameWriting(text, read.slice(name.length));
      }));
      return { ok, say: `"${item.name}"에 ${text.length}자 적기${ok ? '' : ': 적은 글을 확인하지 못했어'}` };
    }
    const ok = await settle(fresh, scroll ? 1500 : 2500);
    return { ok, saw, say: `${scroll ? `${pages > 0 ? '아래' : '위'}로 넘기기` : `"${item.name}" ${step.do === 'double' ? '열기' : '누르기'}`}${ok ? '' : ': 화면이 바뀌었는지 확인하지 못했어'}` };
  };
}

module.exports = { needsEyes, merge, createEyes, settleEyes, sameWriting, maybe };
