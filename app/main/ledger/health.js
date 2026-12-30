'use strict';
// 자가 진단의 "팀 보관함" 한 줄. 켜져 있는 앱이면 지금 상태(state)를, doctor.cmd면 공유 폴더를 직접 본다. 아무것도 적지 않는다.
const { openStorage } = require('./storage');
const { readLines, parseName } = require('./log');

const row = (status, detail, fix) => ({ status, detail, ...(fix ? { fix } : {}) });
const trouble = (broken, cut) => row('warn', `읽지 못한 줄 ${broken}개, 빠진 곳 ${cut}곳은 건너뛰고 있어.`, '관리자에게 ledger.cmd verify를 부탁해 줘. 나머지 기록은 그대로 쓸 수 있어.');

async function checkLedger({ cfg, state }) {
  if (cfg.capabilities?.team !== true) return row('skip', '팀 기능이 꺼져 있어.');
  const s = state?.();
  if (s) {
    if (!s.on) return row('skip', s.why || '저장소를 아직 고르지 않았어.');
    if (s.error) return row('fail', `저장소에 맞추지 못했어: ${s.error}`, `연결을 확인해 줘. 그동안 적은 것(${s.waiting}개)은 이 PC에 있다가 이어지면 올라가.`);
    if (s.broken || s.cut) return trouble(s.broken, s.cut);
    if (s.newer) return row('warn', `더 새 버전의 CE몽이 쓴 기록 ${s.newer}개를 읽지 못해.`, 'CE몽을 새 버전으로 바꿔 줘.');
    return row('ok', `기록 ${s.records}건${s.waiting ? `, 보낼 것 ${s.waiting}개` : ''} · ${s.at ? '저장소와 맞춤' : '곧 처음으로 맞춰'}`);
  }
  if (cfg.ledger?.store === 'api') return row('skip', '사내 저장소는 CE몽을 켜고 설정 → 진단에서 보거나 ledger.cmd check로 확인해 줘.');
  if (!cfg.team?.dir) return row('skip', '팀 폴더가 아직 연결되지 않았어.');
  const storage = openStorage({ kind: 'folder', dir: cfg.team.dir });
  const reach = await storage.check();
  if (!reach.ok) return row('fail', reach.error, '사내 네트워크 연결과 설정의 팀 폴더 경로를 확인해 줘.');
  const files = await storage.list({ from: '' });
  const mine = files.filter((f) => parseName(f.name).author === cfg.user?.id).sort((a, b) => (a.name < b.name ? 1 : -1))[0]; // 내 파일 가운데 가장 최근 것만 읽어 본다
  const r = mine ? readLines(await storage.read(mine.name, 0), { name: mine.name }) : { broken: 0, cut: 0 };
  return r.broken || r.cut ? trouble(r.broken, r.cut) : row('ok', files.length ? `파일 ${files.length}개, 내 파일 온전함` : '아직 비어 있어');
}
// 팀 폴더 없이 쓰는 팀의 이슈와 팀 지식. 저장 서버의 게시판에 닿는지만 본다.
async function checkBoard(state) {
  const s = await state?.();
  if (!s) return row('skip', '팀 폴더가 아직 연결되지 않았어.');
  return s.ok ? row('ok', '팀 폴더 대신 사내 저장소를 쓰고 있어.') : row('fail', s.error, '사내 저장소의 주소와 로그인을 설정 → 사내 연결에서 확인해 줘.');
}
module.exports = { checkLedger, checkBoard };
