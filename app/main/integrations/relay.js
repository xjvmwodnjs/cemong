'use strict';
/* 서버에서 한 번 이어 둔 연결(server-flask/cemong_store/relay.py). 과제 장부 저장소에 로그인돼 있으면 목록을 받아 와 사내 연결에 저절로 나타나고,
   부를 때도 그 저장소의 로그인으로 저장소를 거쳐 간다. 회사 시스템의 주소와 열쇠는 서버에만 있다. docs/RELAY.md */
const fs = require('node:fs');
const { ConnectionError, httpError, authHeaders, credentialsFor, request, readText } = require('./httpApi');
const { base } = require('./served');

const EVERY_MS = 30 * 60000;
const SAID = [429, 502, 503, 504]; // 서버가 까닭을 쉬운 말로 적어 보내는 답

function createRelay({ file, states, ready, authed, login, fetchFor, reload, now = Date.now }) {
  let last = 0; let busy = null;
  const lender = () => [...states().values()].find((s) => s.entry.purpose === 'ledger') || null;
  // 저장소의 로그인을 붙여 보낸다. 저장소 밖의 주소로는 어떤 경우에도 붙이지 않는다.
  async function viaStore(url, options = {}) {
    const s = lender();
    if (!s || !ready(s.entry)) throw new ConnectionError('이 연결은 과제 장부 저장소를 거쳐 가. 설정 → 사내 연결에서 저장소를 먼저 켜고 로그인해 줘.');
    const e = s.entry;
    if (url !== base(e) && !String(url).startsWith(base(e) + '/')) throw new ConnectionError('설정된 주소 밖으로 요청할 수 없어.');
    return authed(s, options.signal || s.life.signal, async () => {
      const r = await fetchFor(e)(url, { ...options, redirect: 'error', credentials: credentialsFor(e), headers: { ...options.headers, ...authHeaders(login.entry(e), login.secrets(e)), 'X-CEmong': 'relay' } });
      if (r.status === 401) { r.body?.cancel().catch(() => {}); throw Object.assign(httpError(401), { writeSent: !['GET', 'HEAD'].includes(options.method || 'GET') }); }
      if (!SAID.includes(r.status)) return r;
      let why; try { why = JSON.parse(await readText(r)).error; } catch { /* 저장소 앞의 다른 서버가 돌려준 답이다 */ }
      throw typeof why === 'string' && why ? new ConnectionError(why.slice(0, 200), r.status, r.status >= 500) : httpError(r.status);
    });
  }
  const write = (from, systems) => {
    const text = JSON.stringify({ from, systems });
    let old = ''; try { old = fs.readFileSync(file, 'utf8'); } catch { /* 처음이다 */ }
    if (old === text || (!old && !systems.length)) return false;
    fs.writeFileSync(`${file}.tmp`, text); fs.renameSync(`${file}.tmp`, file);
    return true;
  };
  // 목록을 받아 온다. 못 받으면 전에 받은 것을 그대로 쓴다. 이 길이 없는 서버(옛 판, Node판)면 비운다.
  async function pull() {
    const s = lender();
    if (!s || !ready(s.entry)) { last = 0; return false; }
    const from = s.entry.binding; let systems;
    try { systems = JSON.parse(await readText(await request(viaStore, base(s.entry), { method: 'GET', signal: AbortSignal.timeout(15000) }))).systems; } catch (e) { if (e?.status !== 404) return false; systems = []; }
    if (!Array.isArray(systems) || lender()?.entry.binding !== from) return false;
    try { if (!write(from, systems)) return false; } catch { return false; }
    reload(); return true;
  }
  const refresh = () => (busy ||= (last = now(), pull()).finally(() => { busy = null; }));
  return { fetch: viaStore, refresh, tick() { if (file && now() - last > EVERY_MS) refresh().catch(() => {}); }, blocked: () => { const s = lender(); return !s || !ready(s.entry); } };
}
module.exports = { createRelay };
