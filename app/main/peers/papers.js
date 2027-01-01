'use strict';
/* 동료에게 답할 때 찾아볼 수 있는 내 것: 내가 먹인 자료와, 내가 적은 과제 기록. 여기 없는 것은 어떤 허락으로도 나가지 않는다.
     남이 적은 기록은 넣지 않는다. 조직 안에서만 보이게 적은 것을 내가 옮기면 안 된다.
     문서 보안이 걸려 있던 자료는 보여 주지도 내보내지도 않는다. */
const { staysHere } = require('../ingest/sealed');
const { localDay } = require('../localTime');

const REC = 'rec:'; // 과제 기록의 번호 앞에 붙인다. 먹인 자료는 번호 그대로다
const MANY = 500; // 과제 기록은 새로 적은 것부터 이만큼만 본다
const SCAN = 200; // 낱말 하나에, 먹인 자료는 새것부터 이만큼만 본다
const low = (v) => String(v ?? '').toLowerCase();
const holds = (doc, word) => low(doc.title).includes(low(word)) || low(doc.text).includes(low(word));

function createPapers({ store, getConfig, ledger = () => null }) {
  const ofFeed = (f) => ({ id: f.id, title: f.title, text: f.text, createdAt: f.createdAt, day: localDay(f.createdAt) });
  const ofRecord = (r, project) => ({ id: REC + r.id, title: [project, r.title].filter(Boolean).join(' · '), text: r.text || r.title, createdAt: r.createdAt, day: r.day, record: true });
  let held = null; // 주제마다, 낱말마다 부르므로 하던 일이 끝날 때까지만 들고 있는다
  function mine() {
    if (held) return held;
    const r = ledger()?.search({ mine: true, limit: MANY, sort: 'made', count: false }) || { items: [], cut: '' };
    held = { items: r.items.map((x) => ofRecord(x, x.projectName)), cut: r.cut };
    queueMicrotask(() => { held = null; });
    return held;
  }
  const raw = (word, limit = SCAN) => store.feeds.list({ query: word, limit, brief: true });
  return {
    records: () => mine().items,
    // 이 낱말이 든 먹인 자료(새것부터). 본문은 앞부분만 있다
    feeds: (word, limit) => raw(word, limit).filter((f) => !staysHere(f, getConfig())).map(ofFeed),
    // 지운 자료인가. 치운 과제의 기록처럼 잠시 안 보이는 것은 아니다
    gone(id) { const rec = String(id).startsWith(REC); return rec ? Boolean(ledger()) && !ledger().record(String(id).slice(REC.length)) : !store.feeds.get(String(id)); },
    // 많아서 다 보지 못했을 때 그 앞은 자르는 때. 새것을 지워도 못 본 옛것이 딸려 나오지 않게 한다. 그러려면 과제 기록도 적은 때(createdAt)의 차례여야 한다
    cut(word, withRecords) {
      const feeds = raw(word);
      return [feeds.length < SCAN ? '' : feeds.at(-1).createdAt, withRecords ? mine().cut : ''].sort().at(-1);
    },
    get(id) {
      if (!String(id).startsWith(REC)) { const f = store.feeds.get(String(id)); return f && !staysHere(f, getConfig()) ? ofFeed(f) : null; }
      const l = ledger();
      const r = l?.record(String(id).slice(REC.length));
      const project = r && r.author === l.me() ? l.project(r.project) : null; // 지우거나 치운 과제의 기록은 나가지 않는다
      return project ? ofRecord(r, project.name) : null;
    }
  };
}
module.exports = { createPapers, holds, REC, SCAN };
