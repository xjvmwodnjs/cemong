'use strict';
// 연결을 맞추는 동안 쓰는 점검(work.cmd try). 켜 둔 읽기 도구를 한 번 부르고, 값 대신 모양만 보여준다.
const { shape } = require('./shape');
const { allGone } = require('./transport');

const LIMIT_MS = 60000;

async function look({ integrations, sync, spec }) {
  const { name, args } = JSON.parse(Buffer.from(spec, 'base64url').toString('utf8'));
  const signal = AbortSignal.timeout(LIMIT_MS);
  if (name.startsWith('sync:')) {
    const r = await sync.preview(name.slice(5), signal);
    if (!r.fields) return { ok: false, lines: [`막힘: ${r.error}`] };
    return { ok: r.ok, lines: [`${r.label}: 목록 ${r.total}개, 살펴본 것 ${r.looked}개`, ...r.fields.map((f) => `  ${f.name.padEnd(8)} ${f.filled}개에 값이 있음`), r.total ? (r.ok ? '좋아! 설정 → 사내 연결에서 자동으로 가져오기를 켜면 돼.' : `막힘: ${r.error}`) : '목록이 비어 있어. 자료가 있는 때에 다시 해 봐.', ...(r.note ? [`알아 둘 것: ${r.note}`] : [])] };
  }
  const r = await integrations.readRaw(name, args || {}, { signal });
  return r.ok ? { ok: true, lines: ['결과의 모양 (내용은 보여주지 않아)', ...shape(r.value).map((l) => `  ${l}`)] } : { ok: false, lines: [`막힘: ${r.error}`] };
}

async function tryOut({ app, ...rest }) {
  let out;
  try { out = await look(rest); } catch (e) { out = { ok: false, lines: [`막힘: ${e.name === 'TimeoutError' ? '1분 안에 답이 없어.' : e.message}`] }; }
  console.log(out.lines.join('\n'));
  // app.exit는 정리 과정을 건너뛰므로, 켜 둔 실행형 MCP와 통신을 먼저 닫는다.
  try { rest.sync.close?.(); rest.integrations.close(); await Promise.race([allGone(), new Promise((r) => setTimeout(r, 3000))]); } catch { /* 끝내는 중이다 */ }
  app.exit(out.ok ? 0 : 1);
}
module.exports = { tryOut, look };
