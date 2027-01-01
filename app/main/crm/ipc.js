'use strict';
// 업무 시스템 탭 ↔ 메인. 올리는 것은 crm:send 하나뿐이고, 사람이 카드에서 누를 때만 온다
const s = (v, n = 200) => String(v ?? '').slice(0, n);
const values = (v) => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).slice(0, 60).filter(([, x]) => typeof x === 'string').map(([k, x]) => [s(k, 40), s(x, 8000)]));

function registerCrmIpc(on, { crm, ask, openUrl }) {
  on('crm:status', () => ({ ok: true, ...crm.status(), quiet: crm.quiet() }));
  on('crm:list', () => crm.list());
  on('crm:view', (p) => crm.view(s(p.key)));
  on('crm:edit', (p) => crm.edit(s(p.key), values(p.values), { seen: true }));
  on('crm:send', (p) => crm.send(s(p.key), { values: values(p.values), base: s(p.base, 40), as: s(p.as), fresh: p.fresh === true, hand: p.hand === true }));
  on('crm:byHand', (p) => crm.byHand(s(p.key), { values: values(p.values), id: s(p.id) }));
  on('crm:add', (p) => crm.add({ kind: p.kind === 'voc' ? 'voc' : 'project', id: s(p.id), feedId: p.feedId ? s(p.feedId) : '', blank: p.blank === true }));
  on('crm:link', (p) => ({ ok: true, link: crm.linkOf(p.kind === 'voc' ? 'voc' : 'project', s(p.id)) }));
  for (const name of ['later', 'skip', 'back']) on(`crm:${name}`, (p) => crm[name](s(p.key)));
  on('crm:quiet', (p) => ({ ok: true, quiet: crm.quiet(p.on === true) }));
  // 주소는 화면이 주는 것을 믿지 않고 맞춤표로 다시 만든 것만 연다
  on('crm:open', async (p) => { const v = p.key ? crm.linkOf(s(p.key).split(':')[0], s(p.key).split(':').slice(1).join(':'))?.open : ''; const url = v || crm.status().site; if (!url) return { ok: false, error: '열 주소가 없어. site/crm.json에 site를 적어 줘.' }; await openUrl(url); return { ok: true }; });
  // 그쪽 화면에 대신 적어 달라고 대화로 넘긴다. 저장은 사람이 누른다
  on('crm:type', (p) => { ask(`지금 열려 있는 ${crm.status().name} 등록 화면의 칸에 아래 값을 맞게 적어 줘. 저장이나 등록 단추는 누르지 말고 나에게 알려 줘.\n\n${s(p.text, 6000)}`); return { ok: true }; });
}
module.exports = { registerCrmIpc };
