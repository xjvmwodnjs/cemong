'use strict';
// 업무 시스템에 올리는 일을 앱의 부품(과제 장부, 팀 이슈, 먹인 자료, 말풍선)에 잇는다. main.js는 이 함수 하나만 부른다.
const { createHash } = require('node:crypto');
const { table: siteTable } = require('./table');
const { createCrm } = require('./service');
const { josa } = require('../josa');

const GATHER = 20000; // 이어서 적는 동안 묻지 않고 모은다
const QUIET = 30 * 60000; // 먼저 말을 거는 사이
const EVERY = 30 * 60000;
const SHORT = 30; // 말풍선에 그대로 보일 수 있는 길이. 이보다 길면 카드에서 보고 누른다
const short = (v, n = SHORT) => { const s = [...String(v).replace(/\s+/g, ' ')]; return s.length > n ? `${s.slice(0, n).join('')}…` : s.join(''); };
const stamp = (v) => createHash('sha256').update(JSON.stringify([v.rows.filter((r) => r.changed).map((r) => [r.key, r.value]), v.base, v.note])).digest('hex').slice(0, 10);

function createCrmApp({ store, getConfig, policy = () => ({}), integrations, ledger, teamService, bus, notify = () => {}, emit = () => {}, logWork = () => {}, table = siteTable, now = () => new Date(), gather = GATHER }) {
  const kv = store.kv;
  const changed = () => bus.emit('data', { kind: 'crm' });
  // 내가 올린 팀 이슈. 읽지 못하면 null
  async function issues() { const t = teamService.team(); if (!t) return null; try { const me = teamService.me(); return (await t.list({})).filter((x) => x.authorId === me); } catch { return null; } }
  const crm = createCrm({ table, work: integrations.work, kv, ledger: () => ledger.get(), issues, draft: teamService.draft, feedOf: (id) => store.feeds.get(id), getConfig, policy, onChange: changed, now,
    onDone: (r) => { logWork(`${table().name} ${r.op === 'create' ? '등록' : '고침'}: ${r.title}`, `crm:${r.id}`); emit('crm_saved', r); } });
  const team = () => getConfig().capabilities.team === true;
  let timer = null; let wait = null; let soon = null; let closed = false;
  let batch = new Set();

  const name = () => table().name;
  const call = (kind) => table().kinds[kind]?.label || '';
  // 먼저 말을 걸어도 되는 때인지
  const may = () => team() && crm.on() && !getConfig().pet.dnd && kv.get('crm.quiet', false) !== true && now() - Date.parse(kv.get('crm.saidAt', '') || 0) > QUIET;
  const said = () => kv.set('crm.saidAt', now().toISOString());
  const look = (key) => ({ id: `open_crm:${key}`, label: '볼래' });

  async function announce(list) {
    const fresh = list.filter((x) => x && !x.told);
    if (!fresh.length || !may()) return;
    if (fresh.length > 1) { said(); fresh.forEach((x) => crm.told(x.key)); notify({ event: 'news', text: `${name()}에 올릴 것이 ${fresh.length}건 생겼어. 같이 볼까?`, ttlMs: 30000, actions: [look('')] }); return; }
    const [x] = fresh;
    if (x.op === 'create') {
      said(); crm.told(x.key);
      notify({ event: 'news', text: x.raw ? `"${short(x.title)}", ${call(x.kind)}${josa(call(x.kind), '으로', '로')} ${name()}에 등록할까?` : `${call(x.kind)} "${short(x.title)}", ${name()}에도 등록할까?`, ttlMs: 30000, actions: [look(x.key), { id: `crm_later:${x.key}`, label: '나중에' }] });
      return;
    }
    const v = await crm.view(x.key);
    if (!v.ok) return;
    if (v.same) { crm.skip(x.key); return; } // 다른 사람이 이미 올렸다
    const diff = v.rows.filter((r) => r.changed);
    const all = diff.length && diff.length <= 2 && !v.note.length && !v.missing.length && v.ready && !v.trouble && diff.every((r) => [...r.text].length <= SHORT && !r.text.includes('\n')); // 바뀌는 것이 말풍선에 다 보일 때만 바로 누를 수 있다
    said(); crm.told(x.key);
    notify({ event: 'news', ttlMs: 30000, text: all ? `"${short(v.item.title, 20)}"의 ${diff.map((r) => `${r.label}${josa(r.label, '을', '를')} ${r.before ? `${short(r.before, 20)}에서 ` : ''}${r.text || '빈칸'}${josa(r.text || '빈칸', '으로', '로')}`).join(', ')} 바꿨어. ${name()}에서도 고칠까?` : `"${short(v.item.title)}"에 바뀐 것이 ${diff.length + v.note.length}가지 있어. ${name()}에도 고칠까?`,
      actions: [...(all ? [{ id: `crm_ok:${stamp(v)}:${x.key}`, label: '응, 고쳐 줘' }] : []), look(x.key)] });
  }
  // 말풍선에서 바로 누른 확인. 말풍선에 보인 것과 지금 올릴 것이 같을 때만 올린다
  async function press(value) {
    const [seen, ...rest] = String(value).split(':');
    const key = rest.join(':');
    const v = await crm.view(key);
    if (!v.ok || v.missing.length || stamp(v) !== seen) return { ok: false, show: key };
    const r = await crm.send(key, { values: Object.fromEntries(v.rows.map((x) => [x.key, x.value])), base: v.base });
    if (!r.ok || r.copy) return { ok: false, show: key };
    notify(r.verified ? { event: 'action_completed_verified', text: `${name()}에서도 고쳤어!`, ttlMs: 7000 } : { event: 'news', text: r.warn || '올렸는데 다시 확인하지 못했어.', ttlMs: 15000, actions: [look('')] });
    return r;
  }

  async function look2() {
    if (closed || !team() || !crm.on()) return;
    await announce(await crm.scan());
    const d = now(); const today = d.toLocaleDateString('sv-SE');
    const old = crm.waiting().filter((x) => Date.parse(x.at) < d - 20 * 3600000);
    if (old.length && d.getHours() >= 9 && kv.get('crm.remind', '') !== today && may()) { // 하루에 한 번만 다시 묻는다
      kv.set('crm.remind', today); said();
      notify({ event: 'news', text: `아직 ${name()}에 안 올린 것이 ${old.length}건 있어. 지금 훑어볼까?`, ttlMs: 30000, actions: [look('')] });
    }
  }
  const safe = (job) => job.catch((error) => console.error('[crm]', error.message));
  const tick = () => { clearTimeout(timer); void safe(look2()).then(() => { if (!closed) timer = setTimeout(tick, EVERY); }); };
  bus.on?.('data', (p) => { if (p?.kind !== 'team' || !crm.on()) return; clearTimeout(soon); soon = setTimeout(() => void safe(look2()), 1500); });

  return Object.assign(crm, {
    start(delay = 25000) { if (crm.on()) timer = setTimeout(tick, delay); },
    close() { closed = true; for (const t of [timer, wait, soon]) clearTimeout(t); },
    // 과제 장부에 내가 적은 것
    wrote(ids) { if (!team() || !crm.on()) return; for (const id of ids) batch.add(id); clearTimeout(wait); wait = setTimeout(() => { const all = [...batch]; batch = new Set(); void safe(crm.made(all).then(announce)); }, gather); },
    fed(f) { if (!team() || !crm.on()) return; void safe(Promise.resolve(crm.feed(f)).then((x) => (x ? announce([x]) : null))); },
    press, quiet: (v) => { if (typeof v === 'boolean') kv.set('crm.quiet', v); return kv.get('crm.quiet', false) === true; }, say: announce
  });
}
module.exports = { createCrmApp };
