'use strict';
// 속도 재기용 연습 자료. 오래 쓴 사람의 PC와 120명 팀 폴더를 흉내 낸다. 모두 지어낸 글이고 임시 폴더에만 만든다.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { openStore } = require('../../app/main/store/db');
const { encode, seed: chain, newSalt } = require('../../app/main/ledger/log');

const LINES = ['식각 조건 변경 후 측정 결과가 기준 안에 들어왔다.', '다음 주 화요일까지 검토 의견을 모아 정리하기로 했다.', '증착 두께 편차는 1.2 % 이내로 관리한다.', '고객A 요청 자료는 금요일에 보낸다.',
  '검사 장비 점검 일정과 겹치지 않게 순서를 바꿨다.', '수율은 지난주보다 0.4 %p 올랐고 원인은 세정 조건으로 본다.', '리스크: 부품 납기가 늦어지면 평가 일정이 일주일 밀린다.', 'Please check the attached summary and share your comments by Friday.',
  '회의에서 정한 내용은 평가 2회 추가와 기준서 개정이다.', '측정 시료 24개 가운데 2개는 다시 재기로 했다.', '- 다음 할 일: 비교표 만들기, 결과 공유', '온도 85도, 습도 60 % 조건에서 72시간 진행했다.'];
const TOPICS = ['식각', '증착', '검사', '수율', '일정'];
const text = (i, lines) => Array.from({ length: lines }, (_, j) => LINES[(i * 31 + j * 7) % LINES.length]).join('\n');
const iso = (ago) => new Date(Date.now() - ago).toISOString();
const DAY = 86400000;

// 내 자료. feeds건의 자료와 그에 맞춘 할 일·기억·대화. 진짜 저장과 같은 표에 바로 넣어 만드는 시간을 줄인다.
function personal(file, feeds) {
  openStore(file).close();
  const db = new DatabaseSync(file);
  const add = (sql) => { const s = db.prepare(sql); return (...v) => s.run(...v); };
  db.exec('BEGIN');
  const feed = add('INSERT INTO feeds VALUES (?,?,?,?,?,?,?)');
  const chat = add('INSERT INTO chat VALUES (?,?,?,?,?,?)');
  const memory = add('INSERT INTO memories (id,text,category,createdAt,title,ref,updatedAt) VALUES (?,?,?,?,?,?,?)');
  const todo = add('INSERT INTO todos VALUES (?,?,?,?,?,?,?,?,?,?)');
  const at = (i, n) => iso(((n - i) * 90 * DAY) / n);
  for (let i = 0; i < feeds; i += 1) feed(`f${i}`, `${TOPICS[i % 5]} 회의 정리 ${i}`, '설비팀', ['mail', 'text', 'file'][i % 3], text(i, 20 + (i * 37) % 80), JSON.stringify({ hash: `h${i}` }), at(i, feeds));
  for (let i = 0; i < feeds; i += 1) chat(`c${i}`, i % 3 ? `old${i % 40}` : 'main', i % 2 ? 'assistant' : 'user', LINES[i % LINES.length], '{}', at(i, feeds));
  const memories = Math.floor(feeds / 2);
  for (let i = 0; i < memories; i += 1) memory(`m${i}`, `${LINES[(i * 13) % LINES.length]} (${i})`, ['work', 'fact', 'skill'][i % 3], at(i, memories), `기억 ${i}`, `r${i}`, at(i, memories));
  const todos = Math.floor(feeds / 6);
  for (let i = 0; i < todos; i += 1) todo(`t${i}`, `${TOPICS[i % 5]} 검토 ${i}`, '', i % 3 ? null : iso((todos - i - 20) * 3600000), '고객A', i % 5 ? 'done' : 'open', null, i % 5 ? null : iso(0), at(i, todos), i % 5 ? at(i, todos) : null);
  db.exec('COMMIT');
  db.close();
}

// 팀 폴더의 이슈와 지식. people명이 나눠 올린 것처럼 사람마다 폴더를 둔다.
function team(dir, { people, issues, notes }) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'team.json'), JSON.stringify({ schema: 1, name: '연습 팀', categories: ['품질', '일정', '기타'], customers: ['고객A', '고객B'] }));
  for (let i = 0; i < issues; i += 1) {
    const [id, author, at] = [randomUUID(), `u${i % people}`, iso(i * 600000)];
    const folder = path.join(dir, 'issues', author);
    if (i < people) fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({ schema: 1, id, authorId: author, authorName: '연습 담당', customer: i % 2 ? '고객A' : '고객B', project: '', category: '품질', severity: ['high', 'mid', 'low'][i % 3], status: i % 4 ? 'open' : 'closed',
      title: `${TOPICS[i % 5]} 이슈 ${i}`, summary: text(i, 4), nextAction: '비교표 확인', due: null, tags: ['측정'], createdAt: at, updatedAt: at, closedAt: i % 4 ? null : at, history: [{ at, text: '등록' }] }));
  }
  for (let i = 0; i < notes; i += 1) {
    const [id, author, at] = [randomUUID(), `u${i % people}`, iso(i * 600000)];
    const folder = path.join(dir, 'knowledge', author);
    if (i < people) fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({ schema: 1, id, authorId: author, authorName: '연습 담당', title: `${TOPICS[i % 5]} 요령 ${i}`, body: text(i, 5), tags: ['요령'], createdAt: at, updatedAt: at }));
  }
}

// 팀 보관함의 기록 파일. people명이 months달 동안 달마다 each개씩 적은 것.
function ledger(dir, { people, projects, months, each }) {
  const ids = Array.from({ length: projects }, () => randomUUID());
  const kinds = ['progress', 'decision', 'risk', 'ask', 'result', 'meeting', 'note', 'milestone'];
  const start = new Date();
  start.setDate(1);
  start.setMonth(start.getMonth() - months + 1);
  let clock = 0;
  for (let a = 0; a < people; a += 1) {
    const folder = path.join(dir, 'ledger', 'log', `u${a}`);
    fs.mkdirSync(folder, { recursive: true });
    for (let m = 0; m < months; m += 1) {
      const when = new Date(start.getFullYear(), start.getMonth() + m, 1, 12);
      const month = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}`;
      const name = `u${a}/${month}.jsonl`;
      let sum = chain(name);
      let out = '';
      const put = (op, on, set, parent) => { const r = encode({ id: randomUUID(), clock: clock += 1, at: `${month}-01T00:00:00.000Z`, op, on, in: parent, by: '담당', set, salt: newSalt() }, sum); sum = r.sum; out += r.line; };
      if (m === 0) ids.filter((_, i) => i % people === a).forEach((id, i) => put('project.add', id, { name: `과제 ${a}-${i}`, aliases: [], customer: '고객A', goal: '', stage: 'doing', due: null, tags: [] }));
      for (let r = 0; r < each; r += 1) {
        const project = ids[(a * 7 + r * 13 + m) % projects];
        const kind = kinds[r % 8];
        put('record.add', randomUUID(), { project, kind, title: `기록 ${a}-${m}-${r} 식각 조건`, text: text(a + r, 4), day: `${month}-01`, due: kind === 'milestone' ? `${month}-20` : null, status: ['risk', 'ask', 'milestone'].includes(kind) ? (r % 3 ? 'done' : 'open') : '', tags: ['측정'], from: 'mail' }, project);
      }
      fs.writeFileSync(path.join(folder, `${month}.jsonl`), out);
    }
  }
}

const mail = (lines) => ['From: "Sample Team" <team@sample.example>', 'To: me@sample.example', 'Subject: =?UTF-8?B?' + Buffer.from('식각 평가 일정 회신').toString('base64') + '?=', 'Date: Mon, 21 Dec 2026 09:00:00 +0900', 'MIME-Version: 1.0',
  'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(text(3, lines)).toString('base64').replace(/.{76}/g, '$&\r\n')].join('\r\n');
module.exports = { personal, team, ledger, mail, text };
