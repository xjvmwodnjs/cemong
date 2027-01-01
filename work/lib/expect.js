'use strict';
// 연결 카드의 약속을 확인한다. 예: node work/lib/expect.js connection mail read=1 only-read
const fs = require('node:fs');
const path = require('node:path');
const { readRule } = require('../../app/main/sync/rules');
const { ROOT } = require('./cards');

const load = (name, root) => { try { return JSON.parse(fs.readFileSync(path.join(root, name), 'utf8').replace(/^\uFEFF/, '')); } catch (e) { return e.code === 'ENOENT' ? null : { broken: e.message }; } };
const entries = (c) => ['api', 'db', 'mcp'].flatMap((kind) => { const v = c[kind] || (kind === 'mcp' && c.mcpServers) || []; return (Array.isArray(v) ? v : Object.entries(v).map(([id, x]) => ({ id, ...x }))).map((x) => ({ kind, ...x })); });
const risks = (e) => (e.kind === 'db' ? (e.queries || []).map(() => 'read') : e.kind === 'api' ? (e.tools || []).map((t) => t.risk || 'external') : Object.values(e.tools || {}));

const READ = { crm: require('../../app/main/crm/table').readTable, web: require('../../app/main/web/rules').teamPlaces, words: require('../../app/main/site').readWords, news: (file) => require('../../app/main/update/news').readSiteNews(file) };

const CHECKS = {
  connection([id, ...wants], root) {
    const c = load('connections.json', root);
    if (!c || c.broken) return [c ? `connections.json을 읽지 못했어: ${c.broken}` : 'connections.json이 아직 없어. 맞춤표를 채우고 align.cmd apply를 하면 만들어져. 손으로 만들려면 connections.example.json을 봐 줘.'];
    const e = entries(c).find((x) => x.id === id);
    if (!e) return [`connections.json에 id가 "${id}"인 항목이 없어. 다음 카드가 이 이름을 쓰니 그대로 적어 줘. 지금 있는 것: ${entries(c).map((x) => x.id).join(', ') || '없음'}`];
    const have = risks(e);
    return wants.flatMap((w) => {
      if (w === 'only-read') return have.every((r) => r === 'read' || r === 'off') ? [] : [`"${id}"에는 읽기 도구만 넣는 카드야. read가 아닌 도구를 빼 줘.`];
      const [risk, n] = w.split('=');
      const count = have.filter((r) => r === risk).length;
      return count >= Number(n) ? [] : [`"${id}"에 ${risk} 도구가 ${n}개 필요한데 ${count}개야.`];
    });
  },
  sync([kind], root) {
    const list = load('connections.json', root)?.sync;
    if (!Array.isArray(list)) return ['connections.json에 "sync": [ ] 목록이 없어. docs/INTEGRATIONS.md의 "자동으로 가져오기"를 봐 줘.'];
    const bad = [];
    const good = list.filter((r) => { try { return readRule(r).kind === kind; } catch (e) { bad.push(`sync '${r?.id}': ${e.message}`); return false; } });
    return good.length ? bad : [...bad, `sync에 kind가 "${kind}"인 항목이 필요해.`];
  },
  made: (names, root) => names.filter((n) => !fs.existsSync(path.join(root, n))).map((n) => `${n}이(가) 아직 없어. 카드의 순서대로 만들어 줘.`),
  policy(paths, root) {
    const p = load('policy.json', root);
    if (!p || p.broken) return [p ? `policy.json을 읽지 못했어: ${p.broken}` : 'policy.json이 아직 없어. 맞춤표를 채우고 align.cmd apply를 하면 만들어져. 손으로 만들려면 policy.example.json을 봐 줘.'];
    const empty = (at) => { const v = at.split('.').reduce((x, k) => x?.[k], p); return v === undefined || v === '' || (Array.isArray(v) && !v.length); };
    // 물음표로 끝나면 defaults와 locked 가운데 한 곳에만 있어도 된다.
    return paths.filter((at) => (at.endsWith('?') ? ['defaults', 'locked'].every((k) => empty(`${k}.${at.slice(0, -1)}`)) : empty(at))).map((at) => (at.endsWith('?') ? `policy.json의 defaults.${at.slice(0, -1)}나 locked.${at.slice(0, -1)}가 비어 있어.` : `policy.json의 ${at}가 비어 있어.`));
  },
  // site/의 파일이 있고 앱이 읽을 수 있는 모양인지. 예: site web words:forms
  site: (names, root) => names.flatMap((given) => {
    const [name, part] = given.split(':'); const file = path.join(root, 'site', `${name}.json`);
    if (!fs.existsSync(file)) return [`site/${name}.json이 아직 없어. 카드의 순서대로 만들어 줘.`];
    const got = READ[name](file);
    return got.problems.length ? got.problems : part && !got[part]?.length ? [`site/${name}.json의 ${part}가 비어 있어.`] : [];
  })
};

const expect = ([what, ...rest], root = ROOT) => (Object.hasOwn(CHECKS, what) ? CHECKS[what](rest, root) : [`모르는 확인이야: ${what}`]);
if (require.main === module) { const bad = expect(process.argv.slice(2)); bad.forEach((b) => console.log(b)); process.exitCode = bad.length ? 1 : 0; }
module.exports = { expect };
