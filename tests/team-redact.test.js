'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { redact, redactIssue } = require('../app/main/team/redact');

// 다양한 개인정보와 자격 정보의 형태를 합성 예시로 확인한다.
test('민감한 연락처, 숫자, 비밀번호, 토큰, 주소를 가린다', () => {
  const examples = [
    '010-0000-0000', '02-000-0000', '(02) 000-0000', '+82 31 000 0000', '+82-10-0000-0000',
    'sample@example.test', '000101-3000000', '4111-1111-1111-1111',
    'Bearer demo.token.value', 'sk-example_123', 'key=demo-value', '비밀번호: "예시 값"',
    '192.168.0.7', 'fd00::7', 'https://llm.example.internal/a?b=c', 'host.example.local',
    'host.example.corp', 'http://192.0.2.1/test', 'http://[2001:db8::1]/'
  ];
  const { text, hits } = redact(examples.join(' | '));
  for (const example of examples) assert.equal(text.includes(example), false, example);
  assert.equal(hits.reduce((sum, hit) => sum + hit.count, 0), examples.length);
  assert.deepEqual(redact(text), { text, hits: [] });
});

// 날짜, 수치, 버전과 로트 식별자는 그대로 남겨야 한다.
test('일반 업무 표기와 체크섬이 틀린 번호는 오탐하지 않는다', () => {
  const text = '2026-12-23 / 1.2.3 / 3.5% / AB12345.1 / AB01012341234.1 / 4111-1111-1111-1112 / https://example.test/local / bearer of good news / SK-2026 / key=2026-12-23';
  assert.deepEqual(redact(text), { text, hits: [] });
});

// 사용자 규칙 오류는 건너뛰고 편집 가능한 필드의 가림 결과만 합산한다.
test('사용자 정규식과 이력, 태그를 처리하며 원본을 변경하지 않는다', () => {
  const input = {
    id: 'SAMPLE-1', authorId: 'sample-2', title: 'SAMPLE-2',
    history: [{ at: '2026-12-23T00:00:00Z', text: 'SAMPLE-3' }],
    tags: ['SAMPLE-4'], due: '2026-12-23', project: 'https://llm.example.internal/'
  };
  const result = redactIssue(input, {
    extraPatterns: [{ type: '무시', pattern: '[' }, { type: '예시', pattern: 'SAMPLE-\\d+' }]
  });
  assert.deepEqual(result.issue, {
    ...input, title: '[예시]', project: '[내부 주소]',
    history: [{ ...input.history[0], text: '[예시]' }], tags: ['[예시]']
  });
  assert.equal(input.tags[0], 'SAMPLE-4');
  assert.equal(result.hits.find(({ type }) => type === '예시').count, 3);
});
