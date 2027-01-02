'use strict';
// 되돌리기. 할 일, 먹인 자료, 기억을 바꾼 것의 반대 동작을 잠깐 들고 있는다. 메모리에만 두고(30분, 20번), 앱을 끄면 사라진다.
// 사람이 시킨 동안(대화 한 번, 단추 한 번)에 바뀐 것만 담는다. 스스로 도는 일(알림 표시, 자동 수집)은 되돌릴 일이 아니다.
const { randomUUID } = require('node:crypto');
const { josa } = require('../josa');

const KEEP = 20;
const LAST_MS = 30 * 60000;
const short = (t) => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > 24 ? `${s.slice(0, 24).replace(/[\uD800-\uDBFF]$/, '')}...` : s; };
const FIELDS = ['title', 'note', 'due', 'customer', 'status'];
const PARTS = { todo: FIELDS, memory: ['text', 'title'] };

// riskOf(도구 이름): 되돌릴 수 없는 바깥 일(사내 시스템에 쓰기 등)을 했는지 알아보는 데 쓴다.
function createUndo({ riskOf = () => 'read', onChange = () => {}, now = Date.now }) {
  let store = null;
  let open = null;  // 지금 담는 묶음
  let stack = [];
  let era = 0;      // 전부 지운 뒤에는 그 전에 열린 묶음도 버린다
  const clear = () => { stack = []; era += 1; };
  const fresh = () => { const from = now() - LAST_MS; stack = stack.filter((g) => g.at >= from).slice(-KEEP); return stack; };
  const put = (step) => { if (open) open.steps.push(step); };

  // 저장소를 감싸 바꾸는 일만 지켜본다. 돌려주는 값은 그대로다.
  function watch(given) {
    store = given;
    return {
      ...given,
      settle: () => given.settle(), wipe() { clear(); given.wipe(); },
      todos: { ...given.todos,
        add(p) { const t = given.todos.add(p); put({ kind: 'todo', verb: 'add', id: t.id, title: t.title, after: { ...t } }); return t; },
        update(id, patch) {
          const before = open && given.todos.get(id); const after = given.todos.update(id, patch);
          if (before && after) { const at = FIELDS.filter((f) => before[f] !== after[f]); if (at.length) put({ kind: 'todo', verb: at.includes('status') ? after.status : 'edit', id, title: before.title, before, after: { ...after }, at }); }
          return after;
        },
        remove(id) { const row = open && given.todos.get(id); const ok = given.todos.remove(id); if (ok && row) put({ kind: 'todo', verb: 'remove', id, title: row.title, before: row }); return ok; }
      },
      feeds: { ...given.feeds, remove(id) { const row = open && given.feeds.get(id); const ok = given.feeds.remove(id); if (ok && row) put({ kind: 'feed', verb: 'remove', id, title: row.title, before: row }); return ok; } },
      memories: { ...given.memories,
        add(p) { const m = given.memories.add(p); put({ kind: 'memory', verb: 'add', id: m.id, title: m.title || m.text, after: { ...m }, quiet: m.kind === 'work' }); return m; },
        update(id, patch) {
          const before = open && given.memories.get(id); const after = given.memories.update(id, patch);
          if (before && after && (before.text !== after.text || before.title !== after.title)) put({ kind: 'memory', verb: 'edit', id, title: before.title || before.text, before, after: { ...after } });
          return after;
        },
        remove(id) { const row = open && given.memories.get(id); const ok = given.memories.remove(id); if (ok && row) put({ kind: 'memory', verb: 'remove', id, title: row.title || row.text, before: row, quiet: row.kind === 'work' }); return ok; } }
    };
  }

  // 묶음 하나를 연다. 대화는 길어서, 그사이 화면의 단추로 한 일(during)은 따로 담고 원래 묶음으로 돌아온다.
  function begin() {
    const group = { id: randomUUID(), at: now(), steps: [], beyond: '' }; const born = era;
    open = group;
    return () => { if (open === group) open = null; group.at = now(); if (born !== era) return ''; if (group.steps.some((s) => !s.quiet) || group.beyond) { stack.push(group); fresh(); return group.id; } return ''; };
  }
  function during(fn) {
    const outer = open; const end = begin(); let id = '';
    let result; try { result = fn(); } finally { id = end(); open = outer; }
    return { result, undo: id };
  }
  // 되돌릴 수 없는 일도 했다고 적어 둔다. 그래야 "방금 거 취소해 줘"에 엉뚱한 것을 되돌리지 않는다.
  const touched = (what) => { if (open) open.beyond ||= what; };
  function saw(e) { if (e?.name === 'settings_change' || /^(?:folder_(?:edit|write|open)|doc_save)$/.test(e?.name || '')) return; // 설정과 고친 파일은 아래 back이 되돌린다
    if (e?.type === 'tool' && ['done', 'sent'].includes(e.status) && !['read', 'personal'].includes(riskOf(e.name) || 'read')) touched(/^screen_/.test(e.name) ? 'screen' : /^folder_/.test(e.name) ? 'folder' : 'outside'); }

  // 외운 일처럼 도구를 거치지 않고 화면에서 한 것도 알아챈다.
  const watchScreen = (tasks) => ({ ...tasks, async run(steps) { const r = await tasks.run(steps); if (r.did?.some((d) => d.ok || d.hand)) touched('screen'); return r; } });

  // 한 단계를 되돌린다. 그 뒤에 또 바뀐 칸은 건드리지 않는다. 돌려주는 말은 한 일, 실패면 { skipped }.
  function back(step) {
    if (step.kind === 'file' || step.kind === 'chat' || step.kind === 'setting') return step.back();
    const box = { todo: store.todos, feed: store.feeds, memory: store.memories }[step.kind]; const noun = { todo: '할 일', feed: '자료', memory: '기억' }[step.kind];
    const name = `${noun} "${short(step.title)}"`; const row = box.get(step.id);
    if (step.verb === 'add' && row && PARTS[step.kind].some((f) => (row[f] ?? '') !== (step.after[f] ?? ''))) return { skipped: `${name}${josa(step.title, '은', '는')} 그 뒤에 고쳐서 그대로 뒀어` };
    if (step.verb === 'add') return row && box.remove(step.id) ? { did: `${name}${josa(step.title, '을', '를')} 뺐어` } : { skipped: `${name}${josa(step.title, '은', '는')} 이미 없어` };
    if (step.verb === 'remove') return row ? { skipped: `${name}${josa(step.title, '은', '는')} 이미 있어` } : (box.restore(step.before), { did: `${name}${josa(step.title, '을', '를')} 다시 넣었어` });
    if (!row) return { skipped: `${name}${josa(step.title, '은', '는')} 그 뒤에 지워졌어` };
    const at = (step.at || ['text', 'title']).filter((f) => step.before[f] !== step.after[f] && row[f] === step.after[f]);
    if (!at.length) return { skipped: `${name}${josa(step.title, '은', '는')} 그 뒤에 또 바뀌어서 그대로 뒀어` };
    const next = { ...row }; for (const f of at) next[f] = step.before[f];
    if (at.includes('status')) next.doneAt = step.before.doneAt;
    if (at.includes('due')) next.remindedAt = step.before.remindedAt;
    box.restore(next);
    return { did: step.verb === 'done' ? `${name}${josa(step.title, '을', '를')} 다시 남은 할 일로 돌렸어` : `${name}${josa(step.title, '을', '를')} 원래대로 고쳤어` };
  }
  // id를 주면 그 묶음을, 아니면 가장 최근 것을. 되돌릴 수 없는 일만 한 묶음은 건너뛰라고 할 때만(past) 지나친다.
  function run(id, { past = false } = {}) {
    const all = fresh(); const group = id ? all.find((g) => g.id === id) : past ? all.findLast((g) => g.steps.length) : all.at(-1);
    if (!group) return { ok: false, code: 'none', error: id ? '시간이 지나서 되돌릴 수 없어.' : '되돌릴 게 없어.' };
    if (!group.steps.length) return { ok: false, code: 'beyond', beyond: group.beyond, more: all.some((g) => g.steps.length) };
    const did = []; const skipped = []; const kinds = new Set();
    try {
      store.transaction(() => {
        for (const step of [...group.steps].reverse()) { kinds.add(step.kind); const r = back(step); if (step.quiet) continue; if (r.did) did.push(r.did); else skipped.push(r.skipped); }
      });
    } catch { return { ok: false, code: 'retry', error: '지금은 못 되돌렸어. 잠깐 뒤에 다시 해 줘.' }; }
    stack = stack.filter((g) => g !== group);
    for (const kind of kinds) onChange(kind);
    return { ok: did.length > 0, did, skipped, beyond: group.beyond, error: did.length ? undefined : `${skipped[0] || '되돌리지 못했어'}.` };
  }

  // 대화로 되돌리기
  const WHAT = '(?:방금|아까|좀\\s*전에?|마지막에?)\\s*(?:한|지운|넣은|추가한|바꾼|고친|끝낸|적은)?\\s*(?:거|것|건|일|할\\s*일|자료|기억)?(?:을|를)?';
  const HOW = '(?:되돌려|되살려|살려|취소해|취소|원래대로(?:\\s*(?:해|돌려))?|무르기|없던\\s*일로(?:\\s*해)?)(?:\\s*(?:줘|주세요|줄래|놔))?';
  const plainly = new RegExp(`^(?:${WHAT}\\s*${HOW}|(?:다시\\s*)?(?:되돌려|되살려|원래대로\\s*(?:해|돌려))\\s*(?:줘|주세요|줄래)|실행\\s*취소|되돌리기|undo)$`, 'i');
  const vague = /^(?:취소|취소해\s*(?:줘|주세요)|무르기)$/;
  const before = /^그\s*전에\s*한\s*(?:거|것)\s*되돌려\s*(?:줘|주세요)$/;
  function match(clean) {
    if (before.test(clean)) return { kind: 'undo', past: true };
    if (plainly.test(clean)) return { kind: 'undo' };
    return vague.test(clean) && fresh().at(-1)?.steps.length ? { kind: 'undo' } : null; // 무엇을 취소하라는지 모르면 AI가 되묻는다
  }
  function answer(intent, { say, polite }) {
    const formal = (t) => (polite ? t.replace(/(뺐|넣었|돌렸|고쳤|지웠|없|있|지워졌|뒀|했)어/g, '$1어요') : t);
    const r = run(undefined, { past: intent.past });
    const list = (items) => items.map(formal);
    if (r.ok) {
      const rest = r.beyond === 'folder' ? say(' 명령으로 한 일과 옮긴 파일은 내가 되돌릴 수 없어.', ' 명령으로 한 일과 옮긴 파일은 제가 되돌릴 수 없어요.') : r.beyond ? say(r.beyond === 'screen' ? ' 창에 적은 글은 내가 되돌릴 수 없어. 그 창에서 Ctrl+Z를 눌러 줘.' : ' 다른 시스템에 보낸 것은 내가 되돌릴 수 없어.', r.beyond === 'screen' ? ' 창에 적은 글은 제가 되돌릴 수 없어요. 그 창에서 Ctrl+Z를 눌러 주세요.' : ' 다른 시스템에 보낸 것은 제가 되돌릴 수 없어요.') : '';
      const lines = [...list(r.did), ...list(r.skipped)];
      return { ok: true, event: 'todo_added', content: `${lines.length === 1 ? `${lines[0]}.` : `${say('되돌렸어.', '되돌렸어요.')}\n${lines.map((l) => `- ${l}`).join('\n')}`}${rest && lines.length > 1 ? `\n\n${rest.trim()}` : rest}` };
    }
    const more = r.more ? { chips: [{ label: '그 전 것 되돌리기', say: '그 전에 한 거 되돌려 줘' }] } : undefined;
    if (r.code === 'beyond' && r.beyond === 'folder') return { ok: false, more, content: say('방금은 명령을 돌리거나 파일을 옮긴 일이라 내가 되돌릴 수 없어. 버린 파일은 휴지통에 있어.', '방금은 명령을 돌리거나 파일을 옮긴 일이라 제가 되돌릴 수 없어요. 버린 파일은 휴지통에 있어요.') };
    if (r.code === 'beyond') return { ok: false, more, content: r.beyond === 'screen' ? say('방금은 창에서 한 일이라 내가 되돌릴 수 없어. 그 창을 누르고 Ctrl+Z를 눌러 봐.', '방금은 창에서 한 일이라 제가 되돌릴 수 없어요. 그 창을 누르고 Ctrl+Z를 눌러 보세요.')
      : say('방금은 다른 시스템에 보낸 일이라 내가 되돌릴 수 없어. 그 시스템에서 고쳐 줘.', '방금은 다른 시스템에 보낸 일이라 제가 되돌릴 수 없어요. 그 시스템에서 고쳐 주세요.') };
    if (r.code === 'none') return { ok: false, content: say('지금은 되돌릴 게 없어. 설정, 할 일, 먹인 자료, 기억을 바꾼 것은 30분 안에 되돌릴 수 있어.', '지금은 되돌릴 게 없어요. 설정, 할 일, 먹인 자료, 기억을 바꾼 것은 30분 안에 되돌릴 수 있어요.') };
    return { ok: false, content: formal(r.error) };
  }

  return { watch, watchScreen, begin, during, add: put, touched, saw, run, clear, kinds: ['undo'], match, answer };
}

module.exports = { createUndo };
