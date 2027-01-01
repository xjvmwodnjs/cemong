'use strict';
// 과제 장부 저장소로 쓰는 연결(connections.json의 for: "ledger")을 부르는 전용 통로.
// 이 연결의 도구는 AI와 기능에게 보이지 않는다. 장부(ledger/storage/api.js)가 개인정보를 뺀 글을 올리고 받을 때만 쓴다.
const { ConnectionError, friendly } = require('./httpApi');
const { NO_TOOL } = require('../peers/post/api');
const { NO_BOARD } = require('../team/shelf-api');

/* 처음 이어 둔 그 연결만 부르는 길. 쓰는 사이에 설정에서 다른 서버로 바꿨으면 던진다.
   바꾸기 전에 시작한 일이 새 서버에 옛 팀의 글을 넣거나, 새 서버에서 지우고 옛 서버의 것을 거뒀다고 여기지 않게 한다. */
const only = (ledger, key) => async (name, args) => {
  if (ledger.info()?.key !== key) throw new ConnectionError('사내 저장소 연결이 바뀌었어.');
  return ledger.call(name, args);
};

const LATER = { mail: NO_TOOL, board: NO_BOARD }; // 예전 판의 연결에는 우편함, 게시판, 조직이 없다

function createLedgerCaller({ states, enabled, ready, build, login }) {
  const find = () => [...states().values()].find((s) => s.entry.purpose === 'ledger') || null;
  return {
    // 어느 연결인지와 지금 쓸 수 있는지. 연결이 없으면 null
    info() {
      const s = find();
      if (!s) return null;
      const e = s.entry;
      return { id: e.id, label: e.label, key: e.binding, ready: ready(e), error: ready(e) ? '' : s.error || (enabled(e) ? '' : `설정 → 사내 연결에서 '${e.label}'을(를) 켜 줘.`) };
    },
    // 들어올 수 있는 사람을 확인할 때 쓰는 것(entry/index.js)
    door() {
      const e = find()?.entry;
      const sso = e?.auth?.type === 'sso';
      if (!e || (!enabled(e) && !(sso && e.source === 'team'))) return null;
      return { ...this.info(), sso, signedIn: !login || login.signedIn(e), until: sso ? login.of(e).until(e) : 0 };
    },
    async call(name, args, { signal } = {}) {
      const s = find();
      if (!s) throw new ConnectionError('과제 장부로 쓰는 연결이 없어. connections.json에 for: "ledger"인 api 연결을 넣어 줘.');
      if (!ready(s.entry)) throw new ConnectionError(this.info().error || '과제 장부 저장소에 아직 로그인하지 않았어.');
      const tool = s.list.find((t) => t.name === name);
      if (!tool) throw new ConnectionError(LATER[name] || `과제 장부 저장소에 '${name}' 도구가 없어.`);
      // 화면과 ledger.cmd에 그대로 보이는 글이라 "fetch failed", "net::ERR_…" 같은 말을 우리말로 바꾼다.
      try { return await build(s, tool, `ledger_${name}`).run(args, { raw: true, signal }); } catch (error) { throw error instanceof ConnectionError ? error : new ConnectionError(friendly(error)); }
    }
  };
}
module.exports = { createLedgerCaller, only };
