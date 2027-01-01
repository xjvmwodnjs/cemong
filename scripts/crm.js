'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { readTable } = require('../app/main/crm/table');
const { loadConnections } = require('../app/main/integrations/schema');

const ROOT = path.resolve(__dirname, '..');
const HELP = `업무 시스템 설정 도구
  crm.cmd check   맞춤표와 연결 파일 읽어 보기(기본)
  crm.cmd start   맞춤표가 없으면 이름만 든 본보기 만들기
적는 법은 docs/CRM.md에 있어. 업무 시스템에는 접속하지 않아.`;

function check(file, connections, say) {
  const table = readTable(file);
  const problems = [...table.problems];
  if (!problems.length && !table.on) {
    say(fs.existsSync(file)
      ? '맞춤표가 꺼져 있어. off를 지우고 쓸 종류(project 또는 voc)를 적어 줘.'
      : 'site/crm.json이 없어. crm.cmd start로 이름만 든 본보기를 만들어 줘.');
    return 1;
  }
  const { entries, errors } = loadConnections([], connections);
  problems.push(...errors.map((error) => error.replace(/^개인 /, '')));
  const entry = entries.get(table.connection);
  if (table.connection && (!entry || entry.purpose || entry.kind === 'db')) {
    problems.push(`connections.json의 api 또는 mcp 목록에 id가 '${table.connection}'인 업무용 연결을 적어 줘.`);
  }
  for (const kind of Object.values(table.kinds)) {
    const calls = Object.entries(kind.calls).filter(([, call]) => call);
    if (calls.length && !table.connection) {
      problems.push('site/crm.json의 connection에 connections.json의 연결 id를 적어 줘.');
      break;
    }
    if (!entry || entry.purpose || entry.kind === 'db') continue;
    for (const [op, call] of calls) {
      const risk = entry.kind === 'api'
        ? entry.tools.find((tool) => tool.name === call.tool)?.risk
        : Object.hasOwn(entry.tools, call.tool) ? entry.tools[call.tool] : undefined;
      const where = `${kind.kind}.${op} → '${call.tool}'`;
      const read = op === 'find' || op === 'get';
      if (!risk) {
        problems.push(`${where}: connections.json의 '${entry.id}' 연결 tools에 도구를 적어 줘(${read ? 'read' : 'external 또는 write'}).`);
      } else if (read ? risk !== 'read' : !['external', 'write'].includes(risk)) {
        problems.push(`${where}: 도구 분류를 ${read ? 'read' : 'external 또는 write'}로 적어 줘.`);
      }
    }
  }
  if (problems.length) {
    problems.forEach(say);
    say('적는 법은 docs/CRM.md를 봐 줘.');
    return 1;
  }
  for (const kind of Object.values(table.kinds)) {
    say(`${kind.label} · ${kind.direct ? '바로 올리는 설정이 있어.' : '복사하고 옮겨 적을 수 있어. 바로 올리려면 connection, find, get, create를 적어 줘.'}`);
  }
  if (entry?.kind === 'mcp') say('MCP 도구는 파일에 적힌 분류를 확인했어. 실제 도구 목록은 앱의 사내 연결에서 확인해 줘.');
  return 0;
}

function main(argv, { root = ROOT, say = console.log } = {}) {
  const [command = 'check', ...rest] = argv;
  if (rest.length || !['check', 'start', 'help', '--help'].includes(command)) {
    say(HELP);
    return 2;
  }
  if (command === 'help' || command === '--help') {
    say(HELP);
    return 0;
  }
  const file = path.join(root, 'site', 'crm.json');
  if (command === 'check') return check(file, path.join(root, 'connections.json'), say);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(file, '{ "name": "업무 시스템" }\n', { encoding: 'utf8', flag: 'wx' });
    say('site/crm.json을 만들었어. name에 화면에 보일 이름을 적고 crm.cmd check로 확인해 줘.');
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    say('site/crm.json이 이미 있어. crm.cmd check로 확인해 줘.');
  }
  return 0;
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch { console.error('설정 파일을 열거나 만들지 못했어. 폴더와 파일을 확인해 줘.'); process.exitCode = 2; }
}
module.exports = { main };
