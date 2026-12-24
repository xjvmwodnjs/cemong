/* 브라우저 미리보기용 모의 "사내 연결 · 진단" API. 진짜 앱(preload)에서는 mock-api가 아니므로 아무 것도 하지 않는다. */
(function (root) {
  'use strict';

  const mock = root.CEmongMock;
  if (!mock || !root.cemong) return;

  const emit = mock.emit;
  const clone = mock.clone;

  const FILE = 'C:\\Users\\연습\\AppData\\Roaming\\CEmong\\connections.json';

  // 데모용 연결 상태. 실제 백엔드(formatListItem)와 같은 모양으로 맞춘다.
  const minutesAgo = (m) => new Date(Date.now() - m * 60000).toISOString();
  const ssoTools = {
    sso_wiki: [
      { name: 'wiki_search', label: 'wiki_search', description: '사내 위키 문서를 검색한다', risk: 'read', classified: true },
      { name: 'wiki_edit', label: 'wiki_edit', description: '사내 위키 문서를 수정한다', risk: 'write', classified: true }
    ],
    sso_docs: [
      { name: 'docs_search', label: 'docs_search', description: '사내 기술 문서를 찾는다', risk: 'read', classified: true },
      { name: 'docs_publish', label: 'docs_publish', description: '문서를 팀 공간에 게시한다', risk: 'external', classified: false }
    ]
  };
  const ssoAuthOrigin = { sso_wiki: 'https://sso.example.internal' };
  const ssoConsented = new Set();

  let items = [
    {
      id: 'sso_wiki', label: '사내 위키 (회사 계정)', kind: 'mcp', source: 'team',
      target: 'sso-wiki.example.internal', enabled: true,
      needsSecret: false, hasSecret: false, secrets: [],
      login: { needed: true, signedIn: false, busy: false },
      status: 'login',
      error: '로그인이 필요해. 연결 카드에서 "로그인"을 눌러 줘.',
      note: '',
      lastTest: null,
      tools: []
    },
    {
      id: 'sso_docs', label: '사내 문서고 (회사 계정)', kind: 'mcp', source: 'team',
      target: 'docs.example.internal', enabled: true,
      needsSecret: false, hasSecret: false, secrets: [],
      login: { needed: false, signedIn: true, busy: false },
      status: 'ok', error: '', note: '',
      lastTest: { ok: true, message: '연결됐어.', at: minutesAgo(2) },
      tools: clone(ssoTools.sso_docs)
    },
    {
      id: 'wiki', label: '사내 위키', kind: 'mcp', source: 'team',
      target: 'mcp.example.internal', enabled: true,
      needsSecret: false, hasSecret: false, secrets: [],
      status: 'ok', error: '',
      note: '형식이 낯선 도구 1개를 건너뛰었어: broken_schema_tool',
      lastTest: { ok: true, message: '연결됐어.', at: minutesAgo(3) },
      tools: [
        { name: 'search', label: 'search', description: '위키 문서를 찾는다', risk: 'read', classified: true },
        { name: 'create_page', label: 'create_page', description: '새 문서를 만든다', risk: 'write', classified: true },
        { name: 'delete_page', label: 'delete_page', description: '문서를 지운다', risk: 'off', classified: true },
        { name: 'upload_file', label: 'upload_file', description: '문서에 파일을 올린다', risk: 'external', classified: false }
      ]
    },
    {
      id: 'issue', label: '사내 이슈 시스템', kind: 'api', source: 'team',
      target: 'issue.example.internal', enabled: true,
      needsSecret: true, hasSecret: false,
      secrets: [
        { name: 'Authorization', label: 'Authorization (Bearer)', set: true },
        { name: 'X-Tenant-Key', label: 'X-Tenant-Key', set: false }
      ],
      status: 'error',
      error: '설정에서 이 연결의 키를 넣어줘.',
      note: '',
      lastTest: { ok: false, message: '인증이나 권한을 확인해 줘.', at: minutesAgo(8) },
      tools: [
        { name: 'search', label: 'search', description: '이슈를 검색한다', risk: 'read', classified: true },
        { name: 'comment', label: 'comment', description: '이슈에 댓글을 단다', risk: 'external', classified: true }
      ]
    },
    {
      id: 'local1', label: '내 PC 도구', kind: 'mcp', source: 'mine',
      target: '"C:\\tools\\server.exe" "--stdio"', enabled: false,
      needsSecret: true, hasSecret: false,
      secrets: [
        { name: 'API_TOKEN', label: 'API_TOKEN', set: false }
      ],
      status: 'off', error: '', note: '', lastTest: null,
      tools: [
        { name: 'run_report', label: 'run_report', description: '보고서를 만든다', risk: 'write', classified: true }
      ]
    }
  ];
  let errors = ['개인 connections.json · mcp[2] (local2) · url/command — 주소와 실행 명령 중 하나만 넣어줘'];
  // 이슈 데모: Authorization을 새로 저장하기 전까지 연결 확인이 401로 실패하는 흐름을 보여 준다.
  let issueKeyFresh = false;

  function find(id) { return items.find((c) => c.id === id); }
  function changed() { emit('data:changed', { kind: 'connections' }); }

  function findBy(id) {
    const item = find(id);
    if (!item) return { ok: false, error: '그 연결을 못 찾았어. "다시 읽기"를 눌러줘.' };
    return { ok: true, item: item };
  }

  function syncSecretFlags(item) {
    const list = Array.isArray(item.secrets) ? item.secrets : [];
    item.needsSecret = list.length > 0;
    item.hasSecret = item.needsSecret ? list.every((s) => s.set) : false;
    const missing = list.filter((s) => !s.set);
    if (!item.enabled) {
      item.status = 'off';
      item.error = '';
    } else if (missing.length > 0) {
      item.status = 'error';
      item.error = missing.length > 1
        ? '설정에서 이 연결의 비밀값을 넣어줘 (' + missing.map((s) => s.label).join(', ') + ').'
        : '설정에서 이 연결의 키를 넣어줘.';
    } else if (item.login && !item.login.signedIn) {
      item.status = 'login';
      item.error = '로그인이 필요해. 연결 카드에서 "로그인"을 눌러 줘.';
    } else {
      item.status = 'ok';
      item.error = '';
    }
  }

  // 데모라서 진짜로 연결하진 않는다. 상황에 맞는 결과만 흉내 낸다.
  function tryConnect(item) {
    if (!item.enabled) return { ok: false, error: '먼저 연결을 켜고 키를 확인해 줘.' };
    if (item.needsSecret && !item.hasSecret) return { ok: false, error: '먼저 연결을 켜고 키를 확인해 줘.' };
    if (item.login && !item.login.signedIn) return { ok: false, error: '로그인이 필요해. 연결 카드에서 "로그인"을 눌러 줘.' };
    if (item.id === 'issue' && !issueKeyFresh) return { ok: false, error: '인증이나 권한을 확인해 줘.' };
    return { ok: true, toolCount: item.tools.length };
  }

  // 자동으로 가져오기 예시: 켤 수 있는 것 하나, 팀 정책이 막은 것 하나
  const syncs = [
    { id: 'mail', label: '받은 메일', kindLabel: '메일', everyMin: 10, enabled: false, allowed: true, lastAt: '', note: '' },
    { id: 'chat', label: '메신저 대화', kindLabel: '메신저', everyMin: 10, enabled: false, allowed: false, lastAt: '', note: '메신저는 팀 정책에서 허용해야 켤 수 있어.' },
  ];

  root.cemong.connections = {
    syncList: async () => ({ ok: true, items: clone(syncs), errors: [] }),
    setSync: async (id, on) => {
      const item = syncs.find((s) => s.id === id);
      if (!item) return { ok: false, error: '그런 수집은 없어.' };
      if (on && !item.allowed) return { ok: false, error: item.note };
      item.enabled = Boolean(on);
      return { ok: true };
    },
    list: async () => ({ ok: true, items: clone(items), errors: clone(errors), file: FILE }),
    setEnabled: async (id, on) => {
      const r = findBy(id);
      if (!r.ok) return r;
      const item = r.item;
      item.enabled = Boolean(on);
      if (!item.enabled) {
        item.lastTest = null;
        item.note = '';
      }
      syncSecretFlags(item);
      changed();
      return { ok: true, message: item.enabled ? '연결을 켰어.' : '연결을 껐어.', toolCount: item.tools.length };
    },
    setSecret: async (id, value, name) => {
      const r = findBy(id);
      if (!r.ok) return r;
      const item = r.item;
      const list = Array.isArray(item.secrets) ? item.secrets : [];
      if (!list.length) return { ok: false, error: '연결과 키 형식을 확인해 줘.' };
      const has = Boolean(value && String(value).trim());
      const cleanName = typeof name === 'string' ? name.trim() : '';
      let targets;
      if (cleanName) {
        const found = list.find((s) => s.name === cleanName || s.name.toLowerCase() === cleanName.toLowerCase());
        if (!found) return { ok: false, error: '그 비밀값 이름을 찾지 못했어.' };
        targets = [found];
      } else if (list.length === 1) {
        targets = [list[0]];
      } else if (!has) {
        targets = list;
      } else {
        return { ok: false, error: '어느 비밀값인지 이름을 함께 지정해 줘.' };
      }
      for (const slot of targets) slot.set = has;
      if (item.id === 'issue' && targets.some((s) => s.name === 'Authorization')) issueKeyFresh = has;
      item.lastTest = null;
      syncSecretFlags(item);
      changed();
      return { ok: true, message: has ? '키를 저장했어.' : '키를 지웠어.', toolCount: item.tools.length };
    },
    login: async (id, confirm) => {
      const r = findBy(id);
      if (!r.ok) return r;
      const item = r.item;
      if (!item.login) return { ok: false, error: '로그인으로 쓰는 연결이 아니야.' };
      if (!item.enabled) return { ok: false, error: '먼저 연결을 켜 줘.' };
      const authOrigin = ssoAuthOrigin[item.id];
      if (authOrigin && !ssoConsented.has(item.id)) {
        const host = new URL(authOrigin).host;
        if (confirm !== authOrigin && confirm !== host) {
          return {
            ok: false, needsConsent: true, host: host, origin: authOrigin,
            error: '로그인은 다른 주소(' + authOrigin + ')에서 해. 주소를 확인하고 계속해 줘.'
          };
        }
        ssoConsented.add(item.id);
      }
      item.login = { needed: false, signedIn: true, busy: false };
      if (ssoTools[item.id]) item.tools = clone(ssoTools[item.id]);
      item.lastTest = { ok: true, message: '연결됐어.', at: new Date().toISOString() };
      syncSecretFlags(item);
      changed();
      return { ok: true, message: '로그인했어! 이제 이 연결을 쓸 수 있어.' };
    },
    logout: async (id) => {
      const r = findBy(id);
      if (!r.ok) return r;
      const item = r.item;
      if (!item.login) return { ok: false, error: '로그인으로 쓰는 연결이 아니야.' };
      ssoConsented.delete(item.id);
      item.login = { needed: true, signedIn: false, busy: false };
      item.tools = [];
      item.lastTest = null;
      item.note = '';
      syncSecretFlags(item);
      changed();
      return { ok: true, message: '로그아웃했어. 다시 쓰려면 로그인해 줘.' };
    },
    test: async (id) => {
      const r = findBy(id);
      if (!r.ok) return r;
      const item = r.item;
      const res = tryConnect(item);
      const at = new Date().toISOString();
      if (res.ok) {
        const msg = '연결됐어.';
        if (item.enabled) { item.status = 'ok'; item.error = ''; }
        item.lastTest = { ok: true, message: msg, at: at };
        changed();
        return { ok: true, message: msg, toolCount: res.toolCount };
      }
      if (item.enabled && !(item.login && !item.login.signedIn)) { item.status = 'error'; item.error = res.error; }
      item.lastTest = { ok: false, message: res.error, at: at };
      changed();
      return { ok: false, error: res.error };
    },
    openFile: async () => ({ ok: true, path: FILE }),
    reload: async () => { changed(); return { ok: true }; }
  };

  // 진단 결과도 미리보기용 가상 값. AI를 부르지 않는 그림만 보여 준다.
  const diagItems = () => ([
    { id: 'app', label: '앱 버전', status: 'ok', detail: 'CE몽 0.6.0 · Electron 45.8.2', fix: '' },
    { id: 'data', label: '데이터 폴더', status: 'ok', detail: '쓰기 가능하고 남은 공간도 충분해', fix: '' },
    { id: 'settings', label: '설정 파일', status: 'ok', detail: '읽기·저장 모두 잘 돼', fix: '' },
    { id: 'policy', label: '팀 정책 파일', status: 'ok', detail: 'policy.json을 읽었어', fix: '' },
    { id: 'opencode', label: 'OpenCode', status: 'warn', detail: 'v2.2.7을 찾았는데 로그인이 풀린 것 같아', fix: 'OpenCode를 한 번 직접 열어서 로그인해줘.' },
    { id: 'model', label: '고른 모델', status: 'fail', detail: '아직 모델을 고르지 않았어', fix: '설정의 "사내 AI"에서 모델을 골라줘.' },
    { id: 'tools', label: '도구 서버', status: 'ok', detail: '127.0.0.1 응답 정상', fix: '' },
    { id: 'team', label: '팀 공유 폴더', status: 'skip', detail: '팀 폴더를 지정하지 않았어', fix: '쓸 거면 설정의 "팀 공유 폴더"에서 골라줘.' },
    { id: 'connections', label: '외부 연결', status: 'warn', detail: '회사 계정 로그인이 필요한 연결이 1개 있어(사내 위키 (회사 계정)).', fix: '설정 화면의 사내 연결에서 해당 연결의 "로그인"을 눌러 줘.' }
  ]);

  root.cemong.app.diagnose = async () => {
    const list = diagItems();
    const text = ['CE몽 진단 결과 (미리보기)'].concat(list.map((it) => {
      if (it.status === 'ok') return '- ' + it.label + ': 정상';
      if (it.status === 'skip') return '- ' + it.label + ': 건너뜀';
      return '- ' + it.label + ': ' + (it.status === 'warn' ? '주의' : '문제') + ' — ' + it.detail + (it.fix ? ' / 해 보기: ' + it.fix : '');
    })).join('\n');
    return { ok: true, items: list, text: text };
  };
  root.cemong.app.openLogs = async () => ({ ok: true, path: 'C:\\Users\\연습\\AppData\\Roaming\\CEmong\\logs' });
})(window);
