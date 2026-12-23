'use strict';
// 클립보드, 지금 보고 있는 창, PC 조작. 화면을 통째로 찍지 않고 허락받은 순간의 글자만 읽는다.
const { canOpen } = require('../../computer/modes');
const quote = (title, text) => `<자료 제목="${String(title).replace(/["<>]/g, ' ')}">\n${text.replace(/<\/?자료/g, '(자료')}\n</자료>`;

module.exports = [
  {
    name: 'clipboard_read', label: '복사한 글 읽기', risk: 'sensitive', capability: 'clipboard',
    description: '사용자가 방금 복사한 글을 읽는다. 사용자가 "복사한 거"를 말할 때만 쓴다.',
    parameters: { type: 'object', properties: {} },
    preview: () => ({ title: '방금 복사한 글을 봐도 될까?', body: '클립보드에 있는 글만 읽어. 저장하지는 않아.', confirmLabel: '봐도 돼' }),
    async run(_a, { clipboard }) {
      const text = clipboard.readText().slice(0, 10000);
      return text ? { ok: true, verified: true, summary: '복사한 글을 읽었어.', data: quote('클립보드', text) } : { ok: false, verified: false, summary: '복사된 글이 없어.' };
    }
  },
  {
    name: 'draft_copy', label: '초안 복사', risk: 'write', capability: 'clipboard',
    description: '완성한 글(메일 초안 등)을 클립보드에 넣어 사용자가 붙여넣게 한다. 직접 발송하지 않는다.',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    preview: (a) => ({ title: '이 글을 복사해 둘게', body: a.text, confirmLabel: '복사해 줘' }),
    async run(args, { clipboard }) {
      clipboard.writeText(args.text);
      const same = clipboard.readText().replace(/\r\n/g, '\n') === args.text.replace(/\r\n/g, '\n');
      return { ok: same, verified: same, summary: same ? '복사해 뒀어. 붙여넣기만 하면 돼!' : '복사가 잘 안 됐어.' };
    }
  },
  {
    name: 'window_read', label: '지금 창 글자 읽기', risk: 'sensitive', capability: 'window',
    description: '사용자가 지금 보고 있는 창 하나의 글자를 읽는다. "이 화면", "지금 보는 거"라고 할 때만 쓴다.',
    parameters: { type: 'object', properties: {} },
    preview: () => ({ title: '지금 보고 있는 창을 읽어도 될까?', body: '맨 앞 창 하나의 글자만 읽어. 화면을 찍거나 계속 지켜보지는 않아.', confirmLabel: '읽어도 돼' }),
    async run(_a, { computer }) {
      const r = await computer.readActiveWindow();
      if (!r?.text) return { ok: false, verified: false, summary: r?.error || r?.reason || '이 창의 글자는 못 읽겠어. 복사해서 나한테 붙여넣어 줘!' };
      return { ok: true, verified: true, summary: `${r.title} 창을 읽었어.`, data: quote(r.title, r.text) };
    }
  },
  {
    name: 'windows_list', label: '열린 창 보기', risk: 'read', capability: 'window',
    description: '열려 있는 창의 제목 목록을 본다.',
    parameters: { type: 'object', properties: {} },
    async run(_a, { computer }) {
      const list = await computer.listWindows();
      return Array.isArray(list) ? { ok: true, verified: true, summary: `창 ${list.length}개가 열려 있어.`, data: list } : { ok: false, verified: false, summary: list?.error || list?.reason || '창 목록을 못 봤어.' };
    }
  },
  {
    name: 'computer_action', label: 'PC 도와주기', risk: 'control', capability: 'computer',
    description: 'PC를 한 동작씩 조작한다(앱 열기, 클릭, 글자 입력, 단축키). 좌표는 주 화면 기준 0~1000. 메일 발송이나 결재 버튼은 누르지 말고 사용자가 직접 누르게 안내한다.',
    parameters: {
      type: 'object', required: ['action', 'why'],
      properties: {
        action: { type: 'string', enum: ['move', 'click', 'double_click', 'right_click', 'drag', 'scroll', 'type', 'key', 'wait', 'launch'] },
        x: { type: 'number' }, y: { type: 'number' }, from_x: { type: 'number' }, from_y: { type: 'number' }, to_x: { type: 'number' }, to_y: { type: 'number' },
        text: { type: 'string' }, keys: { type: 'array', items: { type: 'string' } }, dx: { type: 'number' }, dy: { type: 'number' },
        target: { type: 'string', description: 'launch할 앱 이름 또는 URL' }, ms: { type: 'number' },
        expectWindow: { type: 'string', description: '동작할 창의 제목' }, why: { type: 'string', description: '왜 필요한지 한 문장' }
      }
    },
    async preview(a, { computer, getConfig }) {
      const { why, action, ...rest } = a;
      const cfg = getConfig().computer;
      if (action === 'launch' && !canOpen(a.target, cfg.urlHosts)) throw new Error('열어도 되는 주소 목록에 없는 주소다. 사용자에게 주소를 알려주고 직접 열게 할 것.');
      // 제목이 같은 다른 창에 입력되지 않게, 승인할 때 본 창의 번호를 묶어 둔다.
      let handle = null;
      if (a.expectWindow && ['background', 'drive'].includes(cfg.mode)) {
        const same = (await computer.listWindows()).filter((w) => w.title === a.expectWindow);
        if (same.length !== 1) throw new Error(same.length ? '같은 제목의 창이 여러 개라 고를 수 없다. 사용자에게 하나만 남겨 달라고 할 것.' : 'expectWindow와 제목이 똑같은 창이 없다. windows_list로 확인할 것.');
        handle = same[0].handle;
      }
      return { title: 'PC를 이렇게 움직여도 될까?', body: [computer.describe({ type: action, ...rest }), a.expectWindow && `창: ${a.expectWindow}`, a.text && `입력할 글:\n${a.text}`, `이유: ${why}`].filter(Boolean).join('\n'), confirmLabel: '한 번만 해줘', bind: { handle } };
    },
    async run(args, { computer, approved, signal }) {
      const { why, action, ...rest } = args;
      // 어느 창인지 모르고 입력하면 엉뚱한 곳에 써질 수 있다.
      if (!['launch', 'wait', 'move'].includes(action) && !args.expectWindow) return { ok: false, verified: false, summary: 'expectWindow에 대상 창 제목이 필요해. windows_list로 먼저 확인할 것.' };
      return computer.perform({ type: action, ...rest }, { signal, handle: approved?.handle ?? null });
    }
  }
];
