'use strict';
// 흔하지 않은 형식: 반도체 시험 결과·배치 도면·글로 된 도면, 데이터베이스, 여러 압축, 처음 보는 형식
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { extractText } = require('../app/main/ingest/text');
const { salvage } = require('../app/main/ingest/salvage');

const TAR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-more-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const put = (name, bytes) => { const f = path.join(dir, name); fs.writeFileSync(f, bytes); return f; };
const read = (name, bytes) => extractText(put(name, bytes));

const cn = (s) => Buffer.concat([Buffer.from([Buffer.byteLength(s)]), Buffer.from(s)]);
const u1 = (...v) => Buffer.from(v);
const u2 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
const u4 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
const r4 = (v) => { const b = Buffer.alloc(4); b.writeFloatLE(v); return b; };
const rec = (type, sub, ...data) => { const d = Buffer.concat(data); return Buffer.concat([u2(d.length), u1(type, sub), d]); };

test('시험 결과(STDF)를 항목별로 줄여 읽는다', () => {
  const ptr = (id, value, flag, limits = true) => rec(15, 10, u4(id), u1(1, 0, flag, 0), r4(value), cn(limits ? 'IDDQ' : ''), cn(''), ...(limits ? [u1(0, 0, 0, 0), r4(0), r4(2), cn('mA')] : []));
  const r = read('결과.stdf', Buffer.concat([
    rec(0, 10, u1(2, 4)),
    rec(1, 10, u4(0), u4(0), u1(1), Buffer.from('P  '), u2(0), Buffer.from(' '), cn('LOT01'), cn('CHIP-A'), cn('N1'), cn('T1'), cn('FT_MAIN'), cn('R2'), cn('01'), cn('홍길동')),
    ptr(100, 1, 0), ptr(100, 3, 0x80, false), ptr(100, 1.4, 0, false),
    rec(5, 20, u1(1, 0, 0), u2(1), u2(1), u2(1)), rec(5, 20, u1(1, 0, 0x08), u2(1), u2(5), u2(51)), rec(5, 20, u1(1, 0, 0), u2(1), u2(1), u2(1)),
    rec(1, 40, u1(255, 0), u2(1), u4(2), Buffer.from('P'), cn('PASS')), rec(1, 40, u1(255, 0), u2(5), u4(1), Buffer.from('F'), cn('LEAK')),
    rec(2, 20, u1(1, 0), u4(0), u4(3), u4(0), u4(0), u4(2), u4(0), cn('W07')),
    rec(1, 30, u1(255, 0), u4(3), u4(0), u4(0), u4(2), u4(0)), rec(1, 20, u4(0))
  ]));
  assert.equal(r.ok, true, r.error);
  assert.match(r.text, /로트: LOT01/); assert.match(r.text, /시험 프로그램: FT_MAIN R2/); assert.match(r.text, /3개, 합격 2개\(66\.6667%\)/);
  assert.match(r.text, /W07: 3개 중 합격 2개/); assert.match(r.text, /5 LEAK: 1개/); assert.match(r.text, /1 PASS: 2개 \(합격\)/);
  assert.match(r.text, /100\tIDDQ\tmA\t0\t2\t3\t1\t1\t1\.8\t3/);
  assert.doesNotMatch(r.text, /홍길동/);
});

test('잘린 시험 결과도 멈추지 않고 읽은 데까지 준다', () => {
  const r = read('잘림.std', Buffer.concat([rec(0, 10, u1(2, 4)), rec(15, 10, u4(7), u1(1, 0, 0, 0), r4(5), cn('VTH')), u2(500), u1(15, 10), u4(7)]));
  assert.equal(r.ok, true); assert.match(r.text, /7\tVTH/);
});

test('배치 도면(GDSII)에서 셀·층·글자를 읽는다', () => {
  const g = (kind, type, data = Buffer.alloc(0)) => { const even = data.length % 2 ? Buffer.concat([data, Buffer.alloc(1)]) : data; const h = Buffer.alloc(4); h.writeUInt16BE(even.length + 4); h[2] = kind; h[3] = type; return Buffer.concat([h, even]); };
  const i2 = (v) => { const b = Buffer.alloc(2); b.writeInt16BE(v); return b; };
  const r = read('배치.gds', Buffer.concat([g(0, 2, i2(600)), g(1, 2, Buffer.alloc(24)), g(2, 6, Buffer.from('LIB')), g(5, 2, Buffer.alloc(24)), g(6, 6, Buffer.from('INV')), g(8, 0), g(0x0d, 2, i2(31)), g(0x0e, 2, i2(0)), g(0x11, 0), g(7, 0),
    g(5, 2, Buffer.alloc(24)), g(6, 6, Buffer.from('TOP')), g(0x0a, 0), g(0x12, 6, Buffer.from('INV')), g(0x11, 0), g(0x0c, 0), g(0x0d, 2, i2(40)), g(0x16, 2, i2(1)), g(0x19, 6, Buffer.from('VDD')), g(0x11, 0), g(7, 0), g(4, 0)]));
  assert.equal(r.ok, true, r.error);
  assert.match(r.text, /맨 위 셀: TOP/); assert.match(r.text, /31\/0: 1/); assert.match(r.text, /TOP: 도형 1개, 안에 쓴 셀 INV/); assert.match(r.text, /VDD/);
});

test('글로 된 도면(DXF)에서 글자와 층만 읽는다', () => {
  const r = read('도면.dxf', ['0', 'SECTION', '2', 'ENTITIES', '0', 'TEXT', '8', '치수', '1', 'PIN 12', '0', 'MTEXT', '8', '설명', '3', '{\\fArial|b0;패키지 ', '1', '높이}\\P0.8mm', '0', 'LINE', '8', '외곽', '10', '1.0', '0', 'ENDSEC', '0', 'EOF'].join('\r\n'));
  assert.match(r.text, /PIN 12/); assert.match(r.text, /패키지 높이\n0\.8mm/); assert.match(r.text, /외곽: 1/); assert.doesNotMatch(r.text, /fArial/);
});

test('데이터베이스 파일은 읽기만 하고 옆에 아무것도 만들지 않는다', () => {
  const { DatabaseSync } = require('node:sqlite'); const sub = path.join(dir, 'db'); fs.mkdirSync(sub); const file = path.join(sub, '측정 기록#1.db');
  const db = new DatabaseSync(file); db.exec('pragma journal_mode=wal; create table "측정 값"(항목 text, 값 real, 사진 blob); insert into "측정 값" values (\'압력\', 1.5, x\'0102\')'); db.close();
  const before = fs.readdirSync(sub); const r = extractText(file);
  assert.equal(r.ok, true, r.error); assert.match(r.text, /\[표: 측정 값\]\n항목\t값\t사진\n압력\t1\.5\t\(자료 2바이트\)/);
  assert.deepEqual(fs.readdirSync(sub), before);
});

test('7z 같은 압축은 윈도우의 tar로 풀어 메모리에서만 읽는다', { skip: !fs.existsSync(TAR) }, (t) => {
  const src = path.join(dir, 'src'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'note.txt'), '압력 이상 점검 결과'); fs.writeFileSync(path.join(src, 'run.exe'), 'MZ');
  const out = path.join(dir, '묶음.7z'); const made = spawnSync(TAR, ['--format=7zip', '-cf', out, '-C', src, 'note.txt', 'run.exe']);
  if (made.status !== 0) return t.skip('이 윈도우의 tar는 7z를 못 만든다');
  const before = fs.readdirSync(dir); const r = extractText(out);
  assert.equal(r.ok, true, r.error); assert.match(r.text, /\[파일: note\.txt\]\n압력 이상 점검 결과/); assert.match(r.text, /run\.exe: 프로그램/);
  assert.deepEqual(fs.readdirSync(dir), before);
  const inner = path.join(dir, '겹.tar'); spawnSync(TAR, ['--format=ustar', '-cf', inner, '-C', dir, '묶음.7z']); assert.match(extractText(inner).text, /압력 이상 점검 결과/);
  const whole = fs.readFileSync(out); assert.match(read('깨짐.7z', whole.subarray(0, 40)).error, /못 풀어/);
});

test('처음 보는 형식은 글자만 건지고, 그렇게 읽었다고 적는다', () => {
  const noise = (n) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 7) % 8));
  const wide = (s) => Buffer.from(s, 'utf16le');
  const r = read('일정.mpp', Buffer.concat([noise(64), wide('장비 점검 일정을 정리한 문서입니다'), noise(33), wide('담당 부서 확인 필요'), noise(10), Buffer.from('Equipment check schedule v2'), noise(40)]));
  assert.equal(r.ok, true, r.error); assert.match(r.text, /^\[글자만 건진 자료\]/); assert.match(r.text, /장비 점검 일정을 정리한 문서입니다\n담당 부서 확인 필요\nEquipment check schedule v2/);
  // cp949(완성형)
  assert.match(salvage(Buffer.concat([noise(20), Buffer.from('c0e5baf120c1a1b0cb20b0e1b0fa20c8aec0ce', 'hex'), noise(9), Buffer.from('bcf6c0b2c0cc20b3b7c0ba20bfe4c0cec0bb20c8aec0ce', 'hex'), noise(9), Buffer.from('Yield report for weekly review'), noise(9)])), /장비 점검 결과 확인/);
});

test('잠기거나 압축된 자료의 우연한 글자를 읽었다고 하지 않는다', () => {
  for (let i = 0; i < 12; i += 1) assert.equal(salvage(randomBytes(400000)), '');
});

test('스크립트와 설정도 글이면 읽지만, 열쇠가 든 글은 이름이 달라도 읽지 않는다', () => {
  assert.equal(read('돌리기.ps1', 'Get-ChildItem').text, 'Get-ChildItem'); assert.equal(read('돌리기.bat', 'echo hi').text, 'echo hi');
  assert.match(read('메모.txt', `-----BEGIN RSA ${'PRIVATE'} KEY-----\nabc`).error, /인증서/);
});
