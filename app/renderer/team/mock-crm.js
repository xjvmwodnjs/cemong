/* 브라우저 미리보기용 가짜 업무 시스템. 주소에 ?crm=on(바로 올림) hand(옮겨 적기) empty(올릴 것 없음)를 붙여 본다. 없으면 이어지지 않은 팀 */
(function (root) {
  'use strict';
  if (!root.cemong || root.cemong.crm) return;
  const how = new URLSearchParams(root.location?.search || '').get('crm');
  const NAME = '업무 시스템';
  const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
  let items = how === 'empty' || !how ? [] : [
    { key: 'project:p1', kind: 'project', label: '과제', op: 'update', title: '알파 수율 개선', from: '내 과제 기록', state: 'new', at: ago(1) },
    { key: 'voc:v1', kind: 'voc', label: 'VOC', op: 'create', title: '고객A 야간 재부팅 문의', from: '먹인 자료', state: 'new', at: ago(3) },
    { key: 'voc:v2', kind: 'voc', label: 'VOC', op: 'create', title: '고객B 측정값 차이', from: '팀 이슈', state: 'failed', error: '그쪽이 답하지 않았어.', at: ago(20) }];
  let done = how ? [{ n: 'd1', key: 'project:p0', kind: 'project', label: '과제', op: 'update', title: '베타 신뢰성 평가', at: ago(26), open: true, undo: true, changes: [{ key: 'stage', label: '단계', from: '준비', to: '진행' }] }] : [];
  let quiet = false;
  const row = (key, label, value, before = '', more = {}) => ({ key, label, value, text: value, before, changed: value !== before, need: false, options: null, long: false, day: false, ...more });
  const pick = (...list) => list.map((x) => ({ value: x, label: x })); // 진짜와 같은 모양
  const rows = {
    'project:p1': () => [row('name', '과제 이름', '알파 수율 개선', '알파 수율 개선'), row('stage', '단계', '진행', '준비', { options: pick('준비', '진행', '멈춤', '끝') }), row('due', '기한', '2027-02-26', '2027-01-29', { day: true }), row('next', '다음 할 일', '조건 B로 3로트 더 돌려 확인', '', { long: true })],
    'voc:v1': () => [row('title', '제목', '고객A 야간 재부팅 문의', '', { need: true }), row('customer', '고객', '고객A', '', { need: true }), row('severity', '중요도', '보통', '', { options: pick('높음', '보통', '낮음') }), row('product', '제품', '', '', { need: true }), row('body', '내용', '밤 11시 이후 장비가 두 번 다시 켜졌다고 함. 로그는 받았고 전원부를 먼저 확인하기로 함. [이름]에게 회신 예정.', '', { long: true })],
    'voc:v2': () => [row('title', '제목', '고객B 측정값 차이', '', { need: true }), row('customer', '고객', '고객B', '', { need: true }), row('body', '내용', '같은 시료인데 측정값이 2% 다르다고 함.', '', { long: true })]
  };
  const wait = (v) => new Promise((r) => setTimeout(() => r(v), 60));
  const drop = (key) => { items = items.filter((x) => x.key !== key); };
  root.cemong.crm = {
    status: () => wait({ ok: true, on: Boolean(how), name: NAME, site: 'x', kinds: [{ kind: 'project', label: '과제', direct: how !== 'hand' }, { kind: 'voc', label: 'VOC', direct: how !== 'hand' }], why: '', waiting: items.length, quiet }),
    list: () => wait({ ok: true, items, later: how ? 1 : 0, done }),
    view: (key) => { const item = items.find((x) => x.key === key); const list = (rows[key] || rows['voc:v2'])(); return wait({ ok: true, same: false, item: { ...item, error: item.error || '', unsure: false }, rows: list, note: key === 'project:p1' ? ['1/1 결정: 조건 B로 간다', '12/30 결과: 수율 92%'] : [], missing: list.filter((r) => r.need && !r.value).map((r) => r.key), found: key === 'voc:v2' ? [{ id: 'V-118', name: '고객B 측정값 문의', exact: false }] : [], trouble: '', direct: how !== 'hand', ready: how !== 'hand', why: '', open: '', base: 'b', name: NAME }); },
    edit: () => wait({ ok: true }),
    send: ({ key, values }) => { if (how === 'hand') return wait({ ok: true, copy: Object.entries(values).map(([k, v]) => `${k}: ${v}`).join('\n') }); if ('product' in values && !values.product) return wait({ ok: false, error: '꼭 적어야 하는 칸이 비었어: 제품', missing: ['product'] }); const x = items.find((i) => i.key === key); drop(key); done = [{ ...x, n: key, at: ago(0), undo: x.op === 'update', open: true, changes: [] }, ...done]; return wait({ ok: true, verified: true }); },
    byHand: ({ key }) => { drop(key); return wait({ ok: true }); }, add: ({ kind }) => { items = [{ key: `${kind}:new`, kind, label: kind === 'voc' ? 'VOC' : '과제', op: 'create', title: '새로 적기', from: '직접 적기', state: 'new', at: ago(0) }, ...items]; return wait({ ok: true, key: `${kind}:new` }); },
    link: () => wait({ ok: true, link: how ? { on: true, name: NAME, linked: false, open: '', waiting: false } : null }),
    later: (key) => { drop(key); return wait({ ok: true }); }, skip: (key) => { drop(key); return wait({ ok: true }); }, back: () => wait({ ok: false, error: '미리보기에서는 되돌릴 수 없어.' }),
    quiet: (on) => { quiet = on; return wait({ ok: true, quiet }); }, open: () => wait({ ok: true }), type: () => wait({ ok: true })
  };
})(typeof window !== 'undefined' ? window : globalThis);
