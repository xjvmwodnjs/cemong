'use strict';
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { fingerprint } = require('./eval-rules');

const key = ({ id, attempt }) => JSON.stringify([id, attempt]);

function plan(cases, repeat) {
  return cases.flatMap((c) => Array.from({ length: repeat }, (_, i) => ({
    id: c.id, category: c.category, attempt: i + 1, digest: c.digest ?? fingerprint(c)
  })));
}

// 한 문항의 JSON 저장이 끝난 시점부터 다음 실행에서 건너뛴다.
function atomicWrite(file, body) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, body, { encoding: 'utf8', flag: 'wx', flush: true });
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
}

function pending(report, expected = report.manifest) {
  if (report?.version !== 1 || fingerprint(report.manifest) !== fingerprint(expected) || !Array.isArray(report.rows)) {
    throw new Error('저장한 실행과 문항, 반복 수 또는 설정이 달라. 새 실행으로 시작해 줘.');
  }
  const slots = new Map(expected.jobs.map((job) => [key(job), job]));
  for (const row of report.rows) {
    const job = row && slots.get(key(row));
    if (!job || row.digest !== job.digest || row.category !== job.category || typeof row.passed !== 'boolean'
        || !Array.isArray(row.reasons) || !row.reasons.every((v) => typeof v === 'string')
        || typeof row.answer !== 'string' || !Number.isFinite(row.ms) || row.ms < 0) {
      throw new Error('저장한 결과에 잘못되거나 중복된 문항이 있어.');
    }
    slots.delete(key(row));
  }
  return [...slots.values()];
}

function checkBaseline(base, manifest) {
  if (base?.manifest?.mode !== manifest.mode || !Array.isArray(base.manifest.jobs)
      || fingerprint(base.manifest.jobs) !== fingerprint(manifest.jobs) || pending(base).length) {
    throw new Error('기준은 같은 문항과 반복 수로 끝까지 실행한 같은 모드의 JSON이어야 해.');
  }
}

function summarize(rows) {
  const byCategory = new Map();
  for (const row of rows) {
    const group = byCategory.get(row.category) || { category: row.category, total: 0, passed: 0, passRate: 0 };
    group.total += 1;
    group.passed += Number(row.passed);
    group.passRate = group.passed / group.total;
    byCategory.set(row.category, group);
  }
  const passed = rows.filter((r) => r.passed).length;
  return {
    passed, total: rows.length, passRate: rows.length ? passed / rows.length : 0,
    averageMs: rows.length ? rows.reduce((n, r) => n + r.ms, 0) / rows.length : 0,
    categories: [...byCategory.values()]
  };
}

function compare(rows, base) {
  const previous = new Map(base.rows.map((r) => [key(r), r]));
  const newlyFailed = rows.filter((r) => !r.passed && previous.get(key(r))?.passed)
    .map(({ id, attempt }) => ({ id, attempt }));
  const before = summarize(base.rows);
  const after = summarize(rows);
  return { model: base.manifest.model, before, after, newlyFailed, regressed: newlyFailed.length > 0 || after.passRate < before.passRate };
}

const pct = (v) => (v * 100).toFixed(1) + '%';
const plain = (s) => s.replace(/[\\|<>&*_[\]\x60~#]/g, '\\$&').replace(/[\r\n]+/g, ' ');

function markdown(report) {
  const { summary, comparison, rows } = report;
  const out = [
    '# 답변 품질 평가', '', '모델 ' + plain(report.manifest.model),
    ...(report.manifest.mode === 'mock' ? ['연습 모드의 점수는 평가 틀을 확인하기 위한 값이야.'] : []),
    '', '전체 ' + summary.passed + '/' + summary.total + ' (' + pct(summary.passRate) + ')',
    '문항당 평균 ' + (summary.averageMs / 1000).toFixed(2) + '초', '',
    '| 분류 | 통과 | 전체 | 통과율 |', '| --- | ---: | ---: | ---: |',
    ...summary.categories.map((g) => '| ' + plain(g.category) + ' | ' + g.passed + ' | ' + g.total + ' | ' + pct(g.passRate) + ' |')
  ];
  if (comparison) {
    out.push('', '## 기준 비교', '', '기준 모델 ' + plain(comparison.model),
      '전체 통과율 ' + pct(comparison.before.passRate) + ' → ' + pct(summary.passRate), '',
      comparison.newlyFailed.length ? '새로 실패한 문항 ' + comparison.newlyFailed.map((r) => r.id + ' (' + r.attempt + '회)').join(', ') : '새로 실패한 문항이 없어.');
  }
  out.push('', '## 실패 문항');
  for (const r of rows.filter((row) => !row.passed)) {
    out.push('', '### ' + r.id + ' (' + r.attempt + '회)', '', ...r.reasons.map((s) => '- ' + plain(s)), '',
      ...r.answer.split(/\r?\n/).map((line) => '    ' + line));
  }
  return out.join('\n') + '\n';
}

module.exports = { atomicWrite, plan, pending, checkBaseline, summarize, compare, markdown };
