/* 브라우저 미리보기용 모의 "사내 연결 · 진단" API. 진짜 앱(preload)에서는 mock-api가 아니므로 아무 것도 하지 않는다. */
(function (root) {
  'use strict';

  const mock = root.CEmongMock;
  if (!mock || !root.cemong) return;

  const emit = mock.emit;
  const clone = mock.clone;

  const FILE = 'C:\\Users\\연습\\AppData\\Roaming\\CEmong\\connections.json';

  // 데모용 연결 상태. 실제 파일 모양은 connections.example.json을 본다.
  let items = [
    {
      id: 'wiki', label: '사내 위키', kind: 'mcp', source: 'team',
      target: 'https://mcp.example.internal/mcp', enabled: true,
      needsSecret: false, hasSecret: false, status: 'ok', error: '',
      tools: [
        { name: 'search', label: '검색', description: '위키 문서를 찾는다', risk: 'read', classified: true },
        { name: 'create_page', label: '문서 만들기', description: '새 문서를 만든다', risk: 'write', classified: true },
        { name: 'delete_page', label: '문서 지우기', description: '문서를 지운다', risk: 'off', classified: true },
        { name: 'upload_file', label: '파일 올리기', description: '문서에 파일을 올린다', risk: 'external', classified: false }
      ]
    },
    {
      id: 'issue', label: '사내 이슈 시스템', kind: 'api', source: 'team',
      target: 'https://issue.example.internal/api/v1', enabled: true,
      needsSecret: true, hasSecret: true, status: 'error',
      error: '키가 만료된 것 같아(401). 비밀 칸에 새 키를 넣어줘.',
      tools: [
        { name: 'search', label: '이슈 검색', description: '이슈를 검색한다', risk: 'read', classified: true },
        { name: 'comment', label: '댓글 달기', description: '이슈에 댓글을 단다', risk: 'external', classified: true }
      ]
    },
    {
      id: 'local1', label: '내 PC 도구', kind: 'mcp', source: 'mine',
      target: 'C:\\tools\\server.exe --stdio', enabled: false,
      needsSecret: true, hasSecret: false, status: 'off', error: '',
      tools: [
        { name: 'run_report', label: '보고서 실행', description: '보고서를 만든다', risk: 'write', classified: true }
      ]
    }
  ];
  let errors = ['local2: "url"이나 "command" 중 하나는 필요해. 연결 파일에서 그 항목을 고쳐줘.'];
  // 이슈 데모: 새 키를 저장하기 전까지 연결 확인이 계속 실패하는 흐름을 보여 준다.
  let issueKeyFresh = false;

  function find(id) { return items.find((c) => c.id === id); }
  function changed() { emit('data:changed', { kind: 'connections' }); }

  function findBy(id) {
    const item = find(id);
    if (!item) return { ok: false, error: '그 연결을 못 찾았어. "다시 읽기"를 눌러줘.' };
    return { ok: true, item: item };
  }

  // 데모라서 진짜로 연결하진 않는다. 상황에 맞는 결과만 흉내 낸다.
  function tryConnect(item) {
    if (item.needsSecret && !item.hasSecret) return { ok: false, error: '비밀값이 없어서 못 연결했어. 먼저 비밀 칸에 넣어줘.' };
    if (item.id === 'issue' && !issueKeyFresh) return { ok: false, error: '키가 거절됐어(401). 새 키를 비밀 칸에 다시 넣어줘.' };
    return { ok: true, toolCount: item.tools.length };
  }

  root.cemong.connections = {
    list: async () => ({ ok: true, items: clone(items), errors: clone(errors), file: FILE }),
    setEnabled: async (id, on) => {
      const r = findBy(id);
      if (!r.ok) return r;
      const item = r.item;
      item.enabled = Boolean(on);
      if (!item.enabled) {
        item.status = 'off';
        item.error = '';
      } else if (item.needsSecret && !item.hasSecret) {
        item.status = 'error';
        item.error = '비밀값이 필요해! 아래 비밀 칸에 넣어줘.';
      } else {
        item.status = 'ok';
        item.error = '';
      }
      changed();
      return { ok: true };
    },
    setSecret: async (id, value) => {
      const r = findBy(id);
      if (!r.ok) return r;
      const item = r.item;
      const has = Boolean(value && String(value).trim());
      item.hasSecret = has;
      if (item.id === 'issue') issueKeyFresh = has;
      if (has) {
        item.error = '';
        if (item.enabled) item.status = 'ok';
      } else if (item.enabled) {
        item.status = 'error';
        item.error = '비밀값이 필요해! 아래 비밀 칸에 넣어줘.';
      }
      changed();
      return { ok: true };
    },
    test: async (id) => {
      const r = findBy(id);
      if (!r.ok) return r;
      const item = r.item;
      const res = tryConnect(item);
      if (res.ok) {
        if (item.enabled) { item.status = 'ok'; item.error = ''; }
        changed();
        return { ok: true, message: '연결 잘 됐어! 도구 ' + res.toolCount + '개가 준비됐어.', toolCount: res.toolCount };
      }
      if (item.enabled) { item.status = 'error'; item.error = res.error; }
      changed();
      return { ok: false, error: res.error };
    },
    openFile: async () => ({ ok: true, path: FILE }),
    reload: async () => { changed(); return { ok: true }; }
  };

  // 진단 결과도 미리보기용 가상 값. AI를 부르지 않는 그림만 보여 준다.
  const diagItems = () => ([
    { id: 'app', label: '앱 버전', status: 'ok', detail: 'CE몽 0.2.0 · Electron 45.8.2', fix: '' },
    { id: 'data', label: '데이터 폴더', status: 'ok', detail: '쓰기 가능하고 남은 공간도 충분해', fix: '' },
    { id: 'settings', label: '설정 파일', status: 'ok', detail: '읽기·저장 모두 잘 돼', fix: '' },
    { id: 'policy', label: '팀 정책 파일', status: 'ok', detail: 'policy.json을 읽었어', fix: '' },
    { id: 'opencode', label: 'OpenCode', status: 'warn', detail: 'v2.2.7을 찾았는데 로그인이 풀린 것 같아', fix: 'OpenCode를 한 번 직접 열어서 로그인해줘.' },
    { id: 'model', label: '고른 모델', status: 'fail', detail: '아직 모델을 고르지 않았어', fix: '설정의 "사내 AI"에서 모델을 골라줘.' },
    { id: 'tools', label: '도구 서버', status: 'ok', detail: '127.0.0.1 응답 정상', fix: '' },
    { id: 'team', label: '팀 공유 폴더', status: 'skip', detail: '팀 폴더를 지정하지 않았어', fix: '쓸 거면 설정의 "팀 공유 폴더"에서 골라줘.' },
    { id: 'connections', label: '사내 연결', status: 'warn', detail: '3개 중 1개에 비밀값이 없어', fix: '설정의 "사내 연결"에서 비밀 칸을 채워줘.' }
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
