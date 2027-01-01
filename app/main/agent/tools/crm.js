'use strict';
// 업무 시스템(과제관리, VOC)에서 찾고, 새로 등록하거나 고치는 도구. site/crm.json이 있을 때만 AI에게 보인다(docs/CRM.md).
// 올리는 일은 바뀌는 칸을 카드로 모두 보여 주고 매번 승인받는다. 카드에서 본 값만 올라간다.
const { table } = require('../../crm/table');
const ready = () => table().on;
const wrap = (title, body) => `<자료 제목="${String(title).replace(/["<>]/g, ' ')}">\n${String(body).replace(/<(\/?)자료/g, '($1자료')}\n</자료>`;
const oops = (message) => Object.assign(new Error(message), { friendly: true });
const KIND = { type: 'string', enum: ['project', 'voc'], description: 'project는 과제관리, voc는 고객 요청이나 불만(VOC)' };
const flat = (v) => String(v).toLowerCase().replace(/\s+/g, '');

// 말한 이름으로 올릴 거리 카드를 찾거나 만든다
async function cardFor(ctx, { kind, target, feedId }) {
  const crm = ctx.crm;
  if (feedId) { const r = await crm.add({ kind, feedId }); if (!r.ok) throw oops(r.error); return r.key; }
  if (!target) { const r = await crm.add({ kind, blank: true }); if (!r.ok) throw oops(r.error); return r.key; }
  const rows = kind === 'project' ? (ctx.ledger?.get()?.projects({ query: target, all: true }) || []).map((p) => ({ id: p.id, name: p.name })) : ((await ctx.team?.()?.list({ query: target }).catch(() => [])) || []).map((x) => ({ id: x.id, name: x.title }));
  const hit = rows.filter((x) => flat(x.name) === flat(target));
  const found = hit.length ? hit : rows;
  if (found.length !== 1) throw oops(found.length ? `'${target}'에 맞는 것이 여럿이다: ${found.slice(0, 8).map((x) => x.name).join(', ')}. 어느 것인지 사용자에게 물어볼 것.` : `CE몽의 ${kind === 'project' ? '과제' : '이슈'}에서 '${target}'을(를) 찾지 못했다. 이름을 사용자에게 확인하거나, 새로 등록할 것이면 target을 비우고 fields에 적을 것.`);
  const r = await crm.add({ kind, id: found[0].id });
  if (!r.ok) throw oops(r.error);
  return r.key;
}

module.exports = [
  {
    name: 'crm_find', label: '업무 시스템에서 찾기', risk: 'read', pose: 'search', capability: 'team', ready,
    description: '회사의 업무 시스템(CRM)에 등록된 과제나 VOC를 이름으로 찾아 지금 적혀 있는 값을 본다. 사용자가 그 시스템의 내용을 물을 때 쓴다.',
    parameters: { type: 'object', required: ['kind', 'name'], properties: { kind: KIND, name: { type: 'string', description: '과제 이름이나 VOC 제목. 일부만 적어도 된다' } } },
    async run({ kind, name }, ctx) {
      const r = await ctx.crm.find(kind, name);
      if (!r.ok) return { ok: false, verified: false, summary: r.error };
      if (!r.items.length) return { ok: true, verified: true, summary: `'${name}'은(는) 아직 등록되어 있지 않아.` };
      const one = r.items.find((x) => x.exact) || (r.items.length === 1 ? r.items[0] : null);
      const t = table().kinds[kind];
      const got = one ? await ctx.crm.get(kind, one.id) : null;
      const lines = got?.ok ? t.fields.filter((f) => f.key !== 'key' && got.fields[f.key]).map((f) => `${f.label}: ${f.options?.[got.fields[f.key]] || got.fields[f.key]}`) : r.items.map((x) => x.name);
      return { ok: true, verified: true, outside: true, summary: one ? `${table().name}에서 "${one.name}"을(를) 찾았어.` : `비슷한 것이 ${r.items.length}개 있어.`, data: wrap(one?.name || '찾은 것', lines.join('\n')) };
    }
  },
  {
    name: 'crm_save', label: '업무 시스템에 올리기', risk: 'external', pose: 'write', capability: 'team', ready,
    description: '회사의 업무 시스템(CRM)에 과제나 VOC를 등록하거나 고친다. 사용자가 올려 달라, 등록해 달라, 수정해 달라고 할 때 쓴다. 바뀌는 칸을 카드로 보여 주고 사용자가 확인해야 올라간다. CE몽에 있는 과제와 이슈는 칸이 저절로 채워지므로 바꿀 것만 fields에 적는다.',
    parameters: { type: 'object', required: ['kind'], properties: {
      kind: KIND, target: { type: 'string', description: 'CE몽에 있는 과제 이름이나 이슈 제목. 없는 것을 새로 등록할 때는 비운다' },
      feedId: { type: 'string', description: '먹인 자료(메일 등)로 VOC를 만들 때 그 자료의 id' },
      fields: { type: 'object', description: '사용자가 말한 값만 적는다. 과제: name customer stage(ready|doing|hold|done) due(YYYY-MM-DD) goal. VOC: title customer project category severity(high|mid|low) status(open|waiting|closed) due next text. 모르는 것은 지어내지 말고 비운다' }
    } },
    async preview(args, ctx) {
      const key = await cardFor(ctx, args);
      const said = Object.fromEntries(Object.entries(args.fields || {}).filter(([, v]) => ['string', 'number'].includes(typeof v)).map(([k, v]) => [k, String(v)]));
      if (Object.keys(said).length) ctx.crm.edit(key, said);
      const v = await ctx.crm.view(key);
      if (!v.ok) throw oops(v.error);
      if (v.same) { ctx.crm.skip(key); throw oops(`${v.name}에 이미 같은 내용으로 있다. 올릴 것이 없다고 말할 것.`); }
      if (v.missing.length) throw oops(`꼭 필요한 값이 비어 있다: ${v.rows.filter((r) => v.missing.includes(r.key)).map((r) => (r.options ? `${r.label}(${r.options.slice(0, 12).map((o) => o.label).join('|')})` : r.label)).join(', ')}. 지어내지 말고 사용자에게 물어본 뒤 fields에 넣어 다시 부를 것.`);
      const twin = v.found.find((x) => x.exact);
      if (twin) throw oops(`${v.name}에 "${twin.name}"이(가) 이미 있다. 이어서 고칠지 새로 만들지는 팀 보관함의 "${v.name}" 탭에서 사용자가 고르게 안내할 것.`);
      const rows = v.rows.filter((r) => r.changed);
      const body = [...rows.map((r) => (v.item.op === 'update' ? `${r.label}: ${r.before || '(빈칸)'} → ${r.text || '(빈칸)'}` : `${r.label}: ${r.text}`)), ...v.note.map((n) => `+ ${n}`)].join('\n');
      return { title: v.item.op === 'update' ? `${v.name}에서 "${v.item.title}"을(를) 이렇게 고칠까?` : `${v.name}에 이 ${v.item.label}을(를) 등록할까?`, body, confirmLabel: v.direct ? (v.item.op === 'update' ? '고쳐 줘' : '등록해 줘') : '옮길 글 만들어 줘',
        bind: { key, base: v.base, values: Object.fromEntries(v.rows.map((r) => [r.key, r.value])) } };
    },
    async run(_args, ctx) {
      const { key, base, values } = ctx.approved;
      const r = await ctx.crm.send(key, { base, values: { ...values } });
      if (!r.ok) return { ok: false, verified: false, summary: `${r.error} 팀 보관함의 "${table().name}" 탭에 남겨 뒀어.` };
      if (r.copy) return { ok: true, verified: false, summary: `${table().name}에 직접 올리는 길은 아직 이어지지 않았어. 아래 글을 사용자에게 그대로 보여 주고, 팀 보관함의 "${table().name}" 탭에서 복사해 옮길 수 있다고 말할 것.`, data: r.copy };
      return { ok: true, verified: r.verified, summary: r.warn || (r.op === 'create' ? `${table().name}에 등록했고 다시 읽어 확인했어.` : `${table().name}에서 고쳤고 다시 읽어 확인했어.`) };
    }
  }
];
