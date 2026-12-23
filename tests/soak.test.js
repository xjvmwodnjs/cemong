'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs, analyzeSamples, linearSlopePerMin } = require('../scripts/soak');

test('soak 인자 파싱: 기본 30분과 --minutes 옵션을 처리한다', () => {
  assert.equal(parseArgs([]).minutes, 30);
  assert.equal(parseArgs(['--minutes', '10']).minutes, 10);
  assert.equal(parseArgs(['--minutes=5', '--interval-sec=15', '--keep-temp']).minutes, 5);
  assert.equal(parseArgs(['--minutes=5', '--interval-sec=15', '--keep-temp']).intervalSec, 15);
  assert.equal(parseArgs(['--keep-temp']).keepTemp, true);
});

test('soak 분석: 안정적인 시계열은 통과하고 메모리·핸들·자식·기록 누수는 실패로 보고한다', () => {
  // 안정적인 10분 시계열 (초기 워밍업 후 평탄)
  const stable = [
    { tSec: 0, cycle: 0, memoryMb: 120, handles: 900, childCount: 4, logBytes: 0, dbBytes: 32768 },
    { tSec: 60, cycle: 6, memoryMb: 180, handles: 1100, childCount: 5, logBytes: 0, dbBytes: 40960 },
    { tSec: 120, cycle: 12, memoryMb: 195, handles: 1150, childCount: 5, logBytes: 0, dbBytes: 45056 },
    { tSec: 180, cycle: 18, memoryMb: 202, handles: 1160, childCount: 5, logBytes: 0, dbBytes: 45056 },
    { tSec: 240, cycle: 24, memoryMb: 198, handles: 1140, childCount: 5, logBytes: 0, dbBytes: 45056 },
    { tSec: 300, cycle: 30, memoryMb: 205, handles: 1170, childCount: 5, logBytes: 0, dbBytes: 45056 },
    { tSec: 360, cycle: 36, memoryMb: 199, handles: 1155, childCount: 5, logBytes: 0, dbBytes: 45056 },
    { tSec: 420, cycle: 42, memoryMb: 204, handles: 1165, childCount: 5, logBytes: 0, dbBytes: 45056 },
    { tSec: 480, cycle: 48, memoryMb: 201, handles: 1150, childCount: 5, logBytes: 0, dbBytes: 45056 },
    { tSec: 540, cycle: 54, memoryMb: 206, handles: 1160, childCount: 5, logBytes: 0, dbBytes: 45056 }
  ];
  const ok = analyzeSamples(stable);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.reasons, []);

  // 메모리 지속 증가 (분당 +12MB)
  const memLeak = stable.map((s, i) => ({ ...s, memoryMb: 160 + i * 12 }));
  const rMem = analyzeSamples(memLeak);
  assert.equal(rMem.ok, false);
  assert.ok(rMem.reasons.some((r) => r.includes('메모리')));

  // 핸들 지속 증가 (분당 +80)
  const handleLeak = stable.map((s, i) => ({ ...s, handles: 1000 + i * 80 }));
  const rHandle = analyzeSamples(handleLeak);
  assert.equal(rHandle.ok, false);
  assert.ok(rHandle.reasons.some((r) => r.includes('핸들')));

  // 자식 프로세스 지속 증가
  const procLeak = stable.map((s, i) => ({ ...s, childCount: 4 + Math.floor(i / 2) }));
  const rProc = analyzeSamples(procLeak);
  assert.equal(rProc.ok, false);
  assert.ok(rProc.reasons.some((r) => r.includes('자식 프로세스')));

  // 로그 기록 지속 증가
  const logLeak = stable.map((s, i) => ({ ...s, logBytes: i * 25000 }));
  const rLog = analyzeSamples(logLeak);
  assert.equal(rLog.ok, false);
  assert.ok(rLog.reasons.some((r) => r.includes('기록')));

  // 종료 후 잔여 프로세스 감지
  const rLinger = analyzeSamples(stable, { lingeringProcs: 2 });
  assert.equal(rLinger.ok, false);
  assert.ok(rLinger.reasons.some((r) => r.includes('자식 프로세스 2개')));

  // 기울기 함수 확인
  assert.ok(Math.abs(linearSlopePerMin([{ tMin: 0, y: 10 }, { tMin: 1, y: 15 }, { tMin: 2, y: 20 }]) - 5) < 1e-6);
});
