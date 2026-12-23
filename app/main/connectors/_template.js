'use strict';

// 파일을 복사해 밑줄 없는 이름으로 저장하면 연결 목록에 등록된다.
module.exports = {
  id: 'example',
  label: '연결 예시',
  description: '사용자가 직접 넣은 자료를 읽어.',

  // 사용자가 이 연결을 명시적으로 설정했을 때만 켠다.
  isConfigured(config) {
    return config?.example?.enabled === true;
  },

  // 사내 메일 API나 봇 연결은 설계 계약에서 허용하는 입력과 네트워크 범위를 먼저 확인한다.
  async poll({ config, store, feeder, signal }) {
    const result = { added: [], skipped: 0, errors: [] };
    if (signal?.aborted) return result;

    // config에서 읽기 범위를 확인하고, 허용된 입력만 feeder에 넘긴다.
    // feeder.addText({ text, title, source, kind: 'mail' }) 결과가 ok이면 다음 단계로 간다.
    // duplicate이면 skipped를 늘리고, 새 자료면 feed를 added에 넣는다.
    // 여러 건을 처리할 때는 각 건 앞에서 signal을 확인하고 확인 지점을 store.kv에 저장한다.
    // 화면에 표시할 errors에는 해결 방법을 담고, 주소나 본문은 넣지 않는다.
    return result;
  },
};
