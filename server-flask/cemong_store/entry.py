"""들어올 수 있는 사람의 명단과 사내 로그인(SSO). 약속은 docs/LOGIN.md

로그인 방식은 회사마다 달라 여기서 정하지 않는다. 서버 담당이 옆에 두는 site_login.py가 "지금 로그인한 사람의 메일 주소"만 알려 주면,
그다음은 모두 여기서 한다: 명단에 있는 사람만 들이기, 처음 온 사람의 요청을 관리자에게 전하기, 앱에 출입증을 주고 확인하기.
직급은 관리자에게 주는 답에만 들어간다.
"""
import base64
import hashlib
import hmac
import html
import importlib.util
import json
import logging
import os
import re
import secrets
import time
from urllib.parse import urlencode

from flask import Response, make_response, redirect, request

from .admins import day, now, read_code
from .disk import Fault
from .jsonfile import Watched, write_json
from .org import one_line

log = logging.getLogger('cemong_store')
ACCOUNT = re.compile(r'[a-z0-9][a-z0-9._-]{0,63}')
MAIL = re.compile(r'[A-Za-z0-9][A-Za-z0-9._+-]{0,63}@[A-Za-z0-9.-]{1,190}')
MOST = {'rows': 3000, 'waiting': 500, 'add': 300}
CARRY_S, CODE_S = 600, 120  # 로그인 화면에서 머물러도 되는 시간, 앱이 출입증으로 바꿀 때까지의 시간
MEMBERS_S = 300
NO_DAYS, WAIT_DAYS, OUT_DAYS = 90, 30, 92  # 거절한 사람, 답을 못 받은 요청, 뺀 표시를 남기는 날. 출입증은 길어야 90일이라 그 뒤에는 뺀 표시가 없어도 못 들어온다
LOOK_S = 8  # 한꺼번에 넣을 때 이름을 찾아보는 시간. 못 찾은 이름은 그 사람이 처음 들어올 때 채워진다
COOKIE = 'cemong_entry'


def account_of(name):
    """메일 주소의 앞부분이 아이디다. 도메인\\아이디도 받는다. 아이디가 아니면 빈 글"""
    s = str(name if isinstance(name, (str, int)) and not isinstance(name, bool) else '').strip().lower()
    s = s.split('\\')[-1].split('@')[0]
    return s if ACCOUNT.fullmatch(s) else ''


def accounts_in(text):
    """붙여 넣은 글에서 아이디들. 한 줄에 메일 주소가 있으면 그것만 보고, 없으면 낱말마다 아이디로 본다"""
    found, strange = [], []
    for line in re.split(r'[\r\n;,]+', text):
        for word in MAIL.findall(line) or line.split():
            a = account_of(word)
            (found if a else strange).append(a or word[:40])
    return list(dict.fromkeys(found)), strange


def b64(data):
    return base64.urlsafe_b64encode(data).decode().rstrip('=')
# 요청에 적는 한마디에는 연락처가 필요 없다. 앱에서도 가리지만, 다른 길로 온 것도 여기서 한 번 더 뺀다
CONTACT = re.compile(r'[^\s@]{1,64}\s?@\s?[\w-]{1,63}(?:\.[\w-]{1,63}){1,6}|\+?\d(?:[-. /]?\d){6,19}')


def plain(text):
    return CONTACT.sub('(가림)', text)


class Site:
    """서버 담당이 채우는 파일(site_login.py). 여기서 난 오류의 내용은 기록에도 남기지 않는다. 사람의 정보가 섞일 수 있다"""

    def __init__(self, file):
        self.file, self.members_at, self.listed = file, 0, set()
        if not os.path.isfile(file):
            raise ValueError('사내 로그인 파일이 없어요. site_login.example.py를 site_login.py로 복사해 채워요(docs/LOGIN.md).\n찾은 곳: ' + file)
        spec = importlib.util.spec_from_file_location('cemong_site_login', file)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        if not callable(getattr(self.module, 'sign_in', None)):
            raise ValueError('site_login.py에 sign_in 함수가 있어야 해요(docs/LOGIN.md).')

    def sign_in(self, back, state):
        return self.module.sign_in(request, back, state)

    def _try(self, name, *args):
        run = getattr(self.module, name, None)
        if not callable(run):
            return None
        try:
            return run(*args)
        except Exception as e:
            log.error('[cemong] site_login.py %s: %s', name, type(e).__name__)
            return None

    def person(self, account):
        """임직원 정보. 못 찾았으면 빈 값이고, 그래도 들어올 수는 있다"""
        v = self._try('person', account)
        v = v if isinstance(v, dict) else {}
        return {k: one_line(v.get(k), n) for k, n in (('name', 40), ('rank', 40), ('dept', 80)) if one_line(v.get(k), n)}

    def members(self):
        """이미 쓰던 사이트의 허용 명단(고를 수 있음). 못 읽었으면 마지막으로 읽은 것을 쓴다"""
        if time.time() - self.members_at > MEMBERS_S:
            self.members_at = time.time()
            v = self._try('members')
            if isinstance(v, (list, tuple, set)):
                self.listed = {a for a in map(account_of, v) if a}
        return self.listed


class Entry:
    WRITES = ('ask', 'code', 'answer', 'add', 'drop')

    def __init__(self, config, people, locks):
        self.auth, self.people, self.admins, self.locks = config['auth'], people, people.admins, locks
        self.sso = self.auth['type'] == 'sso'
        self.on = config['entry'] if config['entry'] is not None else self.sso
        file = self.auth.get('file') or ''
        self.site = Site(file) if self.sso or file else None
        self.file = Watched(os.path.join(config['dataDir'], 'entry.json'))
        self.routes = {'me': self._me, 'ask': self._ask, 'code': self._code, 'list': self._list, 'answer': self._answer, 'add': self._add, 'drop': self._drop}

    # ── 명단 ──
    def data(self):
        v = self.file.get() or {}
        rows, out = v.get('rows', {}) if isinstance(v, dict) else None, v.get('out', {}) if isinstance(v, dict) else None
        if not isinstance(rows, dict) or not isinstance(out, dict):
            raise Fault(503, 'entry.json이 깨져 있음. 서버 담당이 백업에서 되돌려야 함')
        return {'rows': rows, 'out': out}

    def _change(self, edit):
        with self.locks.hold('entry'):
            v = json.loads(json.dumps(self.data()))
            out = edit(v)
            self._forget(v)
            write_json(self.file.file, dict(v, schema=1))
            return out

    def _forget(self, v):
        """들어오지 않는 사람의 정보를 오래 들고 있지 않는다. 쓰던 사이트의 명단에 아직 있는 사람은 막아 두어야 해서 아이디만 남긴다"""
        gone = 0
        for a, r in list(v['rows'].items()):
            old = {'no': NO_DAYS, 'wait': WAIT_DAYS}.get(r.get('state'))
            if not old or str(r.get('at') or '') > day(old):
                continue
            left = {k: r[k] for k in ('state', 'at') if k in r} if r['state'] == 'no' and self._listed(a) else None
            if left != r:
                gone += 1
                v['rows'].pop(a)
                if left:
                    v['rows'][a] = left
        for a, at in list(v['out'].items()):
            if not isinstance(at, (int, float)) or at < time.time() - OUT_DAYS * 86400:
                gone += 1
                v['out'].pop(a)
        return gone

    def tidy(self):
        """하루에 한 번. 지울 것이 있을 때만 적는다"""
        if self.on and os.path.isfile(self.file.file) and self._forget(json.loads(json.dumps(self.data()))):
            self._change(lambda v: None)

    def _listed(self, account):
        return bool(self.site) and account in self.site.members()

    def state(self, who, account):
        """in 들어옴, wait 답을 기다림, no 거절됨, new 처음 온 사람"""
        row = self.data()['rows'].get(account) or {}
        if self.admins.has(who) or row.get('state') == 'in':
            return 'in'
        return row.get('state') or ('in' if self._listed(account) else 'new')

    def admit(self, who, account):
        if self.on:
            state = self.state(who, account)
            if state != 'in':
                raise Fault(403, '들어올 수 있는 사람의 명단에 없음', reason='entry', state=state)

    def _info(self, account):
        return self.site.person(account) if self.site else {}

    # ── 출입증. 열쇠로 서명만 하고 서버에 따로 적어 두지 않는다 ──
    def _seal(self, kind, body):
        text = b64(json.dumps(body, separators=(',', ':')).encode())
        return '%s.%s' % (text, self._mark(kind, text))

    def _mark(self, kind, text):
        return b64(hmac.new(self.people.secret('entry:' + kind), text.encode(), hashlib.sha256).digest())

    def _open(self, kind, sealed):
        """서명과 기한이 맞으면 내용을, 아니면 None"""
        text, _, mark = (sealed if isinstance(sealed, str) and len(sealed) < 3000 else '').partition('.')
        if not mark or not hmac.compare_digest(mark.encode('utf-8', 'replace'), self._mark(kind, text).encode()):
            return None
        v = json.loads(base64.urlsafe_b64decode(text + '=' * (-len(text) % 4)))
        return v if v['e'] > time.time() else None

    def holder(self, ticket):
        """출입증의 주인. 뺐다가 다시 넣은 사람은 새로 로그인해야 한다(잃어버린 PC의 출입증을 못 쓰게)"""
        v = self._open('ticket', ticket)
        return v['a'] if v and v['i'] > self.data()['out'].get(v['a'], 0) else ''

    # ── 브라우저가 거치는 두 화면 ──
    def page(self, title, text, status=200):
        r = Response('<!doctype html><html lang="ko"><meta charset="utf-8"><title>CE몽</title><body style="font-family:sans-serif;max-width:30em;margin:15vh auto;line-height:1.6">'
                     '<h2>%s</h2><p>%s</p>' % (html.escape(title), html.escape(text)), status, content_type='text/html; charset=utf-8')
        r.headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"
        return r

    def _again(self):
        return self.page('처음부터 다시 해 주세요', '로그인한 지 오래됐거나 CE몽에서 시작하지 않은 로그인이에요. 이 창을 닫고 CE몽에서 로그인을 다시 눌러 주세요.', 400)

    def browser(self, step):
        """login은 앱이 여는 주소, back은 회사 로그인이 끝나고 돌아오는 주소"""
        if step == 'login':
            a = request.args
            port, state, challenge = a.get('port') or '', a.get('state') or '', a.get('challenge') or ''
            if not re.fullmatch(r'[0-9]{4,5}', port) or not 1024 <= int(port) <= 65535 or not re.fullmatch(r'[\w-]{16,100}', state) or not re.fullmatch(r'[\w-]{43}', challenge):
                return self._again()
            v = {'p': int(port), 's': state, 'c': challenge, 'e': int(time.time()) + CARRY_S}
            carry = self._seal('carry', v)
        else:  # 회사 로그인마다 돌려주는 방법이 달라, 넘겨준 값과 쿠키를 차례로 본다
            given = [request.values.get('state'), request.values.get('RelayState'), request.cookies.get(COOKIE)]
            carry, v = next(((c, x) for c, x in ((c, self._open('carry', c)) for c in given) if x), (None, None))
            if not v:
                return self._again()
        back = self.auth.get('url') or re.sub(r'/entry/(?:login|back)$', '', request.base_url)
        try:
            got = self.site.sign_in(back + '/entry/back', carry)
        except Exception as e:
            log.error('[cemong] site_login.py sign_in: %s', type(e).__name__)
            return self.page('로그인하지 못했어요', '회사 로그인을 잇는 부분에서 문제가 생겼어요. CE몽 담당자에게 알려 주세요.', 502)
        if isinstance(got, str) or got is None:
            return self._finish(got, v)
        r = make_response(got)
        safe = back.startswith('https:')
        r.set_cookie(COOKIE, carry, max_age=CARRY_S, httponly=True, secure=safe, samesite='None' if safe else 'Lax')
        return r

    def _finish(self, mail, v):
        account, domains = account_of(mail), [d.lower() for d in self.auth.get('domains') or []]
        if not account or (domains and str(mail).lower().partition('@')[2] not in domains):
            return self.page('이 계정으로는 들어올 수 없어요', '회사 메일 주소로 로그인했는지 확인해 주세요.', 403)
        code = self._seal('code', {'a': account, 'c': v['c'], 'e': int(time.time()) + CODE_S})
        r = redirect('http://127.0.0.1:%d/callback?%s' % (v['p'], urlencode({'code': code, 'state': v['s']})))
        r.delete_cookie(COOKIE)
        return r

    def ticket(self, body):
        """한 번 쓰는 값을 출입증으로 바꾼다. 로그인을 시작한 그 앱만 verifier를 안다"""
        v, verifier = self._open('code', body.get('code')), body.get('verifier')
        if not v or not isinstance(verifier, str) or not hmac.compare_digest(b64(hashlib.sha256(verifier.encode('utf-8', 'replace')).digest()), v['c']):
            raise Fault(400, '로그인을 마치지 못함. 다시 로그인해야 함')
        days, at = self.auth.get('days', 14), time.time()
        until = int(at + (days or 1) * 86400)
        self._learn(v['a'])
        return {'ticket': self._seal('ticket', {'a': v['a'], 'i': round(at, 3), 'e': until, 'n': secrets.token_hex(4)}), 'until': until, 'keep': days > 0}

    def _learn(self, account):
        """들어올 때마다 명단의 이름, 직급, 부서를 새로 맞춘다. 명단에 없는 사람의 정보는 적지 않는다"""
        row = self.data()['rows'].get(account)
        info = self._info(account) if row else {}
        if info and any(row.get(k) != x for k, x in info.items()):
            self._change(lambda v: v['rows'][account].update(info) if account in v['rows'] else None)

    # ── 앱이 부르는 것 ──
    def run(self, body, who, account):
        run = self.routes.get(body.get('do') or 'me') if isinstance(body.get('do') or 'me', str) else None
        given = {k: body.get(k) or '' for k in ('id', 'name', 'text')}
        if not run or any(not isinstance(x, str) or len(x) > 65536 for x in given.values()):
            raise Fault(400, 'do가 올바르지 않음')
        if not self.on and run != self._me:
            raise Fault(409, '들어올 수 있는 사람을 정하지 않는 서버임')
        return run(given, who, account)

    def _boss(self, who):
        if not self.admins.has(who):
            raise Fault(403, '관리자만 할 수 있음')

    def _bosses(self):
        """누구에게 물어볼지. 회사 정보의 이름을 먼저 쓴다. 앱의 별명은 처음에 "팀원 53B1"처럼 생겼다"""
        known = {self.people.mark(a): r['name'] for a, r in self.data()['rows'].items() if r.get('name')}
        return [n for n in (known.get(m) or self.admins.name_of(m) for m in self.admins.all()) if n]

    def _me(self, _body, who, account):
        """본인에게도 직급은 주지 않는다. 화면 어디에도 나올 일이 없게"""
        if not self.on:
            return {'v': 1, 'on': False}
        row, state, boss = self.data()['rows'].get(account) or {}, self.state(who, account), self.admins.has(who)
        info = row if row.get('name') else self._info(account)
        out = {'v': 1, 'on': True, 'state': state, 'boss': boss, 'id': account, 'name': info.get('name', ''), 'dept': info.get('dept', ''), 'bosses': self._bosses()}
        if boss:
            out['waiting'] = sum(r.get('state') == 'wait' for r in self.data()['rows'].values())
        return out

    def _ask(self, body, who, account):
        if self.state(who, account) == 'in':
            return {'ok': True, 'state': 'in'}
        info = self._info(account)

        def edit(v):
            old = v['rows'].get(account) or {}
            if old.get('state') == 'no' and old.get('at') == day():
                raise Fault(429, '오늘은 이미 답을 받았음. 관리자에게 직접 물어봐야 함')
            if sum(r.get('state') == 'wait' for r in v['rows'].values()) >= MOST['waiting'] and old.get('state') != 'wait':
                raise Fault(429, '기다리는 요청이 너무 많음')
            v['rows'][account] = dict(info, state='wait', at=day(), word=plain(one_line(body['text'], 200)), **({} if info.get('name') else {'name': one_line(body['name'], 40)}))
        self._change(edit)
        return {'ok': True, 'state': 'wait'}

    def _code(self, body, who, account):
        """서버 담당이 만들어 준 관리자 코드. 관리자가 아직 아무도 없을 때 이것으로 시작한다"""
        code, info = read_code(body['text']), self._info(account)
        if not code:
            raise Fault(404, '그런 코드가 없거나 기한이 지났음')
        name = info.get('name') or one_line(body['name'], 40)
        self.admins.use_code(code, who, name)
        self._put([(account, info)], name)
        self.admins.note('admin', by=name, who=name)
        return {'ok': True, 'state': 'in'}

    def _put(self, people, by):
        def edit(v):
            fresh = []
            for account, info in people:
                old = v['rows'].get(account) or {}
                if old.get('state') == 'in':
                    continue
                if len(v['rows']) >= MOST['rows']:
                    raise Fault(409, '명단이 다 참')
                v['rows'][account] = dict({k: old[k] for k in ('name', 'rank', 'dept') if old.get(k)}, **dict(info, state='in', at=day(), by=by))
                fresh.append(account)
            return fresh
        return self._change(edit)

    def _by(self, who, account):
        return (self.data()['rows'].get(account) or {}).get('name') or self.admins.name_of(who)

    def _list(self, _body, who, account):
        self._boss(who)
        rows = self.data()['rows']
        bosses = self.admins.all()
        items = [{'id': a, 'boss': self.people.mark(a) in bosses, 'me': a == account, **{k: r.get(k, '') for k in ('name', 'rank', 'dept', 'state', 'at', 'by', 'word')}} for a, r in rows.items()]
        if self.site:  # 쓰던 사이트의 명단에서 저절로 들어오는 사람
            items += [{'id': a, 'boss': self.people.mark(a) in bosses, 'me': a == account, 'name': '', 'rank': '', 'dept': '', 'state': 'in', 'at': '', 'by': '', 'word': '', 'site': True} for a in self.site.members() if a not in rows]
        return {'items': sorted(items, key=lambda r: ({'wait': 0, 'in': 1}.get(r['state'], 2), r['name'] or '힣', r['id']))[:MOST['rows']]}

    def _answer(self, body, who, account):
        self._boss(who)
        if body['text'] not in ('yes', 'no'):
            raise Fault(400, 'text는 yes나 no')
        by = self._by(who, account)

        def edit(v):
            row = v['rows'].get(body['id'])
            if not row or row.get('state') == 'in' or (row.get('state') == 'no' and body['text'] == 'no'):
                raise Fault(404, '그 요청이 없음. 다른 관리자가 이미 답했을 수 있음')
            row.update(state='in' if body['text'] == 'yes' else 'no', at=day(), by=by)
            row.pop('word', None)
            return row.get('name') or body['id']
        self.admins.note('enter' if body['text'] == 'yes' else 'enter-no', by=by, who=self._change(edit))
        return {'ok': True}

    def _add(self, body, who, account):
        """여러 명을 한꺼번에. 메일 주소나 아이디를 붙여 넣는다"""
        self._boss(who)
        found, strange = accounts_in(body['text'])
        if len(found) > MOST['add']:
            raise Fault(400, '한 번에 %d명까지' % MOST['add'])
        rows, late = self.data()['rows'], time.time() + LOOK_S
        want = [a for a in found if (rows.get(a) or {}).get('state') != 'in']
        people = [(a, self._info(a) if time.time() < late else {}) for a in want]
        by = self._by(who, account)
        fresh = self._put(people, by) if people else []
        if fresh:
            self.admins.note('enter', by=by, who='%d명' % len(fresh) if len(fresh) > 1 else dict(people)[fresh[0]].get('name') or fresh[0])
        return {'ok': True, 'added': fresh, 'already': len(found) - len(fresh), 'strange': strange[:20]}

    def _drop(self, body, who, account):
        self._boss(who)
        self.remove(body['id'], self._by(who, account))
        return {'ok': True}

    def remove(self, a, by):
        if self.admins.has(self.people.mark(a)):
            raise Fault(409, '관리자는 뺄 수 없음. 먼저 관리자에서 내려놓아야 함')
        listed = self._listed(a)

        def edit(v):
            old = v['rows'].pop(a, None)
            if not old and not listed:
                raise Fault(404, '명단에 없음')
            v['out'][a] = round(time.time(), 3)
            if listed:  # 쓰던 사이트의 명단에는 남아 있다. 여기서 뺀 것이 이긴다
                v['rows'][a] = dict({k: x for k, x in (old or {}).items() if k in ('name', 'rank', 'dept')}, state='no', at=day(), by=by)
            return (old or {}).get('name') or a
        self.admins.note('enter-drop', by=by, who=self._change(edit))

    def look(self):
        """점검표에 보일 것"""
        rows = self.data()['rows'].values()
        return {'on': self.on, 'in': sum(r.get('state') == 'in' for r in rows), 'wait': sum(r.get('state') == 'wait' for r in rows), 'site': len(self.site.members()) if self.site else 0,
                'at': now().strftime('%Y-%m-%d')}
