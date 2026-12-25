'use strict';
// 회사 밖에서 신고서를 읽는다. 적힌 자리의 코드를 붙여, 틀을 고칠 AI에게 그대로 줄 수 있는 글로 만든다.
const fs = require('node:fs');
const path = require('node:path');
const { readManifest, fingerprint, coreTable } = require('./owner');
const { HEAD } = require('./report');

function brief(root, text) {
  if (!text.replace(/^\ufeff/, '').startsWith(HEAD)) throw Object.assign(new Error('CE몽 고장 신고서가 아니에요. 첫 줄이 "CE몽 틀 고장 신고서 1"이어야 해요.'), { friendly: true });
  const said = /틀 (\S+) · 지문 ([0-9a-f]{4}(?:-[0-9a-f]{4}){3})/.exec(text);
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const manifest = readManifest(root) || { core: coreTable(root) };
  const same = said && fingerprint(manifest) === said[2];
  const places = [...new Set([...text.matchAll(/^ {3}((?:app|scripts|work|server)\/[\w\-/.]+\.\w+):(\d+)/gm)].map((m) => `${m[1]}:${m[2]}`))].slice(0, 12);
  const show = (place) => {
    const [rel, n] = place.split(':');
    let lines; try { lines = fs.readFileSync(path.join(root, rel), 'utf8').split(/\r?\n/); } catch { return `### ${place}\n(이 판에는 없는 파일)`; }
    const from = Math.max(0, n - 7);
    return `### ${place}\n\`\`\`js\n${lines.slice(from, Number(n) + 6).map((l, i) => `${from + i + 1 === Number(n) ? '>' : ' '}${String(from + i + 1).padStart(4)} ${l.slice(0, 220)}`).join('\n')}\n\`\`\``;
  };
  return ['# 틀 고치기', '',
    same ? `신고한 틀과 이 저장소가 같은 판입니다(${said[1]}).` : `주의: 신고한 틀은 ${said ? `${said[1]}(지문 ${said[2]})` : '판을 알 수 없음'}, 이 저장소는 ${version}(지문 ${fingerprint(manifest)})입니다. 줄 번호가 어긋날 수 있으니 그 판의 커밋에서 먼저 보세요.`, '',
    '## 지킬 것', '- 회사의 자료, 주소, 화면, 사내 코드를 달라고 하지 않는다. 더 알아야 하면 "자료의 모양"(`core.cmd shape`)이나 다시 만들어 본 결과의 숫자만 부탁한다.',
    '- 먼저 지어낸 자료로 같은 고장을 내는 시험을 `tests/`에 만들고, 실패하는 것을 본 뒤 고친다.', '- 사내 코드(site)와의 약속(`docs/SITE.md`)은 바꾸지 않는다. `tests/site.test.js`가 지킨다.', '- 다 되면 전체 시험 → 판 번호 올리기 → `node scripts/package.js --core --since=(신고한 판의 kit-manifest.json)`', '',
    '## 신고서', '```text', text.trim(), '```', '', ...(places.length ? ['## 적힌 자리의 코드', ...places.map(show)] : ['적힌 자리가 없습니다. "흔적"의 순서로 다시 만들어 보세요.']), ''].join('\n');
}
module.exports = { brief };
