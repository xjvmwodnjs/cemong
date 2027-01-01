'use strict';

const { createTurn } = require('./turn');
const { calculate } = require('./instant/arithmetic');
const { voiceOf, phrase } = require('../care/voices');
const site = require('../site');
const { lineFor } = require('../computer/command');
const { dayPattern, dateTimePattern, parseDay, parseDue, shiftDay, midnight, serialDay, dateLabel, timeLabel, dueArg } = require('./instant/dates');

const SPOKEN = { hello: 'hello', thanks: 'thanks', night: 'sleep' }; // 부탁의 종류 → voices.js의 문구
const put = '할\\s*일(?:로|에)?\\s*(?:(?:추가|등록)(?:해\\s*(?:줘|주세요))?|넣어\\s*(?:줘|주세요))';
const deadline = new RegExp('^(' + dateTimePattern + ')까지\\s+(.+)\\s+' + put + '$');
const reminder = new RegExp('^(' + dateTimePattern + ')(?:에)?\\s+(.+?)\\s+(?:알려\\s*(?:줘|주세요)|알림\\s*(?:설정|등록)(?:해\\s*(?:줘|주세요))?)$');
const until = new RegExp('^(' + dayPattern + ')까지\\s*며칠\\s*남았(?:어|나요|어요)$');
const add = new RegExp('^(.+?)\\s+' + put + '$');
const addFirst = /^할\s*일\s*(?:추가|등록)\s*[:：]\s*(.+)$/;

function todoTitle(raw) {
  const title = raw.trim().replace(/하라고$/, '').trim();
  // 두 가지 부탁이나 인용이 섞였으면 뜻을 넘겨짚지 않는다.
  if (!/^[가-힣a-z0-9][가-힣a-z0-9 ._-]{0,59}$/i.test(title)) return null;
  if (/(?:알려|말해|보여|써\s*줘|해\s*줘|해\s*주세요|하라고|그리고|추가하고|초안|답장|인용|번역|대신|말고|따로|인지|어떻게|하는 법)/.test(title)) return null;
  // 되풀이되는 일이나 기한이 이름에 섞였으면 한 번짜리로 잘못 넣게 된다. AI가 되묻게 둔다.
  if (/(?:매일|매주|매월|매달|까지(?:\s|$)|\d\s*시(?:\s|$|에))/.test(title)) return null;
  if (/^(?:오늘|내일|모레|글피|이번|다음|오전|오후|아침|저녁|정오|[일월화수목금토]요일|\d+\s*(?:월|일|시|분))/.test(title)) return null;
  return title;
}

// "금요일 휴가자 알려줘"는 질문이고 "금요일 3시 회의 알려줘"는 알림 부탁이다. 때가 되면 할 수 있는 일로 끝날 때만 알림으로 본다.
const doable = /(?:회의|미팅|통화|전화|콜|약속|발표|보고|출발|퇴근|외근|마감|제출|검토|회신|확인|점검|교육|면담|방문|예약|병원|운동|독서|식사|점심|휴식|스트레칭|산책|청소|주문|신청|결제|참석|준비|연락|(?:하|가|보|내|먹|쓰|읽|챙기|만들|사|받|걸|끄|켜)기)$/;
const hasClock = /(?:\d\s*시|정오|(?:분|시간)\s*뒤)/;
function asksReminder(when, what, whole) {
  if (/[라다]고$/.test(what) || /알림\s*(?:설정|등록)/.test(whole)) return true;
  return hasClock.test(when) && doable.test(what);
}

function createInstant({ store, registry, gate, bus, getConfig, focus, care, commands = null, learned = null, kits = [], invite = null, now = () => new Date(), baseCtx, say: ours = site.words().say }) {
  const previous = new Map(); const all = invite ? [invite, ...kits] : kits;
  function match(text, feedIds) {
    const known = typeof text === 'string' && !feedIds?.length ? learned?.match(text) : null; // 외운 일(computer/replay.js). 값을 함께 적으면 길어질 수 있다
    if (known) return known;
    if (typeof text !== 'string' || text.length > 80 || /[\r\n\u2028\u2029]/.test(text) || feedIds?.length) return null;
    const typed = text.trim().replace(/[\s.?!~。！？，]+$/, '');
    const clean = ours.get(typed) || typed; // 우리 팀이 쓰는 말(site/words.json)을 틀이 아는 말로
    const screen = commands?.match(clean);
    if (screen) return screen;
    if (/^(안녕|안녕하세요|하이|반가워|반가워요)$/.test(clean)) return { kind: 'hello' };
    if (/^(고마워|고마워요|고맙습니다|감사해|감사해요|감사합니다|땡큐)$/.test(clean)) return { kind: 'thanks' };
    if (/^(잘\s*자|잘\s*자요|좋은\s*밤|굿나잇)$/.test(clean)) return { kind: 'night' };
    if (/^(도움말|(?:뭐|뭘|무엇을)\s*(?:할\s*수\s*있어(?:요)?|해\s*줄\s*수\s*있어(?:요)?))$/.test(clean)) return { kind: 'help' };
    if (/^(오늘\s*(?:날짜(?:가)?|며칠|요일(?:이)?|무슨\s*요일|몇\s*월\s*며칠)(?:\s*(?:뭐야|뭐예요|이야|이니|이에요|인가요|야|예요|알려\s*줘))?)$/.test(clean)) return { kind: 'date' };
    if (/^((?:지금\s*(?:시각|시간|몇\s*시)|몇\s*시)(?:\s*(?:야|예요|이야|이에요|알려\s*줘))?)$/.test(clean)) return { kind: 'time' };
    const after = clean.match(/^(\d{1,4})\s*일\s*뒤(?:에)?\s*(?:며칠(?:이야|이에요|인가요)?|날짜\s*알려\s*줘)$/);
    if (after) return { kind: 'after', days: Number(after[1]) };
    const target = clean.match(until);
    if (target) {
      const current = now();
      const date = parseDay(target[1], current);
      return date ? { kind: 'until', date, days: serialDay(date) - serialDay(current) } : null;
    }
    const math = calculate(clean);
    if (math) return math;
    // 되돌리기, 옷장, 놀이, 시차, 엽서(care/cozy.js)
    for (const kit of all) { const found = kit.match(clean, now()); if (found) return found; }
    const minutes = clean.match(/^(\d{1,3})\s*분\s*집중(?:\s*(?:시작|시작해\s*(?:줘|주세요)))?$/);
    if (minutes) return focus && Number(minutes[1]) >= 1 && Number(minutes[1]) <= 180 ? { kind: 'focusStart', minutes: Number(minutes[1]) } : null;
    if (/^집중\s*(?:그만|종료|멈춰|중지)$/.test(clean)) return focus ? { kind: 'focusStop' } : null;
    if (/^(?:집중\s*(?:상태|시간)|집중\s*시간\s*얼마\s*남았어)$/.test(clean)) return focus ? { kind: 'focusGet' } : null;
    if (/^(?:(?:새싹|꽃|너|우리|지금)\s*)?(?:얼마나|어디까지)\s*(?:자랐|컸)(?:어|니|어요|나요)$/.test(clean)) return care ? { kind: 'growth' } : null;
    if (getConfig().capabilities?.todo !== true) return null;
    const list = clean.match(/^(?:(전체|오늘|이번\s*주|지난|밀린|남은)\s*)?할\s*일(?:\s*(?:목록|보기|보여\s*(?:줘|주세요)|알려\s*(?:줘|주세요)|뭐\s*있어(?:요)?))?$/);
    if (list && !['할 일', '할일'].includes(clean)) return { kind: 'list', range: list[1]?.replace(/\s/g, '') };
    const timedTask = clean.match(deadline);
    const timed = timedTask || clean.match(reminder);
    if (timed) {
      if (!timedTask && /(?:일정|시간|시각|장소|위치|내용|결과|여부|참석자|주소|순서|상태|현황|방법|정보|목록|언제|어디|누구|뭔지|몇 시)/.test(timed[2])) return null;
      if (!timedTask && !asksReminder(timed[1], timed[2].trim(), clean)) return null;
      const due = parseDue(timed[1], now());
      const title = todoTitle(timed[2]);
      return title && due && registry?.get?.('todo_add') ? { kind: 'add', title, due } : null;
    }
    const plain = clean.match(add) || clean.match(addFirst);
    const title = plain && todoTitle(plain[1]);
    return title && registry?.get?.('todo_add') ? { kind: 'add', title } : null;
  }

  function listText(range, polite, current) {
    const day = midnight(current);
    const tomorrow = shiftDay(day, 1);
    const monday = shiftDay(day, -((day.getDay() + 6) % 7));
    const sundayEnd = shiftDay(monday, 7);
    const items = store.todos.list({ status: 'open' }).filter((todo) => {
      const due = todo.due ? new Date(todo.due) : null;
      if (range === '오늘') return due && due >= day && due < tomorrow;
      if (range === '이번주') return due && due >= monday && due < sundayEnd;
      if (range === '지난' || range === '밀린') return due && due < current;
      return true;
    });
    const name = { 오늘: '오늘 할 일', 이번주: '이번 주 할 일', 지난: '밀린 할 일', 밀린: '밀린 할 일' }[range] || '남은 할 일';
    if (!items.length) return name + (polite ? '은 없어요.' : '은 없어.');
    const heading = name + (polite ? '이 ' + items.length + '개 있어요.' : '이 ' + items.length + '개 있어.');
    const titles = items.slice(0, 10).map((t) => {
      const due = t.due && new Date(t.due);
      return '- ' + t.title + (due && Number.isFinite(due.getTime()) ? ' · ' + dateLabel(due) + ' ' + timeLabel(due) : '');
    });
    return [heading, ...titles, ...(items.length > 10 ? ['외 ' + (items.length - 10) + '개'] : [])].join('\n');
  }

  async function run({ text, session = 'main', send, feedIds, screen, signal, restore = (t) => t }) {
    const intent = screen ? null : match(text, feedIds); // 창을 골라 보낸 말은 그 창을 읽은 AI가 한다
    if (!intent) return null;
    const did = intent.kind === 'screen' ? await commands.run(intent.steps, { signal, session, restore }) : null;
    if (intent.kind === 'screen' && !did) return null; // 아무것도 하지 못했으면 AI가 이어받는다
    const { kind } = intent;
    const polite = getConfig().persona?.speech === 'jondaemal';
    const say = (casual, formal) => polite ? formal : casual;
    const variant = (key) => {
      const choices = voiceOf(getConfig()).lines[key];
      const index = ((previous.get(key) ?? -1) + 1) % choices.length;
      previous.set(key, index);
      return phrase(getConfig(), choices[index]);
    };
    const fail = () => say('앗, 여기서 막혔어. 한 번 더 해볼까?', '여기서 잠깐 막혔어요. 한 번 더 해볼까요?');
    const current = now();
    const clean = text.trim();
    let content;
    let undo;
    let more;
    let succeeded = false;
    let event; // 답한 뒤 캐릭터가 할 동작. null이면 이미 하고 있는 동작을 그대로 둔다
    const kit = all.find((k) => k.kinds.includes(kind));
    try {
      signal?.throwIfAborted();
      store.chat.append({ session, role: 'user', content: clean, extra: { instant: true } });
      send({ type: 'start', session, text: clean });
      if (did) {
        const lines = did.done.map(lineFor);
        succeeded = did.ok;
        content = did.ok ? `${say('다 했어!', '다 했어요!')} ${lines.join(', ')}` : [lines.length && `${say('여기까지 했어.', '여기까지 했어요.')} ${lines.join(', ')}`, did.problem].filter(Boolean).join('\n');
      } else if (kind === 'screenOff') {
        more = { offer: 'screen' };
        content = say('그건 내가 화면을 보고 대신 해야 하는 일이야. 내가 제어할까? 보내기, 결재, 삭제 단추와 비밀번호는 켜 둬도 내가 누르지 않아.', '그건 제가 화면을 보고 대신 해야 하는 일이에요. 제가 제어할까요? 보내기, 결재, 삭제 단추와 비밀번호는 켜 두셔도 제가 누르지 않아요.');
      } else if (kit) {
        const r = await kit.run(intent, { say, polite, now: current, session });
        ({ content, more } = r); event = r.silent ? null : r.event || 'idle';
      } else if (kind === 'learned') {
        const approve = (card) => gate.ask({ name: 'learned', label: '외운 일', risk: 'control', askEveryTime: true, preview: () => card }, {}, { session, signal: signal ?? new AbortController().signal, unattended: false });
        ({ ok: succeeded, content, more } = await learned.answer(intent, { signal, session, restore, say, approve }));
      } else if (kind === 'add') {
        const ctx = { ...baseCtx, store, bus, getConfig, now, session, signal: signal || new AbortController().signal };
        const turn = createTurn({ registry, gate, bus, send, ctx });
        const args = { title: intent.title, due: intent.due ? dueArg(intent.due) : undefined };
        const result = await turn.call({ id: 'instant_todo_add', name: 'todo_add', arguments: JSON.stringify(args) });
        succeeded = turn.succeeded();
        if (result.denied) content = say('할 일은 추가하지 않았어.', '할 일은 추가하지 않았어요.');
        else if (!succeeded) content = fail();
        else {
          if (result.data?.id) undo = { todoId: result.data.id };
          const due = result.data?.due ? new Date(result.data.due) : intent.due;
          content = intent.title + ' · ' + (due ? dateLabel(due) + ' ' + timeLabel(due) + variant('reminder') : variant('added'));
        }
      } else if (kind.startsWith('focus')) {
        const was = focus.get().active === true;
        const result = kind === 'focusStart' ? await focus.start({ minutes: intent.minutes, label: '' })
          : { ok: true, item: kind === 'focusStop' ? await focus.stop() : await focus.get() };
        if (!result?.ok) content = fail();
        else if (kind === 'focusStart') content = intent.minutes + say('분 집중을 시작했어!', '분 집중을 시작했어요!');
        else if (kind === 'focusStop' && was) content = say('집중을 멈췄어.', '집중을 멈췄어요.');
        else if (result.item?.active) content = say('집중 중이야. ', '집중 중이에요. ') + dateLabel(new Date(result.item.endsAt)) + ' ' + timeLabel(new Date(result.item.endsAt)) + say('에 끝나.', '에 끝나요.');
        else content = say('지금은 집중 중이 아니야.', '지금은 집중 중이 아니에요.');
      } else if (SPOKEN[kind]) content = variant(SPOKEN[kind]);
      else if (kind === 'date') content = current.getFullYear() + '년 ' + dateLabel(current) + say('이야.', '이에요.');
      else if (kind === 'time') content = dateLabel(current) + ' ' + timeLabel(current) + say('이야.', '이에요.');
      else if (kind === 'after') content = dateLabel(shiftDay(current, intent.days)) + say('이야.', '이에요.');
      else if (kind === 'until') {
        const days = Math.abs(intent.days);
        content = dateLabel(intent.date) + ' · ' + (intent.days > 0 ? days + say('일 남았어.', '일 남았어요.')
          : intent.days < 0 ? days + say('일 지났어.', '일 지났어요.') : say('오늘이야.', '오늘이에요.'));
      } else if (kind === 'math') {
        content = intent.error === 'zero' ? say('0으로는 나눌 수 없어.', '0으로는 나눌 수 없어요.')
          : intent.error === 'large' ? say('결과가 너무 커서 정확히 표시하기 어려워.', '결과가 너무 커서 정확히 표시하기 어려워요.') : intent.value;
      } else if (kind === 'list') content = listText(intent.range, polite, current);
      else if (kind === 'growth') {
        const { stageLabel, points, nextAt, days } = care.get();
        content = getConfig().care?.enabled === false ? say('꽃 키우기는 지금 꺼져 있어. 설정의 캐릭터에서 다시 켤 수 있어.', '꽃 키우기는 지금 꺼져 있어요. 설정의 캐릭터에서 다시 켤 수 있어요.')
          : '함께 지낸 지 ' + Math.max(1, days) + '일째! 지금 모습은 "' + stageLabel + '"이고, '
            + (nextAt == null ? say('이제 활짝 피었어!', '이제 활짝 피었어요!') : '다음 모습까지 ' + (nextAt - points) + say('점 남았어.', '점 남았어요.'));
      }
      else content = say('날짜와 시간, 계산을 바로 답해줄 수 있어.', '날짜와 시간, 계산을 바로 답해드릴 수 있어요.')
        + (getConfig().capabilities?.todo ? say(' 할 일과 알림도 챙겨줄게.', ' 할 일과 알림도 챙겨드릴게요.') : '')
        + (focus ? say(' 집중 시간도 시작할 수 있어.', ' 집중 시간도 시작할 수 있어요.') : '');

      const details = { instant: true, ...(undo ? { undo } : {}) };
      signal?.throwIfAborted();
      store.chat.append({ session, role: 'assistant', content, extra: details });
      send({ type: 'final', content, ...details, ...more });
      // 할 일을 넣었을 때의 축하는 끄덕임이 대신한다. 도구에서 이미 끄덕이기 시작했으니 여기서는 조용히 돌아온다.
      if (event !== null) bus.emit(event || (kind === 'add' ? 'idle' : succeeded ? 'action_completed_verified' : kind === 'hello' ? 'greeting' : 'idle'));
      return { ok: true, content, ...details };
    } catch {
      if (signal?.aborted) {
        send({ type: 'stopped' });
        bus.emit('idle');
        return { ok: true, stopped: true };
      }
      const error = fail();
      send({ type: 'error', message: error });
      bus.emit('task_failed');
      return { ok: false, error };
    }
  }
  return { match, run };
}

module.exports = { createInstant };
