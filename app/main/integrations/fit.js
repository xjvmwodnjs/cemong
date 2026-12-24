'use strict';
// 켜 둔 연결의 읽기 도구를 한두 번 불러 보고, 자동 수집(sync)의 칸을 알아서 맞춘다(align.cmd fit).
// 받은 내용은 칸 이름을 고르는 데만 쓰고 버린다. 밖으로 나가는 것은 도구 이름과 칸 이름뿐이다.
const { plan, buildRule } = require('./suggest');
const { fillTimes } = require('../sync/time');
const { at } = require('../sync/rules');

const TRIES = 3;
const DAY = 86400000;
const NAMES = { list: '목록을 주는 도구', id: '번호', title: '제목', text: '본문', start: '시작 시각' };

async function fitSync({ integrations, id, kind, label = id, signal, now = new Date() }) {
  const mine = () => integrations.tools().filter((t) => String(t.source).startsWith(`${id}:`));
  let left = mine();
  if (!left.length) {
    // 막 켠 앱은 MCP 서버의 도구를 아직 모른다. 없는 이름을 한 번 부르면 목록을 받아 오고, 막힌 까닭도 함께 알 수 있다.
    const errors = [];
    for (const k of ['mcp', 'api', 'db']) errors.push((await integrations.readRaw(`${k}_${id}_`, {}, { signal })).error);
    left = mine();
    if (!left.length) return { ok: false, lines: [`막힘: ${errors.find((e) => e && !/맞는 연결이 없어/.test(e)) || `'${id}' 연결이 connections.json에 없어.`}`] };
  }
  const day = (n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
  // 시험이라 넉넉히 지난 14일을 본다. 저장되는 설정에는 {since} 같은 말이 그대로 들어간다.
  const times = { since: new Date(+now - 14 * DAY), now, today: day(0), tomorrow: day(1), nextweek: day(7) };
  const fill = (args) => Object.fromEntries(Object.entries(args).map(([k, v]) => [k, typeof v === 'string' ? fillTimes(v, times) : v]));
  const seen = [];
  for (let i = 0; i < TRIES; i += 1) {
    const how = plan(left, kind);
    if (!how) break;
    const first = how.page && !how.page.cursor ? { [how.page.arg]: how.page.start } : {};
    const list = await integrations.readRaw(how.list.name, { ...fill(how.args), ...first }, { signal });
    if (!list.ok) { seen.push(`${how.list.name}: ${list.error}`); left = left.filter((t) => t !== how.list); continue; }
    let r = buildRule({ id, label, kind, how, listValue: list.value });
    if (!r.rule) { seen.push(`${how.list.name}: 목록이 비었거나 번호 칸을 못 찾았어`); left = left.filter((t) => t !== how.list); continue; }
    if (r.missing.includes('text') && how.one) {
      const item = at(list.value, r.rule.items || '')?.[0];
      const one = await integrations.readRaw(how.one.tool.name, { [how.one.arg]: at(item, r.rule.map.id) }, { signal });
      if (one.ok) r = buildRule({ id, label, kind, how, listValue: list.value, oneValue: one.value }); else seen.push(`${how.one.tool.name}: ${one.error}`);
    }
    if (!r.missing.length) return { ok: true, rule: r.rule, lines: [`${label}의 칸을 맞췄어.`, `  목록: ${r.rule.from}${r.rule.items ? ` → ${r.rule.items}` : ''}`, ...Object.entries({ ...r.rule.map, ...(r.rule.detail?.map || {}) }).map(([k, p]) => `  ${k.padEnd(8)} ${p}`), ...(r.rule.page ? [] : ['  여러 쪽으로 나뉘는지는 알 수 없었어. 한 번에 다 오지 않으면 page를 적어 줘(docs/INTEGRATIONS.md).'])] };
    seen.push(`${how.list.name}: 못 찾은 칸 ${r.missing.map((k) => NAMES[k] || k).join(', ')}`);
    left = left.filter((t) => t !== how.list);
  }
  return { ok: false, lines: ['막힘: 알아서 맞추지 못했어. 자료가 있는 때에 다시 하거나, work.cmd try로 모양을 보고 connections.json의 sync를 직접 적어 줘.', ...seen.map((s) => `  ${s}`), ...(seen.length ? [] : ['  꼭 필요한 값을 모르는 도구뿐이야. 도구의 값 설명(description)에 날짜 적는 법이 있는지 봐 줘.'])] };
}
module.exports = { fitSync };
