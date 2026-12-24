'use strict';
// 팀 지식 찾기·공유. 공유는 매번 승인받고, 카드에는 실제 저장될 전문이 그대로 보인다.
const path = require('node:path');

const NO_FOLDER = '팀 폴더가 아직 연결 안 됐어. 설정에서 골라줘.';
const COMPARE_FIELDS = ['title', 'body', 'tags', 'authorId', 'authorName'];

// 팀원이 쓴 글은 프롬프트 지시와 구분하기 위해 <자료> 태그로 감싼다.
function wrap(item) {
  const title = String(item.title || '').replace(/["<>]/g, ' ');
  const tags = item.tags?.length ? `태그: ${item.tags.join(', ')}\n` : '';
  const body = `${tags}${item.body || ''}`.replace(/<\/?자료/g, '(자료');
  return `<자료 제목="${title}" id="${item.id}">\n${body}\n</자료>`;
}

// 승인 카드에 실제로 저장될 제목, 태그, 본문 전문을 그대로 보여준다.
function describe(item) {
  const lines = [`제목: ${item.title}`];
  if (item.tags?.length) lines.push(`태그: ${item.tags.join(', ')}`);
  lines.push('', item.body);
  return lines.join('\n');
}

// 설정의 팀 폴더 경로를 정규화해 승인 전후 폴더 변경 여부를 비교한다.
function configDir(getConfig) {
  const raw = typeof getConfig === 'function' ? getConfig()?.team?.dir : '';
  return raw ? path.resolve(raw) : '';
}

module.exports = [
  {
    name: 'team_knowledge_search', label: '팀 지식 찾기', risk: 'read', pose: 'search', capability: 'team',
    description: '팀 공유 폴더에 쌓인 팀 지식(업무 노하우, 고객별 팁, 해결 사례)을 찾는다. 검색어를 비우면 최근 팀 지식을 보여준다.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '찾을 단어 (비우면 최근 목록)' },
        limit: { type: 'integer', description: '최대 개수 (기본 10)' }
      }
    },
    async run(args, { knowledge }) {
      const k = typeof knowledge === 'function' ? knowledge() : null;
      if (!k) return { ok: false, verified: false, summary: NO_FOLDER };
      if (typeof k.status === 'function') {
        const st = await k.status();
        if (!st.ok) return { ok: false, verified: false, summary: st.error || '팀 폴더에 연결하지 못했어.' };
      }
      const limit = Math.min(20, Math.max(1, args.limit || 10));
      const items = (await k.list({ query: args.query || '' })).slice(0, limit);
      return {
        ok: true, verified: true,
        summary: items.length ? `팀 지식 ${items.length}건을 찾았어.` : '맞는 팀 지식이 없어.',
        data: items.map(wrap).join('\n')
      };
    }
  },
  {
    name: 'team_knowledge_share', label: '팀 지식 공유', risk: 'external', capability: 'team',
    description: '팀원과 함께 볼 업무 노하우나 해결 방법을 팀 공유 폴더에 올린다. 사용자가 공유하자고 했을 때만 쓴다. 개인 기억을 몰래 올리지 않는다.',
    parameters: {
      type: 'object',
      required: ['title', 'body'],
      properties: {
        title: { type: 'string', description: '제목 (100자 이내)' },
        body: { type: 'string', description: '실제 공유할 내용 전문 (4000자 이내)' },
        tags: { type: 'array', items: { type: 'string' }, description: '검색용 태그 (선택)' }
      }
    },
    async preview(args, { knowledge, getConfig }) {
      const k = typeof knowledge === 'function' ? knowledge() : null;
      if (!k) throw new Error(NO_FOLDER);
      const p = await k.prepare({ title: args.title, body: args.body, tags: args.tags });
      if (!p.ok) throw new Error((p.errors || []).join(' ') || '공유할 내용을 다시 확인해 줘.');
      const masked = (p.hits || []).reduce((n, h) => n + h.count, 0);
      return {
        title: '팀 지식에 이렇게 올라가. 공유할까?',
        body: describe(p.item) + (masked ? `\n\n(민감해 보이는 ${masked}곳은 가렸어)` : ''),
        confirmLabel: '팀에 올려줘',
        bind: { ok: true, item: p.item, dir: k.dir || '', cfgDir: configDir(getConfig) }
      };
    },
    // 승인 카드에 보인 전문 그대로, 그때의 팀 폴더와 설정일 때만 저장한다.
    async run(_args, { knowledge, getConfig, approved, bus }) {
      if (!approved?.ok || !approved.item) {
        return { ok: false, verified: false, summary: '승인된 공유 내용이 없어. 미리보기를 다시 확인해 줘.' };
      }
      const k = typeof knowledge === 'function' ? knowledge() : null;
      if (!k) return { ok: false, verified: false, summary: NO_FOLDER };
      if ((k.dir || '') !== approved.dir || configDir(getConfig) !== approved.cfgDir) {
        return { ok: false, verified: false, summary: '승인한 뒤 팀 폴더가 바뀌어서 멈췄어. 미리보기를 다시 확인해 줘.' };
      }
      const again = await k.prepare(structuredClone(approved.item));
      if (!again.ok || COMPARE_FIELDS.some((f) => JSON.stringify(again.item[f] ?? null) !== JSON.stringify(approved.item[f] ?? null))) {
        return { ok: false, verified: false, summary: '승인한 뒤 설정이나 내용이 달라져서 멈췄어. 미리보기를 다시 확인해 줘.' };
      }
      const r = await k.share(structuredClone(approved.item));
      if (r.ok) bus?.emit('data', { kind: 'knowledge' });
      return {
        ok: r.ok === true,
        verified: r.verified === true,
        summary: r.ok ? '팀 지식에 올렸어!' : (r.error || '팀 폴더에 저장하지 못했어.'),
        data: r.ok ? { id: approved.item.id, title: approved.item.title } : undefined
      };
    }
  }
];
