'use strict';
// 되풀이하는 일 알아채기. 같은 말을 비슷한 요일과 시각에 여러 번 시켰으면, 그때 "지금 해 줄까?" 하고 한 번 묻는다. 스스로 시작하지 않는다.
// 세 번째가 되기 전에는 글을 남기지 않는다. 알아볼 수 없는 표시(소금 친 해시)와 시각만 적고, 되풀이된 말만 글로 적는다. 모두 내 PC에만 있다.
const { createHash, randomBytes } = require('node:crypto');

const KEY = 'habits.log';
const DAY = 86400000;
const KEEP_DAYS = 42;   // 여섯 주 안에 안 한 말은 잊는다
const MOST = 200;       // 적어 둘 말의 수
const BACK_MS = 10 * 60000; // 껐다가 이 안에 다시 켜면 적어 둔 것이 돌아온다
const AGAIN = 3;        // 이만큼 되풀이돼야 글로 적고 권한다
const norm = (t) => String(t).normalize('NFC').replace(/[\s.!?~]+/g, ' ').trim().toLowerCase();
const minuteOf = (d) => d.getHours() * 60 + d.getMinutes();
const dayOf = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const WEEK = '일월화수목금토';
const letters = (hex) => hex.replace(/\d/g, (n) => 'ghijklmnop'[n]); // 숫자가 이어지면 저장소가 전화번호로 보고 가린다
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

// skip(말): 권할 필요가 없는 말(인사, 되돌리기, 놀이처럼 그때뿐인 말)
function createHabits({ store, getConfig, skip = () => false, now = () => new Date() }) {
  const enabled = () => getConfig().proactive.habits !== false;
  const read = () => { const v = store.kv.get(KEY, null); return v && Array.isArray(v.items) ? v : { salt: letters(randomBytes(12).toString('hex')), items: [], asked: '' }; };
  const write = (v) => store.kv.set(KEY, v);
  const mark = (salt, text) => letters(createHash('sha256').update(salt + norm(text)).digest('hex')).slice(0, 20);
  const recent = (item, at) => item.at.filter((t) => at - t < KEEP_DAYS * DAY);

  // 사람이 직접 친 말을 한 번 적는다. 개인정보 번호표가 붙은 말, 긴 말, 여러 줄은 적지 않는다.
  function heard(text) {
    const said = String(text ?? '').trim();
    if (!enabled() || said.length < 3 || said.length > 60 || /[\r\n[\]]/.test(said) || skip(said)) return;
    const at = +now(); const log = read(); const id = mark(log.salt, said);
    const item = log.items.find((x) => x.id === id) || { id, at: [] };
    item.at = recent({ at: [...item.at, at] }, at).slice(-24);
    if (new Set(item.at.map((t) => dayOf(new Date(t)))).size >= AGAIN) item.text = said;
    log.items = [item, ...log.items.filter((x) => x.id !== id && recent(x, at).length)].slice(0, MOST);
    write(log);
    if (item.text && read().items.find((x) => x.id === id)?.text !== item.text) { delete item.text; item.off = true; write(log); } // 저장소가 개인정보로 보고 가렸다면 권하지 않는다
  }

  // 되풀이되는 때: { label, at(분) }. 요일이 같은 주 3번, 또는 최근 근무일 6일 중 4일.
  function rhythm(item, d) {
    const times = recent(item, +d).map((t) => new Date(t));
    const near = (list) => { const mid = middle(list.map(minuteOf)); return { mid, same: list.filter((t) => Math.abs(minuteOf(t) - mid) <= 75) }; };
    const sameDay = times.filter((t) => t.getDay() === d.getDay());
    if (sameDay.length >= AGAIN) { const { mid, same } = near(sameDay); if (new Set(same.map(dayOf)).size >= AGAIN) return { label: `${WEEK[d.getDay()]}요일 이맘때`, at: mid }; }
    const last = times.filter((t) => d - t < 9 * DAY && t.getDay() >= 1 && t.getDay() <= 5);
    if (last.length >= 4 && d.getDay() >= 1 && d.getDay() <= 5) { const { mid, same } = near(last); if (new Set(same.map(dayOf)).size >= 4) return { label: '이맘때', at: mid }; }
    return null;
  }
  // 지금 물어볼 것 하나. 하루에 한 번만, 오늘 이미 한 것과 그만두라고 한 것은 뺀다.
  function due(d = now()) {
    if (!enabled()) return null;
    const log = read(); if (log.asked === dayOf(d)) return null;
    for (const item of log.items) {
      if (!item.text || item.off || item.missed >= 2 || item.at.some((t) => dayOf(new Date(t)) === dayOf(d))) continue;
      const when = rhythm(item, d); const late = when && minuteOf(d) - when.at;
      if (when && late >= -10 && late <= 60) return { id: item.id, text: item.text, label: when.label };
    }
    return null;
  }
  // 물어봤다고 적는다. 두 번 잇따라 답이 없으면 더 묻지 않는다.
  function asked(id, d = now()) {
    const log = read(); const item = log.items.find((x) => x.id === id); if (!item) return;
    item.missed = (item.missed || 0) + 1;
    log.asked = dayOf(d); write(log);
  }
  function answer(id, yes) {
    const log = read(); const item = log.items.find((x) => x.id === id); if (!item) return null;
    if (yes) item.missed = 0; else item.off = true;
    write(log); return yes ? item.text : '';
  }
  // 자주 하는 말. 입력 추천이 쓴다.
  const often = () => (enabled() ? read().items.filter((x) => x.text).sort((a, b) => b.at.length - a.at.length).slice(0, 20).map((x) => x.text) : []);
  // 끄면 적어 둔 것을 바로 지운다. 잘못 눌렀다가 되돌릴 수 있게 잠깐만 기억해 두고, 디스크에는 남기지 않는다.
  let kept = null;
  function switched(on) {
    if (on) { if (kept && now() - kept.at < BACK_MS && !store.kv.get(KEY, null)) write(kept.log); kept = null; return; }
    const log = store.kv.get(KEY, null);
    kept = log && { log, at: +now() };
    store.kv.set(KEY, null);
  }
  return { heard, due, asked, answer, often, switched, wipe: () => { kept = null; } };
}
module.exports = { createHabits, KEY };
