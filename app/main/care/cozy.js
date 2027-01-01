'use strict';
// 사람을 챙기는 작은 일들을 한데 잇는다: 되돌리기, 옷장, 놀이와 쉬기, 시차, 습관 알아채기, 엽서, 입력 추천, 고른 글. main.js는 이 함수 하나만 부른다.
const { createWardrobe } = require('./wardrobe');
const { createPlay } = require('./play');
const { createJump } = require('./jump');
const { createMemoryKit } = require('../memory/kit');
const { createTune } = require('./tune');
const { createZones } = require('../agent/instant/zones');
const { createHabits } = require('../proactive/habits');
const postcard = require('./postcard');
const { phrase, voiceOf } = require('./voices');

// 되풀이해도 권할 만한 바로 답하기. 인사, 되돌리기, 놀이, 셈은 그때뿐이다.
const WORTH = new Set(['screen', 'learned', 'list', 'focusStart', 'lunch', 'zoneNow', 'zoneMeet']);
const SETTLE_MS = 2 * 60000; // 켜자마자 말을 겹쳐 하지 않는다

function createCozy({ store, memory = null, undo, care, getConfig, isLocked, applySettings, say, bubble, bus, windows, ask, match, selection, restore = (v) => v, now = () => new Date() }) {
  const started = +now(); let breath = null;
  const line = (kind, values) => phrase(getConfig(), voiceOf(getConfig()).lines[kind][0], values);
  const wardrobe = createWardrobe({ store, care, getConfig, now, applyPet: (pet) => applySettings({ pet }), locked: () => isLocked('pet.dress') });
  const habits = createHabits({ store, getConfig, now, skip: (text) => { const m = match(text); return Boolean(m) && !WORTH.has(m.kind); } });
  const zones = createZones({ store });
  const play = createPlay({ store, breathe: startBreath });
  let card = null; // 방금 만든 엽서. 대화창을 나중에 열어도 이어서 꾸밀 수 있게, 다음 말을 하기 전까지만 들고 있는다
  const cards = { ...postcard, run(intent, how) { const r = postcard.run(intent, how); card = r.more?.card ?? null; return r; } };
  const tune = createTune({ getConfig, isLocked, applySettings, undo, windows });
  const kits = [{ ...undo, run: undo.answer }, wardrobe, play, zones, cards, tune, ...(memory ? [createMemoryKit({ memory, getConfig, onChange: () => bus.emit('data', { kind: 'memory' }) })] : []), createJump({ windows })];

  // 1분 같이 쉬기. 캐릭터가 커졌다 작아졌다 하는 대로 따라 쉬면 된다. 캐릭터가 안 보이면 말로만 안내한다.
  function startBreath() {
    const w = windows.pet(); const { pet } = getConfig();
    if (!w || w.isDestroyed() || !w.isVisible() || pet.dnd || pet.lowPower) return false;
    clearTimeout(breath);
    say({ event: 'breathe', kind: 'breathe', text: line('breathe'), ttlMs: 60000, actions: [{ id: 'breathe_stop', label: '그만할래' }] });
    breath = setTimeout(() => { breath = null; say({ event: 'breathed', text: line('breathed'), ttlMs: 6000 }); }, 60500); breath.unref?.();
    return true;
  }
  const clipboardLocked = () => isLocked('capabilities.clipboard') && !getConfig().capabilities.clipboard; // 회사가 복사한 글 읽기를 잠갔는가
  function stopBreath() { clearTimeout(breath); breath = null; bus.emit('breathe_end'); }

  // 먼저 건네는 말 하나. 말해도 되는 때인지는 스케줄러가 이미 봤다. 다른 말이 떠 있으면 다음에 한다.
  function nudge(d) {
    if (d - started < SETTLE_MS || bubble.get()) return null;
    const news = getConfig().care.enabled && !isLocked('pet.dress') ? wardrobe.news() : null;
    if (news) {
      news.done(); const last = news.hats.at(-1); const many = news.hats.length > 1;
      return { event: 'gift', kind: 'notice', ttlMs: 30000, text: many ? line('gifts', { 수: news.hats.length }) : line('gift', { 옷: last.name }), actions: many ? [{ id: 'ask:옷장 열어 줘', label: '열어 볼래' }] : [{ id: `dress:${last.id}`, label: '써 볼래' }] };
    }
    const habit = habits.due(d);
    if (habit) {
      habits.asked(habit.id, d);
      return { event: 'news', ttlMs: 60000, text: line('habit', { 때: habit.label, 말: habit.text }), actions: [{ id: `habit_do:${habit.id}`, label: '해 줘' }, { id: `habit_no:${habit.id}`, label: '그만 물어봐' }] };
    }
    return null;
  }
  // 말풍선 단추. 처리했으면 true.
  function press(kind, value) {
    if (kind === 'undo') { const r = undo.run(value); say({ event: r.ok ? 'todo_added' : undefined, text: r.ok ? line('undone') : r.error, ttlMs: 5000 }); return true; }
    if (kind === 'dress') { const r = wardrobe.wear(value); if (r.ok) say({ event: 'dressed', text: line('dressed'), ttlMs: 5000 }); else say({ text: r.error, ttlMs: 5000 }); return true; }
    if (kind === 'breathe') { if (!startBreath()) ask('같이 쉬자'); return true; }
    if (kind === 'breathe_stop') { stopBreath(); return true; }
    if (kind === 'habit_do') { const text = habits.answer(value, true); if (text) { habits.heard(text); ask(text); } return true; }
    if (kind === 'habit_no') { habits.answer(value, false); say({ text: line('habitOff'), ttlMs: 4000 }); return true; }
    return false;
  }

  return { kits, tune, nudge, press, wardrobe, habits, zones, selection, heard(text) { card = null; habits.heard(text); }, card: () => card && restore(card), quickOpened: () => selection.warm(), settingsChanged(before, next) { if (before.proactive.habits !== next.proactive.habits) habits.switched(next.proactive.habits !== false); }, clipboardLocked, wipe() { undo.clear(); habits.wipe(); card = null; }, close: () => clearTimeout(breath) };
}
module.exports = { createCozy };
