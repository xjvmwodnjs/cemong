'use strict';
// 사내에서 만든 것을 두는 곳(site/). 틀은 밖에서 고쳐 통째로 바꿔 넣으므로, 사내 것은 모두 여기에 있어야 한다. 약속은 docs/SITE.md.
const fs = require('node:fs');
const path = require('node:path');

const SITE = path.join(__dirname, '..', '..', 'site');
const PROMPT_LIMIT = 3000;
const texts = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : []);
const pairs = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v).filter(([k, x]) => k.trim() && typeof x === 'string' && x.trim()) : []);

const sitePath = (...parts) => path.join(SITE, ...parts);

// 우리 팀 낱말. 한 칸이 틀려도 나머지는 쓴다. 모양이 틀린 것은 problems로 알린다.
function readWords(file = sitePath('words.json')) {
  const empty = { say: new Map(), kinds: {}, final: [], apps: new Map(), problems: [] };
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '')); } catch (e) {
    return e.code === 'ENOENT' ? empty : { ...empty, problems: ['site/words.json을 읽지 못했어. 쉼표와 따옴표를 확인해 줘.'] };
  }
  const known = ['say', 'kinds', 'final', 'apps'];
  const problems = Object.keys(raw || {}).filter((k) => !k.startsWith('_') && !known.includes(k)).map((k) => `site/words.json에 모르는 칸이 있어: ${k}`);
  return {
    say: new Map(pairs(raw?.say).map(([k, v]) => [k.trim(), v.trim()])),
    kinds: Object.fromEntries(Object.entries(raw?.kinds || {}).map(([k, v]) => [k, texts(v)])),
    final: texts(raw?.final), // 짧은 글자 하나는 보통 낱말까지 막는다
    apps: new Map(pairs(raw?.apps).map(([k, v]) => [k.trim().toLowerCase(), v.trim()])),
    problems
  };
}
let cached = null;
const words = () => (cached ||= readWords());

// 우리 팀 지시문. 길면 앞의 규칙을 잊는 모델이 많아 상한을 둔다.
function prompt(file = sitePath('prompt.txt')) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8').replace(/^\ufeff/, ''); } catch { return ''; }
  return text.split(/\r?\n/).filter((l) => !l.startsWith('#!')).join('\n').trim().slice(0, PROMPT_LIMIT);
}

module.exports = { SITE, sitePath, readWords, words, prompt, PROMPT_LIMIT };
