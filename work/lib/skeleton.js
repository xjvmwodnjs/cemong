'use strict';
// 카드의 make(이름, 권한, 때, 버튼)로 feature.js 뼈대를 만들고, 다 만든 뒤에도 그 약속이 그대로인지 확인한다.
const q = (v) => `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
const code = (v) => JSON.stringify(v).replace(/"([A-Za-z_]\w*)":/g, ' $1: ').replace(/"((?:[^"\\]|\\.)*)"/g, (_, s) => q(JSON.parse(`"${s}"`))).replace(/,(?=\S)/g, ',').replace(/\}/g, ' }').replace(/\{ {2}/g, '{ ').replace(/\{ \}/g, '{}');
const wrap = (text, pad) => String(text).split('\n').map((l) => `${pad}// ${l}`).join('\n');

function buildSkeleton(card) {
  const m = card.make;
  const parts = [`  id: ${q(card.feature)}, label: ${q(m.label || card.title)}, on: ${m.on !== false}, needs: ${code(m.needs || [])},`, `  about: ${q(m.about)}`];
  if (m.asks !== undefined) parts.push(`  asks: ${code(m.asks)}`);
  if (m.menu !== undefined) parts.push(`  menu: ${code(m.menu)}`);
  if (m.tools?.length) parts.push(`  tools: [\n${m.tools.map((t) => `    {\n      name: ${q(t.name)}, label: ${q(t.label)}, risk: ${q(t.risk)},${t.confirmAfterReading ? ' confirmAfterReading: true,' : ''}${t.view === undefined ? '' : ` view: ${t.view},`}\n      description: ${q(t.description)},\n      parameters: ${code(t.parameters || { type: 'object', properties: {} })},\n${['read', 'personal'].includes(t.risk) ? '' : `      async preview(args, ctx) {\n        // 승인 카드에 보여줄 내용. bind에 묶은 것만 run에서 쓴다(ctx.approved).\n        return { title: ${q(t.label)}, body: '', bind: {} };\n      },\n`}      async run(args, ctx) {\n${wrap(t.does, '        ')}\n        return { ok: false, verified: false, summary: '아직 만드는 중이야.' };\n      }\n    }`).join(',\n')}\n  ]`);
  if (m.rules?.length) parts.push(`  rules: [\n${m.rules.map((r) => `    {\n      id: ${q(r.id)}, when: ${code(r.when)},${r.ai ? ' ai: true,' : ''}\n      async run(ctx, payload) {\n${wrap(r.does, '        ')}\n        return null;\n      }\n    }`).join(',\n')}\n  ]`);
  if (m.cards?.length) parts.push(`  cards: [\n${m.cards.map((c) => `    {\n      id: ${q(c.id)}, order: ${c.order},\n      build(ctx) {\n${wrap(c.does, '        ')}\n        return null;\n      }\n    }`).join(',\n')}\n  ]`);
  if (m.actions) parts.push(`  actions: {\n${Object.entries(m.actions).map(([k, does]) => `    async ${k}(ctx, value) {\n${wrap(does, '      ')}\n      return { text: '' };\n    }`).join(',\n')}\n  }`);
  const boxes = Object.entries(m.box || {}).map(([k, v]) => `// 상자 ctx.box(${q(k)}): ${v}`);
  const [first, second, ...rest] = parts;
  return `'use strict';\n// ${card.why}\n${boxes.length ? `${boxes.join('\n')}\n` : ''}\nmodule.exports = {\n${first}\n${second}${rest.length ? `,\n${rest.join(',\n')}` : ''}\n};\n`;
}

// 카드가 정한 이름과 권한이 바뀌면 다른 화면, 시험, 문서와 어긋난다.
function comparePromise(card, f) {
  const m = card.make;
  if (!m || !f) return [];
  const bad = [];
  const same = (what, want, have) => { if (JSON.stringify(want) !== JSON.stringify(have)) bad.push(`${what}: 카드에는 ${JSON.stringify(want)}, 코드에는 ${JSON.stringify(have)}`); };
  same('about(설정 화면의 설명)', m.about, f.about);
  same('on', m.on !== false, f.on);
  same('needs', m.needs || [], f.needs);
  if (m.asks !== undefined) same('asks', m.asks.slice(0, 6).map((a) => a.trim().slice(0, 80)), f.asks);
  if (m.menu !== undefined) same('menu', m.menu, f.menu);
  for (const t of m.tools || []) {
    const have = (f.tools || []).find((x) => x.name === t.name);
    if (!have) { bad.push(`도구 ${t.name}이 없어.`); continue; }
    same(`${t.name}.risk`, t.risk, have.risk);
    same(`${t.name}.confirmAfterReading`, t.confirmAfterReading === true, have.confirmAfterReading === true);
    if (t.view !== undefined) same(`${t.name}.view`, t.view, have.view);
    same(`${t.name}의 필수 값`, t.parameters?.required || [], have.parameters.required || []);
  }
  for (const r of m.rules || []) {
    const have = (f.rules || []).find((x) => x.id === r.id);
    if (!have) { bad.push(`규칙 ${r.id}이 없어.`); continue; }
    same(`rules.${r.id}.when`, r.when, have.when);
    same(`rules.${r.id}.ai`, r.ai === true, have.ai === true);
  }
  for (const c of m.cards || []) if (!(f.cards || []).some((x) => x.id === c.id)) bad.push(`카드 ${c.id}가 없어.`);
  for (const k of Object.keys(m.actions || {})) if (!Object.hasOwn(f.actions || {}, k)) bad.push(`버튼 함수 ${k}가 없어.`);
  for (const t of f.tools || []) if (!(m.tools || []).some((x) => x.name === t.name)) bad.push(`카드에 없는 도구를 더했어: ${t.name}`);
  for (const r of f.rules || []) if (!(m.rules || []).some((x) => x.id === r.id)) bad.push(`카드에 없는 규칙을 더했어: ${r.id}`);
  return bad;
}
module.exports = { buildSkeleton, comparePromise };
