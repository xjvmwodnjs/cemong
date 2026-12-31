'use strict';
const { checkBlocks } = require('./blocks');
// 카드: 기능이 화면에 보여 줄 내용을 담는 단 하나의 모양. 기능은 HTML을 만들지 않고 이 모양만 돌려준다.
// 길이와 개수를 여기서 자르므로, 어떤 기능이 만들든 화면이 넘치거나 깨지지 않는다.
const LIMIT = { title: 40, text: 1200, item: 160, note: 160, label: 14, items: 8, buttons: 3, copy: 200000, value: 2000 };
const TONES = ['', 'good', 'warn'];
const isObject = (v) => Boolean(v) && Object.getPrototypeOf(v) === Object.prototype;

function text(value, max, where, required = false) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error(`${where}이(가) 비어 있어.`);
    return '';
  }
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error(`${where}은(는) 글이어야 해.`);
  const clean = String(value).trim();
  return clean.length > max ? `${clean.slice(0, max - 3).trimEnd()}...` : clean;
}

// 버튼은 기능의 actions 이름(id)을 부르거나, ask에 적은 말을 대화창에서 물어본다. 둘 다 사람이 눌렀을 때만 일어난다.
function button(raw, actions, where) {
  if (!isObject(raw)) throw new Error(`${where}은(는) { id, label } 모양이어야 해.`);
  const label = text(raw.label, LIMIT.label, `${where}.label`, true);
  if (raw.ask !== undefined) return { id: 'ask', label, value: text(raw.ask, LIMIT.value, `${where}.ask`, true) };
  if (typeof raw.id !== 'string' || !(raw.id === 'dismiss' || actions.includes(raw.id))) {
    throw new Error(`${where}.id '${raw.id}'에 맞는 actions 함수가 없어.`);
  }
  if (raw.value !== undefined && !['string', 'number'].includes(typeof raw.value)) throw new Error(`${where}.value는 글이나 숫자여야 해.`);
  if (String(raw.value ?? '').length > LIMIT.value) throw new Error(`${where}.value가 너무 길어. box에 저장하고 id만 넣어 줘.`);
  return { id: raw.id, label, value: raw.value === undefined ? '' : String(raw.value) };
}

const buttons = (raw, actions, where) => {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > LIMIT.buttons) throw new Error(`${where}은(는) ${LIMIT.buttons}개까지의 목록이어야 해.`);
  return raw.map((b, i) => button(b, actions, `${where}[${i}]`));
};

function checkCard(raw, actions = []) {
  if (!isObject(raw)) throw new Error('카드는 객체여야 해.');
  const unknown = Object.keys(raw).filter((k) => !['title', 'text', 'items', 'buttons', 'note', 'copy', 'blocks'].includes(k));
  if (unknown.length) throw new Error(`카드에 없는 칸이야: ${unknown.join(', ')}`);
  if (raw.items !== undefined && !Array.isArray(raw.items)) throw new Error('items는 목록이어야 해.');
  const all = raw.items || [];
  const items = all.slice(0, LIMIT.items).map((it, i) => {
    const o = typeof it === 'string' ? { text: it } : it;
    if (!isObject(o)) throw new Error(`items[${i}]는 글이나 객체여야 해.`);
    if (o.tone !== undefined && !TONES.includes(o.tone)) throw new Error(`items[${i}].tone은 good 또는 warn이야.`);
    return { text: text(o.text, LIMIT.item, `items[${i}].text`, true), sub: text(o.sub, LIMIT.item, `items[${i}].sub`), tone: o.tone || '', buttons: buttons(o.buttons, actions, `items[${i}].buttons`) };
  });
  const more = all.length - items.length;
  return {
    title: text(raw.title, LIMIT.title, '카드 title', true), text: text(raw.text, LIMIT.text, '카드 text'), items,
    buttons: buttons(raw.buttons, actions, '카드 buttons'),
    note: text(raw.note, LIMIT.note, '카드 note') || (more > 0 ? `이 밖에 ${more}개 더 있어.` : ''),
    copy: raw.copy === undefined ? '' : String(raw.copy).slice(0, LIMIT.copy),
    blocks: checkBlocks(raw.blocks, actions)
  };
}
module.exports = { checkCard, LIMIT };
