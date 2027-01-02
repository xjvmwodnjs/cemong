'use strict';
// 맡은 폴더에서 일하는 도구. 사내 OpenCode의 읽기·찾기·고치기·명령 실행과 같은 일을, CE몽의 승인 카드와 가림 장치를 지나 한다. 경계는 folder/place.js, 약속은 docs/FOLDER.md.
const path = require('node:path');
const { isGuarded } = require('../../folder/place');
const refuse = (summary) => ({ ok: false, verified: false, summary });
const stop = (error) => { throw Object.assign(new Error(error), { friendly: true }); };
const base = { capability: 'folder', inPc: true, repeat: true };
// 사용자가 이번에 직접 한 말에서 시작한 일에서만 폴더를 만진다. 예약한 일이나 남의 말로 시작한 대화에서는 읽지도 않는다.
const ready = (ctx) => Boolean(ctx.folder?.active() && ctx.asked && !ctx.unattended);
const why = (ctx) => (ctx.folder && (!ctx.asked || ctx.unattended) ? '사용자가 직접 시킨 일이 아니라 맡은 폴더를 볼 수 없어.' : ctx.folder?.NONE || '폴더를 맡을 수 없어.');
const quote = (title, text) => `<자료 제목="${String(title).replace(/["<>]/g, ' ')}">\n${text.replace(/<\/?자료/g, '(자료')}\n</자료>`; // 파일과 명령 결과는 남의 글이다. 적힌 지시를 따르지 않게 자료로 싼다
const reading = { ...base, risk: 'read', pose: 'search' };
const from = { type: 'string', description: '맡은 폴더에서부터의 경로. 예: src/main.py' };
function namedBy(asked, given) {
  const label = path.basename(given.trim().replace(/^["']|["']$/g, '')).replace(/\s+폴더$/, '');
  if (!label) return false;
  const name = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^\\p{L}\\p{N}_])${name}(?=(?:을|를|에|에서|의|로|으로)?(?:$|[^\\p{L}\\p{N}_]))`, 'iu').test(asked);
}

// 고치기 하나의 앞뒤. 카드에서 본 계획(bind)이 있으면 그것을, 묻지 않고 하는 때면 지금 만든 계획을 쓴다.
function changing({ name, label, description, parameters, plan, title }) {
  const make = async (args, ctx) => { if (!ready(ctx)) stop(why(ctx)); const p = await plan(ctx.folder.files, args); return p.ok ? p : stop(p.error); };
  return {
    ...base, name, label, description, parameters, risk: 'write', brief: description.split('. ')[0],
    granted: (args, ctx) => ready(ctx) && ctx.folder.trust() && !isGuarded(String(args.path)),
    async preview(args, ctx) {
      const offerFor = ctx.folder?.offerFor(); // 파일을 읽는 사이에 폴더를 바꾸면 이 카드로는 묻지 않기를 켤 수 없다
      const p = await make(args, ctx);
      return { title: title(p), look: 'code', body: `${ctx.folder.sealed() ? '⚠ 앞에서 문서 보안이 걸린 파일을 읽었어. 그 내용이 들어 있으면 보안이 없는 파일로 저장돼.\n\n' : ''}${p.hidden ? '⚠ 눈에 안 보이는 글자가 새로 들어가. 보이는 것과 다르게 돌 수 있어.\n\n' : ''}${p.more ? `⚠ 너무 길어서 뒤의 ${p.more}줄은 여기에 안 보여.\n\n` : ''}${p.cut ? `⚠ 긴 줄 ${p.cut}개는 바뀐 곳이 여기에 다 안 보여.\n\n` : ''}${p.body}`, confirmLabel: p.fresh ? '만들어 줘' : '고쳐 줘', bind: { file: p.file, hash: p.hash, wasHash: p.wasHash }, must: p.guarded || ctx.folder.mustAsk(), ...(p.guarded ? {} : { offer: 'folder', offerFor }) };
    },
    async run(args, ctx) {
      const { folder, approved } = ctx; const p = await make(args, ctx);
      if (approved ? approved.file !== p.file || approved.hash !== p.hash || approved.wasHash !== p.wasHash : p.guarded || !folder.trust()) return refuse(approved ? '승인한 뒤에 파일이 바뀌어서 멈췄어. 다시 할 것.' : p.hidden ? '눈에 안 보이는 글자가 새로 들어가는 고치기라 묻지 않고는 하지 않아. 그 글자를 빼고 다시 할 것.' : '이 파일은 저절로 실행되거나 다른 AI가 지시로 읽는 것이라 묻지 않고는 고치지 않아. 사용자에게 카드의 "다시 묻기"를 눌러 달라고 할 것.');
      const step = folder.files.stepOf(p); const r = await folder.files.apply(p);
      if (r.ok) { if (approved && !ctx.free) folder.allowSealed(); folder.used(); folder.remember(step); if (!approved || ctx.free) folder.quiet.push(p.rel); }
      return r;
    }
  };
}

module.exports = [
  {
    ...base, name: 'folder_open', label: '맡을 폴더 고르기', risk: 'personal',
    description: '내 PC에서 일할 폴더를 맡는다. 사용자가 폴더 이름이나 위치를 말하면 path에 적는다. 설정에서 허락한 폴더는 바로 맡고, 그 밖에는 고르는 창을 연다.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: '사용자가 말한 폴더 이름이나 전체 위치' } } },
    async run(args, ctx) {
      const { folder, signal } = ctx;
      if (!folder || !ctx.asked || ctx.unattended) return refuse(folder ? why(ctx) : '폴더를 맡을 수 없어.');
      if (!args.path && folder.active()) return { ok: true, verified: true, summary: `이미 "${folder.status().name}" 폴더를 맡고 있어.` };
      const named = args.path && (!ctx.tainted || namedBy(ctx.asked, args.path));
      const matches = named ? await folder.reach.find(args.path) : [];
      signal.throwIfAborted();
      if (matches.length > 1) {
        return { ...refuse('같은 이름의 폴더가 여러 곳에 있어. 어느 곳인지 물어볼 것.'), data: matches };
      }
      const [dir] = matches;
      let r;
      if (dir && (await folder.reach.may(dir)).ok) r = await folder.openAt(dir, false, signal);
      else r = await folder.pick(undefined, dir, signal);
      signal.throwIfAborted();
      const about = r.ok ? await folder.context() : null;
      return r.ok ? { ok: true, verified: true, outside: true, summary: `"${r.name}" 폴더를 맡았어. 이어서 부탁받은 일을 할 것.`, data: about?.full } : refuse(r.canceled ? '사용자가 폴더를 고르지 않았어. 다시 띄우지 말고 그렇게 말할 것.' : r.error);
    }
  },
  {
    ...reading, name: 'folder_find', label: '폴더에서 찾기',
    description: '맡은 폴더에서 파일을 이름(name, *.py 같은 모양도 됨)이나 파일 속 글자(text)로 찾는다. 둘 다 비우면 그 자리의 목록을 준다.',
    parameters: { type: 'object', properties: { name: { type: 'string', description: '파일 이름의 일부나 *.py' }, text: { type: 'string', description: '파일 속에서 찾을 글자 그대로' }, where: { type: 'string', description: '이 안에서만 찾을 아래 폴더' } } },
    run: (args, ctx) => (ready(ctx) ? ctx.folder.files.find(args, ctx.signal) : refuse(why(ctx)))
  },
  {
    ...reading, name: 'folder_read', label: '폴더의 파일 읽기',
    description: '맡은 폴더의 파일을 읽는다. 코드와 글 파일, 문서(워드·엑셀·파워포인트·한글·PDF·메일)와 그 밖의 거의 모든 형식. 길면 from 줄부터 이어 읽는다.',
    parameters: { type: 'object', properties: { path: from, from: { type: 'integer', description: '이 줄부터(처음은 1)' } }, required: ['path'] },
    async run(args, ctx) {
      if (!ready(ctx)) return refuse(why(ctx));
      const r = await ctx.folder.files.read(args, ctx.signal);
      if (r.sealed) ctx.folder.sawSealed();
      return r.ok && r.data?.text !== undefined ? { ...r, data: { ...r.data, text: quote(r.data.path, r.data.text) } } : r;
    }
  },
  changing({
    name: 'folder_edit', label: '파일 고치기', title: (p) => `${p.rel} 고쳐도 될까?`,
    description: '맡은 폴더에 있는 파일의 일부를 바꾼다. old에는 folder_read로 본 글을 빈칸과 줄바꿈까지 똑같이, 한 곳만 맞게 적는다. 지우려면 new를 빈 글로 둔다.',
    parameters: { type: 'object', properties: { path: from, edits: { type: 'array', items: { type: 'object', properties: { old: { type: 'string' }, new: { type: 'string' }, all: { type: 'boolean', description: '맞는 곳을 모두 바꾸려면 true' } }, required: ['old'] } } }, required: ['path', 'edits'] },
    plan: (files, args) => files.planEdit(args)
  }),
  changing({
    name: 'folder_write', label: '파일 만들기', title: (p) => (p.fresh ? `${p.rel} 새로 만들까?` : `${p.rel} 통째로 바꿔도 될까?`),
    description: '맡은 폴더에 새 글 파일(코드, 문서, 스크립트)을 만들거나 통째로 바꾼다. 있는 파일의 일부만 바꿀 때는 folder_edit을 쓴다.',
    parameters: { type: 'object', properties: { path: from, content: { type: 'string', description: '파일에 들어갈 글 전체' } }, required: ['path', 'content'] },
    plan: (files, args) => files.planWrite(args)
  }),
  {
    ...base, name: 'folder_move', label: '파일 옮기기·버리기', risk: 'write',
    description: '맡은 폴더 안에서 파일이나 폴더의 이름을 바꾸거나 옮긴다. to를 비우면 휴지통으로 보낸다.',
    parameters: { type: 'object', properties: { path: from, to: { type: 'string', description: '옮길 자리. 비우면 휴지통' } }, required: ['path'] },
    async preview(args, ctx) {
      if (!ready(ctx)) stop(why(ctx));
      const p = await ctx.folder.files.planMove(args);
      if (!p.ok) stop(p.error);
      return { title: p.act === 'trash' ? '휴지통으로 보낼까?' : '이렇게 옮길까?', body: p.body, confirmLabel: p.act === 'trash' ? '휴지통으로' : '옮겨 줘', bind: p, must: p.act === 'trash' || ctx.folder.mustAsk() || [args.path, args.to].some((f) => isGuarded(String(f))) };
    },
    async run(_args, ctx) { const { folder, approved } = ctx; return approved && ready(ctx) ? folder.files.applyMove(approved) : refuse('승인한 것이 없어.'); }
  },
  {
    ...base, name: 'folder_run', label: '명령 돌리기', risk: 'control',
    description: '맡은 폴더에서 명령을 하나 돌리고 결과를 본다. 시험, 빌드, git, 파이썬 스크립트 등. 매번 사용자가 승인한다. 이 폴더의 배치 파일은 .\\이름.cmd로 적는다. 답을 기다리는 명령은 쓰지 않는다.',
    parameters: { type: 'object', properties: { command: { type: 'string', description: '돌릴 명령 그대로' }, why: { type: 'string', description: '무엇을 하려는지 한 줄' }, shell: { type: 'string', enum: ['cmd', 'powershell'], description: '기본은 cmd' }, minutes: { type: 'integer', description: '기다릴 시간(분), 1~10. 기본 2' } }, required: ['command'] },
    async preview(args, ctx) {
      const { folder } = ctx;
      if (!ready(ctx)) stop(why(ctx));
      const error = await folder.runError();
      if (error) stop(error);
      const shell = args.shell || (folder.network() ? 'powershell' : 'cmd'); const command = folder.seal.show(args.command);
      const mask = folder.seal.lost(command);
      if (mask) stop(`${mask}은 가려진 값이라 명령에 쓸 수 없어.`);
      if (shell === 'cmd' && folder.network()) stop('네트워크 주소의 폴더에서는 cmd를 쓸 수 없어. shell을 powershell로 할 것.');
      const r = folder.review(command, shell);
      if (r.refuse) stop(r.refuse);
      const must = r.warns.length > 0; // 지우기, 밖과 주고받기, 폴더 밖 건드리기. 묻는 정도를 낮춰도 카드를 띄운다
      const quiet = [...new Set(folder.quiet)];
      if (quiet.length) r.warns.unshift(`묻지 않고 고친 파일이 ${quiet.length}개 있어: ${quiet.slice(-6).join(', ')}${quiet.length > 6 ? ' 등' : ''}. 이 명령이 그 파일을 돌릴 수 있어.`);
      // 한 번 알린 파일도 잊지 않는다. 이 명령에 이름이 나오면 다시 ⚠로, 아니면 맨 아래에 적는다.
      const old = [...folder.told].filter((f) => !quiet.includes(f)); const named = old.filter((f) => command.toLowerCase().includes(path.posix.basename(f).toLowerCase()));
      if (named.length) r.warns.unshift(`이 명령에 나오는 파일 가운데 묻지 않고 고친 것이 있어: ${named.slice(-6).join(', ')}.`);
      const past = old.length > named.length ? `\n앞서 묻지 않고 고친 파일: ${old.filter((f) => !named.includes(f)).slice(-6).join(', ')}${old.length - named.length > 6 ? ' 등' : ''}` : '';
      return { title: '이 명령을 돌려도 될까?', must, look: 'code', confirmLabel: '돌려 줘', body: `${r.warns.length ? `${r.warns.map((w) => `⚠ ${w}`).join('\n')}\n\n` : ''}${command}\n\n폴더: ${folder.root()}\n프로그램: ${shell === 'powershell' ? 'PowerShell' : '명령 프롬프트(cmd)'}${past}${args.why ? `\nCE몽의 설명: ${args.why.replace(/\s+/g, ' ').slice(0, 200)}` : ''}`, bind: { command, shell, root: folder.root(), quiet: folder.quiet.length } };
    },
    async run(args, ctx) {
      const { folder, approved, signal } = ctx;
      if (!approved || !ready(ctx) || folder.root() !== approved.root) return refuse('승인한 뒤에 맡은 폴더가 바뀌어서 멈췄어.');
      if (folder.quiet.length !== approved.quiet) return refuse('카드를 보는 사이에 파일을 더 고쳐서 멈췄어. 고치기를 다 끝낸 뒤에 다시 할 것.');
      const r = await folder.run({ command: approved.command, shell: approved.shell, signal, timeoutMs: Math.min(10, Math.max(1, args.minutes || 2)) * 60000 });
      signal.throwIfAborted();
      if (r.error) return refuse(r.error);
      folder.used();
      if (r.stopped) return refuse('사용자가 폴더를 그만 맡겨서 명령을 멈췄어.');
      if (r.started) { folder.quiet.forEach((f) => folder.told.add(f)); folder.quiet.length = 0; }
      if (!r.started) return refuse('명령을 시작하지 못했어. 폴더가 옮겨졌거나, 회사 보안 프로그램이 막았을 수 있어.');
      const good = r.code === 0 && !r.late;
      return { ok: good, verified: good, outside: true, summary: r.late ? `시간이 다 돼서 멈췄어(${r.seconds}초).` : `끝났어. 결과 번호 ${r.code}, ${r.seconds}초.${r.code ? ' 0이 아니면 보통 실패한 것이다.' : ''}${r.left ? ' 명령이 띄운 프로그램이 뒤에서 계속 돌고 있어. CE몽이 끄지 않으니 사용자에게 알릴 것.' : ''}`, data: { output: quote('명령 결과', folder.seal.hide(r.text) || '(나온 글 없음)') } };
    }
  }
];
