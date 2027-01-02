'use strict';
/* 로그인. 기억해 둔 것이 있으면 창 없이 들어가고, 없으면 한 번 물어본다. 사람이 창에서 직접 해도 된다. 끝나면 하던 일을 이어 간다.
   지키는 것: 정해 둔 주소의 비밀번호 칸에만 적는다(logins/store.js의 open). 기억해 둔 것은 한 번만 넣어 보고, 안 되면 다시 적어 줄 때까지 쓰지 않는다(여러 번 틀리면 회사 계정이 잠긴다).
   인증번호, 그림 글자, 비밀번호 바꾸기, 페이지가 되묻는 말은 대신하지 않고 창을 꺼낸다. 비밀번호는 기록에도, 기억하는 길에도, AI에게도 가지 않는다. */
const rules = require('./rules');
const { sleep } = require('./tab');
const { josa } = require('../josa');

const WAIT = 15 * 60000;   // 사람을 기다리는 가장 긴 시간
const UNSEEN = 5 * 60000;  // 아무것도 누르지 않을 때
const NEXT = 15000;        // 적고 나서 다음 화면이 나올 때까지
const LOGINISH = /로그인|log-?\s?in|sign-?\s?in|비밀번호|password|사번|sso|인증/i;
const TITLED = /로그인|log-?\s?in|sign-?\s?in|본인\s*확인|추가\s*인증|2단계/i;
const ADDRESS = /(?:^|[/._-])(?:login|log-in|signin|sign-in|logon|sso|adfs|otp|mfa|2fa)(?:[/._?-]|$)/i;
const originOf = (url) => rules.parse(url)?.origin || '';
const by = (name) => `${name}${(name.charCodeAt(name.length - 1) - 0xac00) % 28 === 8 ? '로' : josa(name, '으로', '로')}`; // 계정으로, 포털로
// 적은 비밀번호를 그대로 되비추는 페이지가 있다(주소에 싣거나, 틀렸다며 보여 주거나). AI와 화면에 가기 전에 지운다
function cover(p, secrets) {
  const all = [...(secrets || [])].flatMap((v) => [v, encodeURIComponent(v)]).filter((v, i, a) => v.length >= 6 && a.indexOf(v) === i); if (!all.length) return p;
  const wash = (v) => (typeof v === 'string' ? all.reduce((t, x) => t.split(x).join('●●●●'), v) : Array.isArray(v) ? v.map(wash) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, wash(x)])) : v);
  return wash(p);
}

// 로그인해야 하는 화면인가. gate는 비밀번호 칸이 아직 없는 로그인 화면(아이디부터 묻기, 인증번호)
const locked = (p) => p.status === 401 || Boolean(p.gate) || (p.secret && LOGINISH.test(`${p.title} ${p.url} ${p.lines.slice(0, 40).join(' ')}`));
const maybe = (p) => !p.secret && p.status < 400 && p.lines.length < 60 && (TITLED.test(p.title) || ADDRESS.test((() => { const u = rules.parse(p.url); return u ? u.host + u.pathname : ''; })()));

function createSignIn({ tabOf, read, need, hide, state, logins, asking = () => false, onHand = () => {}, log, oops }) {
  // ── 한 번 들어가 보기: { ok } 또는 { why, say } ──
  async function enter(j, who, signal) {
    const tab = tabOf(j); j.mute.add(who.password); if (j.page.status === 401) return knock(j, who, signal);
    let d = await tab.door(); if (!d || d.many || d.picky || d.stage === 'code') return { why: 'hand' };
    if (d.origin !== who.origin) return { why: 'moved' };
    j.doing = '로그인하는 중'; state();
    const was = tab.moved(); let heard = '';
    if (!(await tab.sign(d, { ...who, press: !d.code }))) return { why: 'hand' };
    if (d.code) return { why: 'code' }; // 아이디와 비밀번호는 적어 뒀다. 인증번호만 사람이
    for (const end = Date.now() + NEXT; ;) {
      await sleep(250, signal); await tabOf(j).settle({ most: 4000, signal });
      const p = await read(j); const back = p.said.find((s) => s.kind === 'confirm_no'); heard = p.said.find((s) => s.kind === 'alert')?.text || heard;
      if (back) return { why: 'asked', say: back.text };
      if (p.gate === 'code') return { why: 'code' };
      if (p.status >= 500 || p.failed) return { why: 'down' };
      if (!locked(p)) return { ok: true };
      const now = p.status === 401 ? null : await tabOf(j).door();
      if (now && now.many) return { why: 'hand' }; // 비밀번호를 바꾸라는 화면
      if (now && now.origin !== who.origin) return { why: 'next' }; // 로그인 서버로 넘어갔다
      if (d.stage === 'user' && now?.pass) { d = now; if (!(await tabOf(j).sign(d, who))) return { why: 'hand' }; continue; } // 아이디 다음에 비밀번호를 묻는 곳
      if (heard || (tabOf(j).moved() !== was && d.pass && now?.pass) || Date.now() > end) return { why: d.pass || p.status === 401 ? 'wrong' : 'hand', say: heard };
    }
  }
  async function knock(j, who, signal) {
    const url = j.page.url; if (originOf(url) !== who.origin) return { why: 'moved' };
    j.doing = '로그인하는 중'; state(); await tabOf(j).knock(url, who, signal); const p = await read(j);
    return p.status === 401 ? { why: 'wrong' } : p.status >= 500 ? { why: 'down' } : { ok: true };
  }
  const place = async (j) => (j.page.status === 401 ? originOf(j.page.url) : (await tabOf(j).door())?.origin || '');

  // ── 기억해 둔 것으로 ──
  async function own(j, signal) {
    for (let hop = 0; hop < 3; hop += 1) {
      const origin = await place(j); const e = origin && logins.at(origin);
      if (!e) return { why: 'none', origin };
      if (e.wrong) return { why: 'old', origin, e };
      if (logins.often(origin)) return { why: 'often', origin };
      if (logins.locked?.()) return { why: 'pin', origin, e };
      const who = logins.open(e.id, origin); if (!who) return { why: 'none', origin };
      const r = await enter(j, { ...who, origin }, signal); log('login', { do: 'own', ok: r.ok === true, code: r.why });
      if (r.why === 'wrong') logins.wrong(e.id); else if (r.ok || r.why === 'next' || r.why === 'code') logins.went(e.id, origin);
      if (r.why !== 'next') return { ...r, origin, e };
    }
    return { why: 'often', origin: await place(j) };
  }

  // 사람에게 할 말. can: 작은 창에 적어 주면 내가 들어갈 수 있는가, offer: 누르기만 하면 되는 기억해 둔 것
  async function ask(j, r) {
    const host = rules.hostOf(r.origin || j.page.url); const say = String(r.say || '').slice(0, 80);
    const d = j.page.status === 401 ? { pass: 1 } : await tabOf(j).door().catch(() => null);
    const hand = { code: `${host}에서 인증번호를 물어봐. 그것만 창에서 직접 해 줘. 창을 볼래?`, asked: `${host}에서 "${say}"라고 물어. 직접 답해 줘. 창을 볼래?`, often: `${host}에 자꾸 다시 로그인하라고 나와. 창에서 한번 봐 줄래?`, hand: `${host}의 로그인은 창에서 직접 해야 해. 창을 볼래?`, down: `${host}가 지금 로그인을 받지 못하고 있어. 창을 볼래?` }[r.why];
    const can = !hand && Boolean(d) && !d.many && !d.picky && d.stage !== 'code' && Boolean(r.origin); const more = { can, origin: r.origin || '', login: r.e?.id || '' };
    if (hand) return need('login', hand, more);
    if (!can) return need('login', `${host}에 로그인해야 해. 창을 볼래?`, more);
    if (r.why === 'old' || r.why === 'wrong') return need('login', `기억해 둔 ${r.e ? `${r.e.name} ` : ''}로그인으로 ${host}에 들어가지지 않았어${say ? `("${say}")` : ''}. 비밀번호를 바꿨으면 새로 알려 줘. 계정이 잠기지 않게 한 번만 해 봤어.`, { ...more, old: true });
    if (r.why === 'pin') return need('login', `${host}에 로그인해야 해. 기억해 둔 로그인을 쓰게 PIN을 적어 줘. CE몽을 켜고 한 번만 물어볼게.`, { ...more, pin: true });
    const offer = logins.offer(r.origin); if (offer) return need('login', `${host}에 로그인해야 해. 기억해 둔 ${by(offer.name)} 들어갈까?`, { ...more, offer: { id: offer.id, name: offer.name } });
    return need('login', `${host}에 로그인해야 해. 아이디와 비밀번호를 한 번만 적어 주면 내가 들어갈게.${logins.canKeep() ? ' 원하면 잠가서 기억해 둘게.' : ''}`, more);
  }

  // ── 로그인 화면을 만났다 ──
  async function signIn(j, want, signal, { wait = true } = {}) {
    j.resumed = false; j.gave = null; const home = (p) => rules.sameHome(p.url, want);
    let r = await own(j, signal);
    if (r.ok && await arrive(j, want, signal)) return;
    if (r.ok) r = { why: 'often', origin: await place(j) }; // 들어갔는데 또 로그인하라고 한다
    if (!wait) throw oops(r.why === 'wrong' || r.why === 'old' ? `기억해 둔 로그인으로 ${rules.hostOf(j.page.url)}에 들어가지지 않아. 비밀번호를 새로 알려 줘야 해.` : `${rules.hostOf(j.page.url)}에 로그인이 필요해.`, { login: true });
    await ask(j, r);
    for (let t0 = Date.now(); !j.resumed;) {
      await sleep(j.gave ? 0 : 300, signal);
      const tab = tabOf(j); if (!tab?.alive()) throw oops('창이 닫혀서 로그인하지 못했어. 다시 시켜 줘.');
      if (j.gave) {
        const g = j.gave; const was = j.need; j.gave = null; j.need = null; t0 = Date.now(); let done;
        try { done = await given(j, g, signal); } catch (e) { g.done({ ok: false, error: signal.aborted ? '멈췄어.' : '들어가다가 막혔어. 다시 해 볼래?' }); throw e; }
        if (done.ok && await arrive(j, want, signal)) return;
        if (done.ok) done = { ask: { why: 'often', origin: await place(j) } }; // 들어갔는데 또 로그인하라고 한다
        if (done.ask) await ask(j, done.ask); else { j.need = was; state(); }
        if (done.say) g.done(done.say); // 다시 물을 준비가 된 뒤에 답한다. 답을 받자마자 다시 적어도 놓치지 않는다
        continue;
      }
      if (!tab.shown()) { if (!asking() && Date.now() - t0 > UNSEEN) throw oops('로그인이 필요한데 아직 답이 없었어. 준비되면 "이어서 해 줘"라고 말해 줘.'); continue; }
      if (Date.now() - t0 > WAIT) throw oops('오래 기다려서 여기서 멈출게. 로그인한 뒤에 다시 시켜 줘.');
      const p = await tab.read().catch(() => null);
      if (!p || (await gated(tab, p), locked(p)) || p.status >= 400 || !home(p)) { await sleep(400, signal); continue; }
      await tab.settle({ most: 4000, signal }); const last = await tab.read().catch(() => null); if (last && (await gated(tab, last), !locked(last)) && home(last)) break;
    }
    j.resumed = false; const inside = await arrive(j, want, signal); log('login', { do: 'hand', ok: inside }); if (inside && r.why === 'none' && r.origin) onHand(r.origin);
  }
  // 작은 창에서 받은 것으로 들어가 본다. 받아 준 뒤에만 기억한다. 틀린 비밀번호는 남기지 않는다
  async function given(j, g, signal) {
    const origin = await place(j); const no = (error, more) => ({ ok: false, say: { ok: false, error, ...more } });
    if (!origin || origin !== g.origin) return no('그사이 페이지가 바뀌었어. 이 창을 닫고 다시 해 줘.');
    let who = g;
    if (g.unlocked) { g.done({ ok: true }); const r = await own(j, signal); return r.ok ? { ok: true } : { ok: false, ask: r }; } // PIN을 풀었다. 기억해 둔 것으로 들어간다
    if (g.use) { const e = logins.join(g.use, origin); const v = e && logins.open(e.id, origin); if (!v) return no('기억해 둔 로그인을 찾지 못했어.'); who = v; } else if (!g.user) { who = { ...g, user: logins.open(g.id, origin)?.user || '' }; if (!who.user) return no('PIN을 아직 안 적어서 전에 적은 아이디를 꺼낼 수 없어. 아이디도 적어 줘.'); } // 비밀번호만 새로 적었다
    const r = await enter(j, { user: who.user, password: who.password, origin }, signal); log('login', { do: g.use ? 'use' : 'typed', ok: r.ok === true, code: r.why });
    const passed = r.ok || r.why === 'next' || r.why === 'code';
    if (!passed && g.use) logins.leave(g.use, origin); // 이 주소의 것이 아니었다. 다른 곳에서는 그대로 쓴다
    if (passed) { let note = ''; if (g.keep) { try { const e = logins.save({ id: g.id, kind: g.kind, user: who.user, password: g.password, origin }); logins.went(e.id, origin); } catch (e) { note = e.friendly ? e.message : '기억해 두지는 못했어.'; } } else logins.went(g.use || '', origin); g.done({ ok: true, note }); }
    if (r.ok) return { ok: true };
    if (r.why === 'next') { const more = await own(j, signal); return more.ok ? { ok: true } : { ok: false, ask: more }; }
    if (r.why === 'code') return { ok: false, ask: { ...r, origin } };
    if (r.why === 'wrong') return { ...no(`들어가지지 않았어${r.say ? `. 사이트가 한 말: "${String(r.say).slice(0, 100)}"` : ''}. 아이디와 비밀번호를 다시 봐 줘. 여러 번 틀리면 계정이 잠길 수 있어.`), ask: g.use ? { why: 'none', origin } : null };
    return { ...no('이 로그인은 창에서 직접 해야 해. 이 창은 닫고 대화창의 "보기"를 눌러 줘.', { hand: true }), ask: { ...r, origin } };
  }
  // 로그인 뒤: 창을 숨기고, 첫 화면으로 보내 버리는 곳이면 가려던 곳으로 다시 간다. 정말 들어가졌으면 참
  async function arrive(j, want, signal) {
    j.need = null; await hide(); await read(j);
    const at = (v) => { const u = rules.parse(v); return u ? u.host + u.pathname.replace(/\/$/, '') : ''; };
    if (at(j.page.url) !== at(want)) { await tabOf(j).go(want, signal); await read(j); }
    return !locked(j.page);
  }
  // 비밀번호 칸은 없지만 로그인 화면일 수 있는 곳을 가려낸다. 읽을 때마다 부른다
  async function gated(tab, p) { p.gate = maybe(p) ? (await tab.door().catch(() => null))?.stage || '' : ''; if (p.gate && !['user', 'code'].includes(p.gate)) p.gate = ''; return p; }

  return { signIn, gated };
}
module.exports = { createSignIn, locked, cover };
