'use strict';
/* 기억한 길. 한 번 해낸 부탁의 말과 순서를 이 사람의 PC에만 적어 두고, 같은 부탁을 다시 받으면 AI가 길을 새로 찾지 않고 그대로 따라간다.
   말 속의 값("라인 A")이 적은 글과 같으면 빈칸으로 바꿔 두어 "라인 B"로 부탁해도 된다. 적은 날짜가 그날이면 다음에는 그날 날짜로 적는다.
   비밀번호, 개인정보, 페이지의 내용은 적지 않는다. 화면이 바뀌어 안 맞으면 거기서 멈추고, AI가 다시 찾아 끝내면 새 순서로 고쳐 적는다. */
const { randomUUID } = require('node:crypto');
const { stamp, unstamp, OTHER_DAY } = require('../computer/dates');
const KEY = 'web:routes';
const MOST = { routes: 120, steps: 40, say: 200, text: 300 };
const WRITES = new Set(['type', 'add', 'choose']);
const SETS = new Set(['type', 'choose', 'check', 'uncheck']);
const squeeze = (v) => String(v ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const flat = (v) => squeeze(v).toLowerCase().replace(/[\s,.?!~"'“”‘’()]/g, '');
// 끝의 부탁하는 말은 달라도 같은 부탁이다
const TAIL = '(?:(?:좀|한번|다시|빨리|지금)?(?:해|봐|알려|보여|찾아|정리해|확인해|가져와|열어)?(?:줘|주세요|줄래|주라|줄수있어|줄수있나요|부탁해|부탁드려요|부탁드립니다|봐)?(?:요)?)';
const PARTICLE = /^(?:으로|은|는|이|가|을|를|과|와|로|의|에서|에|도)(?![가-힣])/;
const PAIR = { 을: '을|를', 를: '을|를', 은: '은|는', 는: '은|는', 이: '이|가', 가: '이|가', 과: '과|와', 와: '과|와', 으로: '으로|로', 로: '으로|로' };
const literal = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const counted = (v) => squeeze(v).replace(/\s*[([]?\d[\d,]*\+?[)\]]?\s*$/, '').toLowerCase(); // "받은 편지함 (12)"는 수가 바뀌어도 같은 것이다
const SESSION = /[;?&](?:jsessionid|phpsessid|sid|ssid|token|ticket|code|state|nonce|samlrequest|samlresponse|_csrf)=/i;
const TITLE = (v) => squeeze(v).replace(/\d+/g, '0');
const pairs = (v) => { const t = flat(v); const out = new Set(); for (let i = 0; i < t.length - 1; i += 1) out.add(t.slice(i, i + 2)); return out; };
const near = (a, b) => { const [x, y] = [pairs(a), pairs(b)]; if (!x.size || !y.size) return 0; let n = 0; for (const p of x) if (y.has(p)) n += 1; return (2 * n) / (x.size + y.size); };

const bare = (v) => flat(v).replace(new RegExp(`${TAIL}$`), '');
// "공정 7을"에서 조사만 뗀다. 받침이 있을 때의 을, 없을 때의 를만 조사로 본다("가을"은 그대로)
const noun = (v) => { const m = /^(.*[^\s])([을를])$/.exec(v); if (!m) return v; const c = m[1].codePointAt(m[1].length - 1); const end = c >= 0xac00 && c <= 0xd7a3 ? (c - 0xac00) % 28 > 0 : /[013678lmnr]$/i.test(m[1]); return end === (m[2] === '을') ? m[1] : v; };

// 부탁의 말 → 다시 알아볼 틀. 빈칸 {1}은 무엇이든, 띄어쓰기와 문장 부호는 보지 않는다
function pattern(say) {
  const bits = say.split(/(\{\d\})/); let out = '^'; const names = [];
  for (const [i, bit] of bits.entries()) {
    const slot = /^\{(\d)\}$/.exec(bit);
    if (slot) { names.push(Number(slot[1])); out += '(.{1,60}?)'; continue; }
    let rest = bit; const middle = i > 0 && i < bits.length - 1;
    if (middle && !flat(bit)) throw new Error('빈칸 둘이 붙어 있어 어디서 나눌지 모른다'); // 이런 길은 AI에게 있다고만 알려 준다
    const tail = i ? PARTICLE.exec(rest)?.[0] : '';
    if (tail) { rest = rest.replace(PARTICLE, ''); out += middle && !flat(rest) ? `(?:${PAIR[tail] || tail})` : '(?:으로|은|는|이|가|을|를|과|와|로|의|에서|에|도)?'; } // 조사 하나로만 나뉜 두 빈칸이면 그 조사가 꼭 있어야 한다
    for (const ch of i === bits.length - 1 ? bare(rest) : flat(rest)) out += `[\\s,.?!~"'()]*${literal(ch)}`;
  }
  return { re: new RegExp(`${out}[\\s,.?!~"'()]*${TAIL.replace(/\(\?:/g, '(?:\\s*(?:').replace(/\)/g, '))')}[\\s,.?!~]*$`, 'i'), names };
}
const core = (say) => bare(say.replace(/\{\d\}/g, ''));

// 같은 자리로 돌아온 걸음, 뒤에서 다시 고친 칸, 보기만 한 걸음을 뺀다
function tidy(trail) {
  let steps = trail.filter((s) => !['read', 'scroll'].includes(s.do) && !(s.do === 'wait' && !s.text));
  const last = steps.findLastIndex((s, i) => s.do === 'open' && i && !steps.slice(0, i).some((x) => WRITES.has(x.do) || x.asked));
  if (last > 0) steps = steps.slice(last); // 헤매다가 주소로 바로 간 것이면 앞은 필요 없다
  for (let i = 0; i < steps.length; i += 1) {
    if (!steps[i].at || steps[i].asked) continue;
    const back = steps.findLastIndex((s, j) => j > i && s.at === steps[i].at && steps.slice(i + 1, j + 1).every((x) => ['click', 'back'].includes(x.do) && !x.asked));
    if (back > i && steps.slice(i + 1, back + 1).some((s) => s.moved)) steps = [...steps.slice(0, i + 1), ...steps.slice(back + 1)];
  }
  return steps.filter((s, i) => !SETS.has(s.do) || !steps.slice(i + 1).some((x, j) => SETS.has(x.do) && JSON.stringify(x.target) === JSON.stringify(s.target) && steps.slice(i + 1, i + 1 + j).every((y) => SETS.has(y.do))));
}

function createRoutes({ kv, mask = (v) => v, now = () => new Date() }) {
  const all = () => { const v = kv.get(KEY, []); return Array.isArray(v) ? v : []; };
  const put = (list) => kv.set(KEY, list.sort((a, b) => String(b.usedAt).localeCompare(String(a.usedAt))).slice(0, MOST.routes));
  const change = (id, patch) => put(all().map((r) => (r.id === id ? { ...r, ...patch } : r)));

  // said: 사용자가 친 말. trail: 이번에 제대로 된 걸음들. id가 있으면 그 길을 고쳐 적는다
  function learn({ said, trail, title = '', id = '' }) {
    let steps = tidy(trail);
    if (!steps.length || steps[0].do !== 'open' || steps.length > MOST.steps) return null;
    if (steps.some((s) => s.target && (!s.target.name && !s.target.code || mask(s.target.name || '') !== (s.target.name || '')))) return null; // 이름 없는 자리나 사람 이름으로 찾은 자리는 다음에 믿을 수 없다
    let say = squeeze(said); if (say.length > MOST.say || flat(say).length < 4) return null;
    const slots = [];
    steps = steps.map((s) => {
      const step = { do: s.do, ...(s.url ? { url: s.url } : {}), ...(s.target ? { target: s.target } : {}), ...(s.asked ? { asked: true } : {}) };
      if (s.text === undefined) return step;
      if (!WRITES.has(s.do)) return { ...step, text: s.text };
      const text = squeeze(s.text); const label = s.target?.name || '적을 글';
      const at = flat(text).length >= 2 ? say.toLowerCase().indexOf(text.toLowerCase()) : -1;
      const had = slots.find((x) => x.value.toLowerCase() === text.toLowerCase());
      if (had && at < 0) return { ...step, text: `{${had.n}}` };
      if (at >= 0 && slots.length < 5) { const n = slots.length + 1; say = `${say.slice(0, at)}{${n}}${say.slice(at + text.length)}`; slots.push({ n, label, value: text }); return { ...step, text: `{${n}}` }; }
      const day = stamp(s.text, now());
      if (mask(s.text) !== s.text || s.text.length > MOST.text || (s.do !== 'choose' && OTHER_DAY.test(unstamp(day, null, '')))) return { ...step, ask: label }; // 그때마다 다른 값이다. 다시 할 때 AI나 사람이 정한다
      return { ...step, text: day };
    });
    for (const x of slots) for (let at; (at = say.toLowerCase().indexOf(x.value.toLowerCase())) >= 0;) say = `${say.slice(0, at)}{${x.n}}${say.slice(at + x.value.length)}`; // 같은 말이 더 나오면 같은 빈칸이다. 다시 할 때 둘이 다르면 어느 쪽인지 모르니 따라가지 않는다
    for (const s of steps) if (s.do === 'wait') for (const x of slots) s.text = s.text.split(x.value).join(`{${x.n}}`); // "결과: 라인 A"를 기다렸으면 다음에는 "결과: 라인 B"를 기다린다
    if (mask(say) !== say || /\[[^\]]{1,12} \d+\]/.test(say) || core(say).length < 2) return null;
    const safe = (v) => !SESSION.test(v || '') && mask(v || '') === (v || '');
    if (!safe(steps[0].url)) return null;
    // 지름길: 앞의 걸음이 모두 링크를 따라간 것뿐이면, 다음에는 그 끝의 주소부터 가 본다
    const plain = tidy(trail); let jump = null;
    for (let i = 1; i < plain.length && plain[i].do === 'click' && !plain[i].asked; i += 1) if (plain[i].moved && plain[i].at !== plain[0].at && safe(plain[i].at)) jump = { to: i + 1, url: plain[i].at, title: TITLE(plain[i].title) };
    const t = now().toISOString(); const old = all();
    const twin = old.find((r) => r.id === id) || old.find((r) => core(r.say) === core(say) && r.slots.length === slots.length);
    const route = { id: twin?.id || randomUUID().slice(0, 8), say, slots: slots.map(({ n, label }) => ({ n, label })), steps, ...(jump ? { jump } : {}), host: new URL(steps[0].url).host, title: squeeze(mask(title)).slice(0, 80), made: twin?.made || t, usedAt: t, count: (twin?.count || 0) + 1 };
    put([route, ...old.filter((r) => r.id !== route.id)]);
    return { route, fresh: !twin };
  }
  // 같은 부탁인가. 빈칸에 들어갈 값까지 돌려준다
  function match(text) {
    const said = squeeze(text);
    for (const r of all()) {
      let p; try { p = pattern(r.say); } catch { continue; }
      const m = p.re.exec(said); if (!m) continue;
      const got = p.names.map((n, i) => [n, noun(squeeze(m[i + 1]).replace(/^["'“‘]|["'”’]$/g, ''))]); const values = Object.fromEntries(got);
      if (got.some(([n, v]) => flat(v) !== flat(values[n]))) continue;
      return { route: r, values, ready: !r.steps.some((s) => s.ask) };
    }
    return null;
  }
  // 비슷한 부탁. AI에게 이 길이 있다고 알려 준다
  const like = (text, hosts = []) => all().map((r) => ({ r, n: Math.max(near(text, r.say.replace(/\{\d\}/g, '')), hosts.includes(r.host) ? 0.4 : 0) })).filter((x) => x.n >= 0.4).sort((a, b) => b.n - a.n).slice(0, 3).map((x) => x.r);
  const fill = (step, values) => (step.text === undefined ? step : { ...step, text: unstamp(step.text.replace(/\{(\d)\}/g, (a, n) => values[n] ?? a), now()) });
  const words = (r) => r.say.replace(/\{(\d)\}/g, (_a, n) => `(${r.slots.find((s) => s.n === Number(n))?.label || '값'})`); // 사람이 읽을 말
  return {
    learn, match, like, fill, all, words, find: (id) => all().find((r) => r.id === id) || null,
    used: (id, ok) => { const r = all().find((x) => x.id === id); if (r) change(id, ok ? { usedAt: now().toISOString(), count: r.count + 1, missed: 0 } : { missed: (r.missed || 0) + 1 }); },
    noJump: (id) => change(id, { jump: undefined }),
    remove(id) { const list = all(); put(list.filter((r) => r.id !== id)); return list.length !== all().length; }, wipe: () => kv.set(KEY, [])
  };
}
// 기억해 둔 자리를 지금 화면에서 찾는다. 하나로 정해지지 않으면 찾지 못한 것으로 본다
function spot(items, t) {
  const one = (l) => (l.length === 1 ? l[0] : null);
  const same = items.filter((i) => i.type === t.type && counted(i.name) === counted(t.name || ''));
  if (t.row) return one(same.filter((i) => squeeze(i.row) === t.row)); // 줄마다 있는 단추는 그 줄이 그대로 있을 때만. 하나만 남았다고 다른 줄의 것을 누르지 않는다
  if (same.length === 1) return same[0];
  if (same.length > 1) return (t.code && one(same.filter((i) => i.code === t.code))) || same[t.nth || 0] || null;
  return (t.code && one(items.filter((i) => i.type === t.type && i.code === t.code))) || one(items.filter((i) => counted(i.name) === counted(t.name || '') && t.name)) || null;
}
const sign = (items, i) => { const twins = items.filter((x) => x.type === i.type && counted(x.name) === counted(i.name)); return { type: i.type, name: i.name, ...(i.code ? { code: i.code } : {}), ...(twins.length > 1 ? { nth: twins.indexOf(i), ...(i.row ? { row: squeeze(i.row) } : {}) } : {}) }; };
module.exports = { createRoutes, tidy, spot, sign, pattern, TITLE, KEY };
