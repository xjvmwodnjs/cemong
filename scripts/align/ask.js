'use strict';
// 아직 비어 있는 칸을 담당자별로 모아, 그대로 보낼 수 있는 글로 만든다. 사내 값은 넣지 않는다.
const { SECTIONS } = require('./fields');

const LINK_ASK = [
  ['API 문서', '그 API의 Swagger나 OpenAPI 문서를 JSON 파일로 받을 수 있나요? (MCP라면 주소)'],
  ['로그인', '로그인은 어떻게 하나요? (PC의 Windows 로그인 그대로 / 발급받은 키 / 회사 로그인 창이면 client ID와 scope / 아이디와 비밀값으로 토큰을 받는 방식이면 토큰 주소와 scope)'],
  ['', '개인 PC에서 도는 프로그램이 본인 권한으로 불러도 되나요? 1분에 몇 번까지 되나요?']
];
const SELF = ['쓰는 사람', '시험하는 사람']; // 남에게 보낼 글이 아니라 우리가 직접 볼 것
const skipped = (v, place) => { const [name, key] = place.split('/'); const s = v[name] || {}; return key ? !s[key] || (key === '화면 대신 하기' && s[key] !== '대신 누르기') : !Object.keys(s).length || s.방식 === '안 씀'; };

function questions(sheet) {
  const v = sheet?.values || {};
  const by = new Map();
  const add = (who, q) => { if (!by.has(who)) by.set(who, []); by.get(who).push(q); };
  for (const s of SECTIONS) {
    const own = v[s.name] || {};
    if (s.connection || s.database) {
      if (own.방식 === '안 씀') continue;
      const started = Object.keys(own).length > 0;
      if (!started) add(s.who, s.q);
      if (s.database) { if (!own.서버 && !own.파일) add(s.who, 'DB의 종류와 서버, 데이터베이스 이름, 로그인 방식은 무엇인가요?'); continue; }
      if (s.llm) {
        if (!own.주소) add(s.who, '주소와 모델 이름, 1분에 부를 수 있는 횟수(한 사람 기준인지, 모두 합친 것인지)는 무엇인가요?');
        if (!own['이미지 모델']) add(s.who, '그림을 보는 모델이 따로 있나요, 아니면 같은 모델이 그림도 보나요? 모델 이름과, 그림을 보내는 요청 예시(JSON) 하나를 알려 주세요.');
        if (!own.로그인) add(s.who, '로그인은 어떻게 하나요? (Windows 로그인 / 발급받은 키와 헤더 이름 / 토큰을 받아 쓰면 토큰 주소와 scope). 늘 함께 보내야 하는 헤더가 있나요?');
        continue;
      }
      if (s.ledger) { if (!own.주소) add(s.who, '함께 드리는 과제 저장 서버(server 폴더, docs/SERVER.md)를 올릴 곳과 주소, 로그인 방식을 알려 주세요.'); continue; }
      for (const [key, q] of LINK_ASK) {
        if (key === 'API 문서' ? own['API 문서'] || (own.방식 && own.방식 !== 'API') : key ? own[key] : started) continue;
        add(s.who, key === '로그인' && own['API 문서'] ? '이 API에 들어갈 때 쓰는 키나 로그인 등록은 어떻게 받나요?' : q);
      }
      continue;
    }
    for (const f of s.fields) {
      if (!f.q || own[f.key] !== undefined) continue;
      // 붙이지 않을 시스템의 허락까지 미리 묻지 않는다.
      if (typeof f.needs === 'function' ? !f.needs(v) : f.needs && skipped(v, f.needs)) continue;
      add(f.who || s.who, f.q);
    }
  }
  return by;
}

function letters(sheet) {
  const by = questions(sheet);
  if (!by.size) return '';
  const out = ['담당자에게 물어볼 것', '아래 글을 담당자별로 잘라 보내고, 답을 맞춤표에 옮겨 적어요. 비밀번호나 키는 메일이나 메신저로 받지 않아요.', ''];
  const mine = SELF.flatMap((who) => by.get(who) || []);
  if (mine.length) out.push('──────── 우리가 직접 볼 것 ────────', ...mine.map((q, i) => `${i + 1}. ${q}`), '');
  for (const [who, list] of by) {
    if (SELF.includes(who)) continue;
    out.push(`──────── ${who} ────────`, '안녕하세요. 저희 팀이 각자 PC에서 쓰는 업무 도우미(CE몽)를 사내 환경에 맞추고 있어 여쭙니다.', '이 프로그램은 쓰는 사람의 권한으로만 읽고, 밖으로 보내거나 바꾸는 일은 그때마다 사람이 승인합니다. 개인정보는 모으지 않습니다.', '');
    [...new Set(list)].forEach((q, i) => out.push(`${i + 1}. ${q}`));
    out.push('', '비밀번호나 키는 답장에 적지 말아 주세요. 필요하면 받는 방법만 알려 주시면 됩니다. 감사합니다.', '');
  }
  return out.join('\r\n');
}
module.exports = { questions, letters };
