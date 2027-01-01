/* 브라우저 미리보기용 모의 "비서 기능" API. 진짜 앱(preload)에서는 mock-api가 아니므로 아무것도 하지 않는다. */
(function (root) {
  'use strict';

  const mock = root.CEmongMock;
  if (!mock || !root.cemong) return;

  const peersOff = new URLSearchParams(root.location?.search || '').get('peers') === 'off';
  root.cemong.peers ||= {
    status: async () => ({ ok: true, off: peersOff, waiting: peersOff ? 0 : 1, fresh: peersOff ? 0 : 1 }),
    open: async () => {
      root.open(`../team/index.html?peers=${peersOff ? 'off' : 'on'}&show=peers`, '_blank', 'noopener');
      return { ok: true };
    }
  };

  const emit = mock.emit;
  const clone = mock.clone;
  const ago = (m) => new Date(Date.now() - m * 60000).toISOString();

  let aiUsed = 6;
  let routineOn = { r1: true, r2: true, r3: false };

  const features = [
    { id: 'routines', label: '예약 비서', about: '정해 둔 시각에 스스로 찾아보고 정리해서 알려줘.', enabled: true, needs: [], usesAi: true, tools: ['예약 만들기', '예약 보기', '예약 바꾸기'], asks: ['평일 아침 9시마다 급한 일을 정리해 줘', '어떤 일을 예약해 뒀어?'], menu: true },
    { id: 'weekly-note', label: '주간 보고 정리', about: '이번 주 할 일과 팀 이슈를 보고용 문장으로 깔끔하게 묶어 줘.', enabled: true, needs: ['todo', 'team'], usesAi: true, tools: ['주간 요약'] },
    { id: 'focus-tip', label: '집중 리듬 도우미', about: '방해가 적은 시간대를 골라 가볍게 집중 제안을 띄워 줘.', enabled: true, needs: [], usesAi: false, tools: [] },
    { id: 'customer-watch', label: '고객 회신 챙기기', about: '하루 넘게 답장 초안이 없는 고객 문의를 한눈에 보여 줘.', enabled: true, needs: ['feed'], usesAi: false, tools: [] },
    { id: 'clip-tidy', label: '복사한 글 정리', about: '복사한 긴 메모를 항목별로 깔끔하게 정리할 수 있게 준비해 줘.', enabled: true, needs: ['clipboard'], usesAi: true, tools: [] },
    // 회사에서 만들어 넣은 기능의 보기. 내용만 돌려주면 모양은 화면이 고른다(shared/blocks.js).
    { id: 'supply', label: '비품 신청', about: '필요한 비품을 신청하고 어디까지 왔는지 보여 줘.', enabled: true, needs: [], usesAi: false, tools: ['신청 현황 보기'], asks: ['내가 신청한 비품 어디까지 왔어?', '복사용지 신청해 줘'], menu: true, site: true },
    { id: 'window-brief', label: '열린 창 한눈에', about: '열어 둔 문서나 메일 창 핵심을 짧게 짚어 줘.', enabled: false, needs: ['window'], usesAi: true, tools: [] }
  ];

  const errors = [
    { id: 'broken-sample', reason: "rules.morning: at은 '09:00', days는 'weekday', 'daily', [1, 3] 중 하나야." }
  ];

  let news = [
    {
      id: 'news-1', feature: 'routines', label: '예약 비서',
      text: '아침 메일에서 고객A 급한 문의 1건을 찾았어.',
      card: {
        title: '아침 메일 급한 건 정리',
        text: '고객A 펌웨어 v2.4 재부팅 문의가 목요일 오전까지 회신 필요해.',
        items: [
          { text: '고객A 펌웨어 v2.4 야간 재부팅 로그 도착', sub: '오전 08:42 · 메일 폴더', tone: 'warn', buttons: [] },
          { text: '고객B 정기점검 체크리스트 확인 완료', sub: '어제 · 할 일', tone: 'good', buttons: [] }
        ],
        copy: '고객A 펌웨어 v2.4 재부팅 문의 회신 필요 (목요일 오전까지)',
        note: '오늘 오전 9:00에 찾아봤어.',
        buttons: [
          { id: 'ask', label: '더 물어볼래', value: '고객A 펌웨어 v2.4 재부팅 문의를 더 자세히 정리해 줘' },
          { id: 'dismiss', label: '지우기', value: '' }
        ]
      },
      at: ago(15), seen: false
    },
    {
      id: 'news-2', feature: 'weekly-note', label: '주간 보고 정리',
      text: '지난주 팀 공유 이슈 3건을 한눈에 정리해 뒀어.',
      card: {
        title: '지난주 팀 공유 요약',
        text: '완료 2건, 진행 중 1건이 있어.',
        items: [{ text: '고객B 2호기 온도 센서 보정 완료', sub: '팀 공유 보드', tone: 'good', buttons: [] }],
        note: '어제 오후 5:30에 정리했어.',
        buttons: [{ id: 'dismiss', label: '지우기', value: '' }]
      },
      at: ago(1120), seen: true
    }
  ];

  function getSettings() {
    return (typeof mock.getSettings === 'function' && mock.getSettings()) || { capabilities: { features: true }, features: { aiPerDay: 30 } };
  }

  function missingCaps(f) {
    const caps = getSettings().capabilities || {};
    return f.needs.filter((k) => caps[k] !== true);
  }

  function isWorking(f) {
    const caps = getSettings().capabilities || {};
    return caps.features !== false && f.enabled && missingCaps(f).length === 0;
  }

  function buildCards() {
    const active = (id) => {
      const f = features.find((x) => x.id === id);
      return Boolean(f && isWorking(f));
    };
    const out = [];
    if (active('routines')) {
      out.push({
        feature: 'routines', id: 'routines', order: 10, title: '예약 비서', text: '',
        items: [
          { text: '아침 메일 급한 건 정리', sub: '평일 09:00 · ' + (routineOn.r1 ? '켜짐' : '쉬는 중'), tone: routineOn.r1 ? 'good' : '', buttons: [{ id: 'run', label: '지금', value: 'r1' }, { id: 'toggle', label: routineOn.r1 ? '끄기' : '켜기', value: 'r1' }] },
          { text: '고객A 야간 로그 점검', sub: '오늘 14:00 · 확인 필요', tone: 'warn', buttons: [{ id: 'run', label: '지금', value: 'r2' }, { id: 'toggle', label: routineOn.r2 ? '끄기' : '켜기', value: 'r2' }] },
          { text: '금요일 주간 이슈 요약', sub: '매주 금 17:00 · ' + (routineOn.r3 ? '켜짐' : '쉬는 중'), tone: routineOn.r3 ? 'good' : '', buttons: [{ id: 'toggle', label: routineOn.r3 ? '끄기' : '켜기', value: 'r3' }] }
        ],
        buttons: [], note: '정해진 시각에 먼저 찾아서 알려줄게.', copy: ''
      });
    }
    if (active('weekly-note')) {
      out.push({
        feature: 'weekly-note', id: 'weekly-note', order: 20, title: '주간 보고 초안',
        text: '이번 주 고객A·고객B 주요 진행 사항을 세 줄로 묶어 뒀어.\n복사해서 메일이나 보고서에 바로 붙여 넣을 수 있어.',
        items: [],
        buttons: [{ id: 'refresh', label: '다시 정리', value: 'weekly' }],
        note: '오늘 오전 8:50에 정리했어.',
        copy: '[주간 업무 요약]\n1. 고객A: 펌웨어 v2.4 재부팅 로그 분석 진행 중 (목요일 오전 회신 예정)\n2. 고객B: 2호기 온도 센서 보정 완료, 다음 점검 시 예비 케이블 지참\n3. 팀 공유: 주간 안건 정리 완료'
      });
    }
    if (active('focus-tip')) {
      out.push({
        feature: 'focus-tip', id: 'focus-tip', order: 30, title: '오후 집중 한마디',
        text: '오전보다 오후 2~4시에 메일이 덜 들어와.\n중요한 분석 일은 이때 25분 집중으로 묶어 해보면 훨씬 가벼워.',
        items: [], buttons: [], note: '최근 3일 패턴을 보고 적었어.', copy: ''
      });
    }
    if (active('customer-watch')) {
      out.push({
        feature: 'customer-watch', id: 'customer-watch', order: 40, title: '고객A 회신 챙기기',
        text: '어제 받은 고객A 문의 메일에 아직 회신 초안이 없어. 지금 바로 도와줄까?',
        items: [],
        buttons: [
          { id: 'draft', label: '답장 초안 만들기', value: 'custA' },
          { id: 'ask', label: '대화창에서 묻기', value: '고객A 펌웨어 v2.4 재부팅 메일 회신 초안 같이 써줘' },
          { id: 'snooze', label: '내일 다시 알려줘', value: 'custA' }
        ],
        note: '버튼을 누를 때만 움직여.', copy: ''
      });
    }
    if (active('supply')) out.push({ feature: 'supply', id: 'supply', order: 50, title: '비품 신청', text: '', items: [], buttons: [], note: '', copy: '', blocks: supplyBlocks() });
    return out;
  }

  const orders = [['복사용지', 5, '접수'], ['봉투', 20, '확인 중'], ['라벨지', 2, '완료'], ['건전지', 12, '확인 중'], ['멀티탭', 1, '완료'], ['장갑', 30, '접수'], ['청소포', 3, '완료']].map(([title, count, status], i) => ({ id: 'o' + i, title, count, status, date: new Date(Date.now() - i * 86400000).toISOString().slice(0, 10) }));
  const supplyBlocks = () => [
    { type: 'rows', title: '신청 현황', rows: clone(orders), columns: [{ key: 'title', label: '품목' }, { key: 'count', label: '수량' }, { key: 'status', label: '상태' }, { key: 'date', label: '신청한 날' }], group: '', as: '', rowButtons: [{ id: 'cancel', label: '거두기', value: 'id' }], total: orders.length },
    { type: 'form', ask: '새로 신청하기', fields: [{ id: 'title', label: '품목', kind: 'text', value: '', options: [], required: true, hint: '예: 복사용지' }, { id: 'count', label: '수량', kind: 'number', value: 1, options: [], required: true, hint: '' }, { id: 'urgent', label: '급한 신청', kind: 'yesno', value: false, options: [], required: false, hint: '' }], button: { id: 'order', label: '신청' } }
  ];

  function listResult() {
    const cap = Number((getSettings().features && getSettings().features.aiPerDay) ?? 30);
    return {
      ok: true,
      items: features.map((f) => ({
        id: f.id, label: f.label, about: f.about, enabled: f.enabled,
        working: isWorking(f), needs: missingCaps(f), usesAi: f.usesAi, tools: clone(f.tools),
        asks: f.asks || [], menu: f.menu === true, hasCards: ['routines', 'weekly-note', 'focus-tip', 'customer-watch', 'supply'].includes(f.id), site: f.site === true
      })),
      errors: clone(errors),
      aiLeft: Math.max(0, cap - aiUsed)
    };
  }

  root.cemong.features = {
    list: async () => listResult(),
    setEnabled: async (id, value) => {
      const f = features.find((x) => x.id === id);
      if (!f) return { ok: false, error: '그런 기능은 없어.' };
      f.enabled = Boolean(value);
      emit('data:changed', { kind: 'features' });
      return listResult();
    },
    cards: async () => ({ ok: true, items: clone(buildCards()) }),
    news: async () => ({ ok: true, items: clone(news) }),
    seen: async (id) => {
      const n = news.find((x) => x.id === id);
      if (n && !n.seen) {
        n.seen = true;
        emit('data:changed', { kind: 'features' });
      }
      return { ok: true };
    },
    press: async ({ feature, button, value, news: newsId }) => {
      if (button === 'dismiss') {
        if (newsId) news = news.filter((x) => x.id !== newsId);
        emit('data:changed', { kind: 'features' });
        return { ok: true, text: '', card: null };
      }
      if (button === 'ask') {
        emit('chat:prefill', { text: String(value || ''), autoSend: true });
        return { ok: true, text: '', card: null };
      }
      if (button === 'toggle' && Object.prototype.hasOwnProperty.call(routineOn, value)) {
        routineOn[value] = !routineOn[value];
        emit('data:changed', { kind: 'features' });
        return { ok: true, text: routineOn[value] ? '다시 챙길게!' : '쉬게 해뒀어.', card: null };
      }
      if (button === 'cancel' || button === 'order') {
        const at = orders.findIndex((o) => o.id === value);
        if (button === 'cancel' && at >= 0) orders.splice(at, 1);
        if (button === 'order') orders.unshift({ id: 'o' + Date.now(), title: String(value.title), count: Number(value.count), status: '접수', date: new Date().toISOString().slice(0, 10) });
        emit('data:changed', { kind: 'features' });
        return { ok: true, text: button === 'order' ? '신청해 뒀어!' : '거뒀어.', card: null };
      }
      if (button === 'snooze') {
        return { ok: true, text: '내일 오전에 다시 챙겨 줄게.', card: null };
      }
      await new Promise((r) => setTimeout(r, 400));
      aiUsed += 1;
      if (button === 'draft' || button === 'run' || button === 'refresh') {
        const card = {
          title: feature === 'customer-watch' ? '고객A 회신 초안' : '방금 정리한 결과',
          text: '안녕하세요, 고객A 담당자님.\n전달해 주신 펌웨어 v2.4 야간 재부팅 로그를 확인 중이며 목요일 오전 전까지 회신드리겠습니다.',
          items: [{ text: '확인 완료: 야간 배치 직후 02:10 구간 로그', sub: '방금 확인', tone: 'good', buttons: [] }],
          buttons: [{ id: 'ask', label: '대화창에서 다듬기', value: '방금 만든 고객A 회신 초안을 더 공손하게 다듬어 줘' }],
          note: '미리보기에서 만든 결과야.',
          copy: '안녕하세요, 고객A 담당자님.\n전달해 주신 펌웨어 v2.4 야간 재부팅 로그를 확인 중이며 목요일 오전 전까지 회신드리겠습니다.'
        };
        return { ok: true, text: '', card: card };
      }
      return { ok: false, error: '지금은 쓸 수 없는 버튼이야. 기능이 켜져 있는지 봐줘.' };
    }
  };
})(window);
