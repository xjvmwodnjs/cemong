'use strict';
// 로그인 적는 창 띄우기. AI가 로그인에 대해 할 수 있는 일은 이것 하나다. 아이디도 비밀번호도 AI에게 오지 않는다(logins/desk.js, docs/LOGIN.md).
const KINDS = ['company', 'portal', 'site'];

module.exports = [
  {
    name: 'login_save', label: '로그인 적는 창 띄우기', risk: 'read', capability: 'web', inPc: true, view: false, brief: '아이디와 비밀번호를 기억해 둘 작은 창을 띄운다. 값은 사용자가 거기 직접 적는다.',
    description: '사용자가 사이트나 사내 계정의 로그인을 기억해 달라고 하거나, 비밀번호가 바뀌었다고 할 때 작은 창을 띄운다. 사용자가 그 창에 직접 적고, 너는 아이디도 비밀번호도 볼 수 없다. 대화로 비밀번호를 묻지 말 것. web_open을 하다가 로그인이 필요하면 저절로 안내되므로 그때는 부르지 않는다.',
    parameters: { type: 'object', required: ['kind'], properties: {
      kind: { type: 'string', enum: KINDS, description: 'company 사내 계정(SSO), portal 사내 포털, site 그 밖의 사이트 하나' },
      to: { type: 'string', maxLength: 2000, description: 'site일 때 그 사이트의 주소나 아는 이름' }
    } },
    async run({ kind, to }, ctx) {
      if (ctx.unattended) return { ok: false, verified: false, summary: '사용자가 자리에 없을 때는 띄우지 않는다. 비밀번호를 새로 적어야 한다고 결과에 적을 것.' };
      let origin = ''; if (to) { try { origin = new URL(ctx.web.resolve(to, { said: ctx.asked }).url).origin; } catch { origin = ''; } }
      const r = ctx.web.logins.keep({ kind, origin }); if (!r.ok) return { ok: false, verified: false, summary: r.error };
      return { ok: true, verified: true, summary: '사용자 화면에 적는 창을 띄웠다. 거기 한 번만 적으면 다음부터 알아서 로그인한다고 짧게 말하고 답을 마칠 것.' };
    }
  }
];
