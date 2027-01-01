'use strict';
/* 동료에게 알려 줘도 되는 것. 기본은 아무것도 없고, 주인이 정한 세 가지만 나간다.
     알려 둔 것(notes)   짧은 글. 명함에 실려 내 PC가 꺼져 있어도 누구나 읽는다
     주제(topics)        낱말. 그 낱말이 제목이나 본문에 든 내 자료만, 정한 사람에게만
     자료 하나(allow.js)  CE몽이 먼저 묻거나 주인이 고른 그 자료만, 정한 사람에게만. "안 돼"라고 한 자료와 말하지 않을 낱말도 거기서 본다
   고르는 일은 AI가 아니라 낱말 맞추기로 한다. 질문에 무슨 말이 적혀 있어도 정한 것 밖의 자료가 나갈 수 없다. 나가기 전에 팀용 개인정보 빼기를 한 번 더 지난다. */
const { randomUUID } = require('node:crypto');
const { redact, privateError } = require('../team/redact');
const { localDay } = require('../localTime');
const { createBreath } = require('../breath');
const { createPapers, holds } = require('./papers');
const { createAllow } = require('./allow');
const { ROLE, ROLE_MAX, isRole } = require('./people');

const MAX = { notes: 10, title: 60, note: 600, topics: 30, words: 5, hidden: 1000, read: 60, items: 5, item: 1500, wide: 2, shelf: 40, shelfItem: 4000, shelfAll: 150000, look: 60000 };
const PLAIN = new Set(('자료 문서 파일 메일 회의 보고 보고서 내용 정리 요약 최근 오늘 어제 관련 대한 대해 상황 현황 어때 어떻게 어떤 어디 언제 누가 누구 무엇 무슨 뭐야 있어 있나 있는 있으면 있을까 알려 알려줘 알려줄래 알고 아는 보내 보내줘 좀 혹시 지금 이거 저거 그거 우리 그리고 '
  + '주세요 해줘 줄래 궁금 궁금해 물어봐 물어봐줘 찾아 찾아줘 결과 진행 과제 업무 사람 what when who how the and').split(' '));
const PARTICLE = /(?:에서는|에서|에게|으로|부터|까지|하고|이랑|이야|인가|은|는|이|가|을|를|의|도|만|에|로|와|과|랑|야)$/;

// 질문에서 찾을 낱말. 조사를 떼고 흔한 말은 뺀다.
function terms(question) {
  const out = [];
  for (const raw of String(question).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) || []) {
    const cut = raw.replace(PARTICLE, '');
    const w = /[가-힣]/.test(raw) && [...cut].length >= 2 ? cut : raw;
    if ([...w].length >= 2 && !PLAIN.has(w) && !PLAIN.has(raw) && !out.includes(w)) out.push(w);
  }
  return out.slice(0, 10);
}
// 낱말이 가장 많이 모인 자리를 줄 단위로 잘라 준다.
function excerpt(text, wanted, size) {
  if (text.length <= size) return text.trim();
  const low = text.toLowerCase();
  let best = { at: 0, score: -1 };
  for (const w of wanted) {
    for (let p = low.indexOf(w), n = 0; p >= 0 && n < 20; p = low.indexOf(w, p + w.length), n += 1) {
      const at = Math.max(0, p - Math.floor(size / 4));
      const part = low.slice(at, at + size);
      const score = wanted.filter((x) => part.includes(x)).length;
      if (score > best.score) best = { at, score };
    }
  }
  const line = best.at ? text.lastIndexOf('\n', best.at) + 1 : 0;
  const at = best.at - line < size / 4 ? line : best.at;
  return `${at ? '…' : ''}${text.slice(at, at + size).replace(/[\uD800-\uDBFF]$/, '').trim()}${at + size < text.length ? '…' : ''}`;
}
// 글 묶음에서 질문에 맞는 것을 잘 맞는 차례로. 낱말이 셋 이상이면 둘은 맞아야 한다. 찾을 낱말이 없으면("최근 자료 보여 줘") 새것부터 준다.
function rank(question, docs, limit) {
  const wanted = terms(question);
  if (!wanted.length) return { wanted, docs: docs.slice(0, Math.min(3, limit)) };
  const scored = docs.map((d) => {
    const [title, body] = [d.title.toLowerCase(), d.text.toLowerCase()];
    const inTitle = wanted.filter((w) => title.includes(w)).length;
    const inAll = wanted.filter((w) => title.includes(w) || body.includes(w)).length;
    return { d, hit: inAll, score: inAll * 3 + inTitle * 2 };
  });
  const need = wanted.length >= 3 ? 2 : 1;
  return { wanted, docs: scored.filter((s) => s.hit >= need).sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.d) };
}

function createShare({ store, box, getConfig, policy = () => ({}), ledger = () => null, team = () => null, onChange = () => {} }) {
  const [notes, topics] = [box('notes'), box('topics')];
  const papers = createPapers({ store, getConfig, ledger });
  const allow = createAllow({ box, papers, team, onChange });
  const safe = (value) => redact(String(value ?? ''), { extraPatterns: policy().redactPatterns, me: getConfig().user?.name });
  const saved = (item) => { onChange(); return { ok: true, item }; };
  const wordsOf = (v) => [...new Set((Array.isArray(v) ? v.join(',') : String(v ?? '')).split(/[,\n]/).map((w) => w.trim().slice(0, 40)).filter(Boolean))].slice(0, MAX.words);
  const vagueIn = (list) => list.find((w) => [...w].length < 2 || PLAIN.has(w.toLowerCase()));
  const withWord = (f, words) => words.some((w) => holds(f, w));

  /* 이 낱말이 든 자료(새것부터). 주인에게 보여 주는 목록과 나가는 것이 모두 여기서 나온다.
       hidden  주인이 뺀 것
       since   낱말마다, 많아서 다 보여 주지 못했을 때 그 앞은 자르는 때
       records 내가 적은 과제 기록도 함께 연 주제인지. 예전에 연 주제는 먹인 자료만 보여 주고 열었으므로 그대로 둔다
       kept    나가지 않기로 한 것(allow.js) */
  const cutOf = (words, records) => words.map((w) => papers.cut(w, records));
  const newer = (a, b) => (a.createdAt < b.createdAt ? 1 : -1);
  function matching({ words, hidden = [], since = [], records = false }, kept = allow.kept()) {
    const found = new Map();
    const mine = records ? papers.records() : [];
    words.forEach((w, i) => { for (const f of [...papers.feeds(w), ...mine.filter((r) => holds(r, w))]) if (!hidden.includes(f.id) && !kept.has(f.id) && f.createdAt > (since[i] || '')) found.set(f.id, f); });
    return [...found.values()].sort(newer);
  }
  // 밖으로 나갈 모습. 사적인 내용이면 아예 뺀다. 가린 뒤에 자른다. 먼저 자르면 번호나 이름이 잘린 자리에 반쪽이 남는다.
  function out(doc, wanted, size) {
    const near = doc.text.length > MAX.look ? excerpt(doc.text, wanted, MAX.look).slice(60, -60) : doc.text;
    const [title, all] = [safe(doc.title).text.slice(0, 120), safe(near).text];
    const text = excerpt(all, wanted, size);
    return !text || privateError(title, all) ? null : { title, text, day: doc.day };
  }
  const load = (list, picked = false) => list.slice(0, MAX.read).map((f) => papers.get(f.id)).filter((f) => f && (picked || !allow.wordIn(f))); // picked: 주인이 지금 직접 고른 것
  const serve = (docs, wanted, size) => docs.map((d) => ({ id: d.id, item: out(d, wanted, size) })).filter((x) => x.item);
  const open = (id) => topics.list().filter((t) => t.on !== false && allow.covers(t, id));

  return {
    safe, allow, papers,
    notes: () => notes.list(),
    putNote({ id = '', title, text }) {
      const [t, b] = [safe(title).text.trim().slice(0, MAX.title), safe(text).text.trim().slice(0, MAX.note)];
      if (!b) return { ok: false, error: '알려 둘 글을 적어 줘.' };
      const no = privateError(t, b);
      if (no) return { ok: false, error: no };
      if (!notes.get(id) && notes.list().length >= MAX.notes) return { ok: false, error: `알려 둘 것은 ${MAX.notes}개까지야. 하나를 지우고 다시 해 줘.` };
      return saved(notes.put({ id: notes.get(id) ? id : randomUUID(), title: t || b.split('\n')[0].slice(0, 30), text: b }));
    },
    dropNote(id) { const ok = notes.remove(String(id)); onChange(); return { ok }; },
    // 별명 밑에 보이는 맡은 일 한 줄. 비우면 지운다
    setRole(value) {
      const old = notes.list().find(isRole);
      const text = safe(String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, ROLE_MAX)).text.slice(0, ROLE_MAX).trim();
      if (text) return this.putNote({ id: old?.id, title: ROLE, text });
      return old ? this.dropNote(old.id) : { ok: true };
    },

    topics: () => topics.list(),
    // 켜기 전에 주인이 보는 목록. 무엇이 나갈 수 있게 되는지 그대로 보여 준다.
    preview({ words, hidden = [], records = false }) {
      const list = wordsOf(words);
      const since = cutOf(list, records);
      const all = matching({ words: list, since, records });
      const kept = list.length ? matching({ words: list, since, records }, new Set()).length - all.length : 0; // 말하지 않기로 해서 빠진 것의 수
      return { ok: true, words: list, since, kept, total: all.filter((f) => !hidden.includes(f.id)).length, more: since.some(Boolean), items: all.map((f) => ({ id: f.id, title: f.title, day: f.day, off: hidden.includes(f.id), ...(f.record ? { record: true } : {}) })) };
    },
    // since: 미리보기가 준 것을 그대로 받는다. 본 뒤 저장하기 전에 자료가 바뀌어도 본 것만 나간다.
    putTopic({ id = '', words, all = false, to = [], unit = '', away = false, on = true, hidden = [], since, records = false }) {
      const list = wordsOf(words);
      if (!list.length) return { ok: false, error: '과제나 제품 이름처럼 자료에 나오는 낱말을 적어 줘.' };
      const vague = vagueIn(list);
      if (vague) return { ok: false, error: `'${vague}'은(는) 너무 넓어서 엉뚱한 자료까지 나갈 수 있어. 과제나 제품 이름으로 적어 줘.` };
      const who = allow.audience({ all, to, unit });
      if (who.error) return { ok: false, error: who.error };
      const old = topics.get(id);
      if (!old && topics.list().length >= MAX.topics) return { ok: false, error: `주제는 ${MAX.topics}개까지야.` };
      if (hidden.length > MAX.hidden) return { ok: false, error: '뺀 자료가 너무 많아. 더 좁은 낱말로 주제를 열어 줘.' }; // 넘친 것을 버리면 뺀 자료가 도로 나간다
      const cut = Array.isArray(since) && since.length === list.length ? since.map(String) : old && old.words.join() === list.join() && Boolean(old.records) === records ? old.since || [] : cutOf(list, records);
      return saved(topics.put({ id: old ? id : randomUUID(), words: list, ...who, records: records === true, away: away === true && !allow.unitOnly(who), on: on !== false, hidden: hidden.map(String), since: cut }));
    },
    dropTopic(id) { const ok = topics.remove(String(id)); onChange(); return { ok }; },
    // 말하지 않을 낱말. 이 낱말이 든 자료는 무엇을 열어 두었든 대신 답할 때 쓰지 않는다
    hush(words) {
      const list = wordsOf(words);
      if (!list.length) return { ok: false, error: '말하지 않을 낱말을 적어 줘.' };
      const vague = vagueIn(list);
      if (vague) return { ok: false, error: `'${vague}'은(는) 너무 넓어서 다른 자료까지 모두 막혀. 과제나 제품 이름으로 적어 줘.` };
      const r = allow.hush(list);
      return r.ok ? { ...r, notes: notes.list().filter((n) => withWord(n, list)).map((n) => n.title) } : r; // 미리 알려 둔 글에 그 낱말이 있으면 주인이 직접 지워야 한다
    },
    // 모두에게 연 주제에 이미 들어 있는가. 그러면 다시 묻지 않는다
    openToAll: (doc) => topics.list().some((t) => t.on !== false && t.all && (!doc.record || t.records) && !t.hidden.includes(doc.id) && withWord(doc, t.words)),
    // 제목이나 본문으로 내 것 찾기. 주인이 자료 하나를 고를 때 쓴다. 제목에 맞은 것이 먼저
    look(query, limit = 30) {
      const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
      const feeds = words.length ? words.flatMap((w) => papers.feeds(w)) : papers.feeds('', limit);
      const all = [...new Map([...feeds, ...papers.records()].map((d) => [d.id, d])).values()].map((d) => ({ d, title: words.every((w) => d.title.toLowerCase().includes(w)) }));
      const hit = all.filter(({ d, title }) => title || (words.length === 1 && !d.record) || words.every((w) => holds(d.record ? d : papers.get(d.id) || d, w)));
      return hit.sort((a, b) => Number(b.title) - Number(a.title) || newer(a.d, b.d)).slice(0, limit).map(({ d }) => ({ id: d.id, title: d.title, day: d.day, state: allow.shown(d.id), ...(d.record ? { record: true } : {}) }));
    },
    // 이 자료에서 실제로 나갈 수 있는 글 전부(이름과 연락처를 뺀 것). 사적인 내용이면 null. mark는 이때의 지문으로, 허락할 때 그대로 돌려받는다. more면 너무 길어 앞부분만이다
    peek(id) { const d = papers.get(id); const item = d && out(d, [], MAX.look); return item ? { ...item, mark: allow.stamp(id), state: allow.of(id), more: d.text.length > MAX.look } : null; },

    // 이 사람(who)의 질문에 줄 수 있는 것. 허락한 주제 안에서만 찾는다.
    find({ question, who, wide = false }) {
      if (wide && !terms(question).length) return []; // 모두에게 물은 막연한 말에 저마다 새 자료를 보내지 않는다
      const mine = rank(question, notes.list().map((n) => ({ ...n, day: localDay(n.updatedAt) })), 2);
      const kept = allow.kept();
      const list = [...new Map([...open(who).flatMap((t) => matching(t, kept)), ...allow.docs(who).filter((d) => !kept.has(d.id))].map((f) => [f.id, f])).values()].sort(newer);
      // 본문까지 읽을 것을 먼저 추린다. 세 글자 이상은 찾기 색인으로, 나머지는 새것부터.
      const hits = new Map();
      for (const w of terms(question)) {
        if ([...w].length >= 3) for (const f of papers.feeds(w)) hits.set(f.id, (hits.get(f.id) || 0) + 1);
        for (const d of list) if (d.record && holds(d, w)) hits.set(d.id, (hits.get(d.id) || 0) + 1);
      }
      const docs = load(list.sort((a, b) => (hits.get(b.id) || 0) - (hits.get(a.id) || 0)));
      const got = rank(question, docs, wide ? MAX.wide : MAX.items);
      return [...(mine.wanted.length ? serve(mine.docs, mine.wanted, MAX.note).map((x) => ({ ...x, note: true })) : []), ...serve(got.docs, got.wanted, wide ? 1000 : MAX.item)];
    },
    // 주인이 직접 답할 때 고를 수 있는 것. 내 자료 전부에서 찾아 주인에게만 보여 준다.
    suggest(question) {
      const found = new Map();
      const mine = papers.records();
      for (const w of terms(question)) for (const f of [...papers.feeds(w, 30), ...mine.filter((r) => holds(r, w)).slice(0, 30)]) found.set(f.id, f);
      return rank(question, load([...found.values()], true), 8).docs.map((d) => ({ id: d.id, title: d.title, day: d.day, ...(d.record ? { record: true } : {}) }));
    },
    give: (question, ids) => serve(load(ids.slice(0, MAX.items).map((id) => ({ id })), true), terms(question), MAX.item).map((x) => ({ ...x, mark: allow.stamp(x.id) })),
    // 꺼져 있을 때도 답하도록 맡겨 둘 묶음. 볼 수 있는 사람이 같은 주제끼리 모은다. 자료마다 개인정보를 다시 빼느라 오래 걸리므로 숨을 고르며 한다.
    async shelf() {
      const rest = createBreath();
      const groups = new Map();
      const kept = allow.kept();
      const put = (a, kind, v) => {
        const to = a.all ? [] : [...new Set(a.to || [])].sort(); // 조직에게 연 것은 맡기지 않는다(allow.js의 unitOnly)
        if (!a.all && !to.length) return;
        const key = a.all ? '*' : to.join(' ');
        const g = groups.get(key) || { all: a.all === true, to, topics: [], papers: [] };
        g[kind].push(v);
        groups.set(key, g);
      };
      for (const t of topics.list()) if (t.away && t.on !== false) put(t, 'topics', t);
      for (const x of allow.left()) { const d = allow.still(x); if (d && !kept.has(d.id)) put(x, 'papers', d); }
      let room = MAX.shelfAll;
      const out = [];
      for (const { all, to, topics: list, papers: single } of groups.values()) {
        const docs = [];
        const words = list.flatMap((t) => t.words.map((w) => w.toLowerCase()));
        for (const f of [...new Map([...single, ...list.flatMap((t) => matching(t, kept))].map((x) => [x.id, x])).values()].slice(0, MAX.shelf)) {
          if (rest.due()) await rest();
          const [got] = serve(load([f]), words, MAX.shelfItem);
          if (!got) continue;
          if (got.item.text.length > room) break;
          room -= got.item.text.length;
          docs.push(got.item);
        }
        if (docs.length) out.push({ all, to, docs });
      }
      return out;
    },
    touches: (feed) => topics.list().some((t) => t.away && t.on !== false && withWord(feed, t.words)),
    away: () => topics.list().some((t) => t.away && t.on !== false) || allow.left().length > 0,
    records: () => topics.list().some((t) => t.away && t.on !== false && t.records) || allow.left().some((x) => x.id.startsWith('rec:')) // 맡겨 둔 것에 과제 기록이 있는가
  };
}
// 맡겨 둔 묶음에서 찾기(묻는 쪽)
function search(question, docs, limit = MAX.items) {
  const clean = docs.filter((d) => typeof d?.title === 'string' && typeof d?.text === 'string');
  const r = rank(question, clean, limit);
  return r.docs.map((d) => ({ title: d.title.slice(0, 120), text: excerpt(d.text, r.wanted, MAX.item), day: String(d.day || '').slice(0, 10) }));
}
module.exports = { createShare, search, terms, excerpt, MAX };
