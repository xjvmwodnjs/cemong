"""과제 저장 서버의 길. 로그인을 확인하고, 쓸 수 있는 사람인지 본 뒤 맡긴다. 기록의 내용은 접속 기록에 남기지 않는다.

사내 Flask 앱에 끼울 때는 create_blueprint(), 혼자 켤 때는 create_app()을 쓴다. 자세한 것: docs/FLASK.md
"""
import datetime
import errno
import json
import logging
import os
import re
import shutil
import threading
import time

from flask import Blueprint, Flask, Response, g, request
from werkzeug.exceptions import HTTPException, RequestEntityTooLarge

from . import board, store
from .board import Board
from .config import check, read_config
from .disk import Fault, Lease, Locks, lock_folder, names_in, to_bytes
from .entry import Entry, account_of
from .keep import Keep
from .org import Org
from .people import People, Tokens, team_of
from .post import Post
from .relay import Relay
from .store import FILE_MAX, Store

LIMIT = 2 * 1024 * 1024
WHOLE = 2 * FILE_MAX + 4096  # 파일을 통째로 바꾸는 요청. JSON으로 싸면 따옴표마다 한 바이트가 늘어난다
PART = 1000000  # 한 번에 읽어 주는 바이트. 따옴표가 늘어나도 응답이 LIMIT을 넘지 않는다
PER_MIN = 6000  # 고장 난 프로그램만 막을 만큼 넉넉하게 둔다. 워커마다 따로 센다
LOG_MONTHS = 12
SAFE = 2 ** 53 - 1
METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
log = logging.getLogger('cemong_store')


def whole(v):
    if not isinstance(v, int) or isinstance(v, bool) or not 0 <= v <= SAFE:
        raise Fault(400, '숫자가 올바르지 않음')
    return v


def asked(v, base):
    if not v:
        return base
    if not re.fullmatch(r'[0-9]{1,16}', v):
        raise Fault(400, '숫자가 올바르지 않음')
    return whole(int(v))


def text_of(v, limit=LIMIT):
    if not isinstance(v, str) or len(to_bytes(v)) > limit:
        raise Fault(400, '글이 올바르지 않음')
    return v


def person_in(name):
    m = store.NAME.fullmatch(name) if isinstance(name, str) else None
    if not m:
        raise Fault(400, '파일 이름이 올바르지 않음')
    return m.group(1)


class Who:
    """요청한 사람. writing은 이 번호의 주인인지 보고 한다. owns는 주인인지만 본다"""

    def __init__(self, server, mark):
        self.server, self.mark = server, mark

    def writing(self, person, run):
        return self.server.writing(self.mark, person, run, own=True)

    def owns(self, person):
        return self.server.people.owner_of(person) == self.mark


class Server:
    def __init__(self, config, login=None):
        self.config, self.login = config, login
        if config['auth']['type'] == 'app' and not callable(login):
            raise ValueError('auth.type이 "app"이면 create_blueprint(…, login=함수)로 지금 로그인한 사람을 주는 함수를 넘겨요.')
        self.locks = Locks(lock_folder(config['dataDir'], config['lockDir']))
        self.lease = Lease(config['dataDir'], self.locks)
        self.store = Store(config['dataDir'], self.locks)
        self.store.guard = self.lease.take
        self.people = People(config['dataDir'], config['managers'], self.store, self.locks)
        self.tokens = Tokens(config['dataDir'], self.locks)
        self.post = Post(config['dataDir'], self.locks)
        self.org = Org(config['dataDir'], self.people, self.locks)
        self.board = Board(config['dataDir'], self.locks, self.org)
        self.keep = Keep(config['dataDir'], config['backupDir'], self.store, self.locks)
        self.relay = Relay(config['systems'])
        self.entry = Entry(config, self.people, self.locks)
        self.org.tokens = self.tokens if config['auth']['type'] == 'token' else None
        self.org.look = self.look
        self.paces = {}
        self.pace_lock = threading.Lock()
        self.log_month = ''
        self.tidied = ''
        self.routes = {
            'GET /segments': self._segments, 'GET /segment': self._segment, 'POST /segment/append': self._append,
            'POST /segment/replace': self._replace, 'GET /info': lambda who, body: {'text': self.store.read_info()},
            'POST /info': self._info, 'POST /mail': lambda who, body: self.post.run(body, Who(self, who)),
            'POST /board': lambda who, body: self.board.run(body, Who(self, who)),
            'POST /org': lambda who, body: self.org.run(body, who, g.cemong_login),
            'POST /entry': lambda who, body: self.entry.run(body, who, g.cemong_account),
        }

    def init(self):
        self.store.init()
        self.people.init()

    def tidy(self):
        """하루에 한 번, 남길 까닭이 없어진 명단을 지운다. 안 돼도 하던 일은 막지 않는다"""
        now = time.strftime('%Y-%m-%d')
        if self.tidied == now:
            return
        self.tidied = now
        try:
            self.entry.tidy()
        except (OSError, Fault) as e:
            log.error('[cemong] 명단 정리: %s', type(e).__name__)

    def look(self):
        """관리 화면의 점검표에 보일 서버의 사정"""
        from . import VERSION
        try:
            free = round(shutil.disk_usage(self.config['dataDir']).free / 1024 ** 3, 1)
        except OSError:
            free = None
        return {'version': VERSION, 'auth': self.config['auth']['type'], 'free': free, 'backup': self.keep.state(), 'systems': self.relay.state(), 'entry': self.entry.look()}

    # ── 길 ──
    def _segments(self, who, _body):
        since = request.args.get('from') or ''
        if since and not re.fullmatch(r'[0-9]{4}-[0-9]{2}', since):
            raise Fault(400, 'from은 YYYY-MM')
        sight = self.org.sight(who)
        out = self.store.list(since=since, page=request.args.get('page') or '', see=sight and sight[0])
        if sight:
            out['org'] = sight[1]  # 이것이 달라지면 앱이 처음부터 다시 맞추고, 못 보게 된 것을 그 PC에서 지운다
        return out

    def _segment(self, who, _body):
        name = request.args.get('name')
        person, sight = person_in(name), self.org.sight(who)
        if sight and not sight[0](person, store.NAME.fullmatch(name).group(3)):
            raise Fault(404, '없는 파일')  # 있는지도 알려 주지 않는다
        # 한 글자(최대 4바이트)보다 작게 달라고 해도 한 글자는 준다. 안 그러면 읽기가 끝나지 않는다.
        return self.store.read(name, asked(request.args.get('from'), 0), min(PART, max(4, asked(request.args.get('limit'), PART))))

    def _append(self, who, body):
        person = person_in(body.get('name'))
        at, text = whole(body.get('at')), text_of(body.get('text'))

        def run():
            self.org.admit(who, person, store.NAME.fullmatch(body['name']).group(3), at, text)
            return self.store.append(body['name'], at, text)
        return self.writing(who, person, run)

    def _replace(self, who, body):
        person = person_in(body.get('name'))
        text = text_of(body.get('text'), FILE_MAX)

        def run():
            r = self.store.replace(body['name'], str(body.get('tag')), text)
            if not r['size']:
                self.people.release(person)
            return r
        return self.writing(who, person, run)

    def _info(self, who, body):
        text = text_of(body.get('text'), 65536)
        with self.locks.hold('manage'):  # 둘이 동시에 첫 관리자가 되지 않게
            self.people.may_manage(who, text)
            self.store.write_info(text)
        return {'ok': True}

    def writing(self, who, person, run, own=False):
        """한 번호의 확인, 쓰기, 짝 풀기는 한 줄로 한다. 쓰지 못했으면 방금 지은 짝도 없던 일로 한다"""
        with self.locks.hold('id', person):
            fresh = self.people.may_write(who, person, own)
            try:
                return run()
            except Exception as e:
                # 거절한 것이면 아무것도 적지 않았다. 디스크 오류면 반쯤 적혔을 수 있어, 내용이 있으면 짝을 남겨 그 사람이 고치게 한다.
                if fresh and (isinstance(e, Fault) or not self._maybe_holds(person)):
                    try:
                        self.people.undo(person, who)
                    except (OSError, Fault):
                        pass
                raise

    def _maybe_holds(self, person):
        try:
            return self.store.holds(person)
        except OSError:
            return True

    # ── 로그인 ──
    def who_is(self):
        """프록시 방식은 그 프록시에서 온 요청의 헤더만 믿는다. 아니면 누구나 이름을 적어 보낼 수 있다"""
        auth = self.config['auth']
        if auth['type'] == 'none':
            return self._is('test')
        if auth['type'] == 'app':
            name = self.login()
            if not isinstance(name, (str, int)) or isinstance(name, bool) or not str(name).strip():
                raise Fault(401, '로그인 필요')
            return self._is(name)
        if auth['type'] == 'proxy':
            env = request.environ
            # 회사 앱이 ProxyFix를 쓰면 REMOTE_ADDR는 요청이 적어 보낸 값일 수 있다. 실제로 이어진 주소를 본다.
            peer = (env.get('werkzeug.proxy_fix.orig') or env).get('REMOTE_ADDR') or 'unix'
            if re.sub(r'^::ffff:', '', peer) not in auth.get('from', ['127.0.0.1', '::1']):
                raise Fault(403, '정해진 곳을 거치지 않은 요청')
            name = request.headers.get(auth.get('header', 'x-remote-user'))
            # 쉼표는 같은 헤더가 두 번 온 것이다. 쓰는 사람이 적은 것과 프록시가 적은 것이 섞였을 수 있다.
            if not name or not name.strip() or ',' in name:
                raise Fault(401, '로그인 필요')
            return self._is(name)
        m = re.fullmatch(r'Bearer (\S+)', request.headers.get('Authorization') or '', re.I)
        if auth['type'] == 'sso':
            account = self.entry.holder(m.group(1)) if m else ''
            if not account:
                raise Fault(401, '로그인 필요')
            return self._is(account)
        key = self.tokens.find(m.group(1)) if m else None
        if not key:
            raise Fault(401, '로그인 필요')
        label = next((t['label'] for t in self.tokens.list() if t['id'] == key), '') if request.method not in ('GET', 'HEAD') else ''
        return self._is('token:' + key, '%s (키 %s)' % (label, key))

    def _is(self, login, shown=None):
        g.cemong_account = account_of(login) or str(login).strip().lower()[:64]
        g.cemong_login = str(shown or login)  # 자리를 신청할 때만 쓴다. 확인하는 사람이 정말 그 사람인지 보게
        return self.people.mark(login)

    def pace(self, who):
        minute = int(time.time() // 60)
        with self.pace_lock:
            if len(self.paces) > 5000:
                self.paces.clear()
            at, n = self.paces.get(who, (minute, 0))
            n = n + 1 if at == minute else 1
            self.paces[who] = (minute, n)
        if n > PER_MIN:
            raise Fault(429, '잠시 뒤에 다시')

    # ── 접속 기록 ──
    def note(self, route, who, status, name):
        """누가(섞은 값의 앞부분) 언제 무엇을 했는지만. 기록의 글과 로그인 이름은 적지 않는다"""
        # 읽기는 너무 잦아 실패만 남긴다. 우편함도 실패만 남긴다: 누가 언제 물어보는지는 적을 까닭이 없다.
        quiet = not route.startswith('POST') or route == 'POST /mail' or (route in ('POST /board', 'POST /org', 'POST /entry') and not name)
        if not self.config['accessLog'] or (status < 400 and quiet) or status == 503:
            return
        at = datetime.datetime.now(datetime.timezone.utc)
        month, folder = at.strftime('%Y-%m'), os.path.join(self.config['dataDir'], 'access')
        line = '\t'.join([at.strftime('%Y-%m-%dT%H:%M:%S.') + '%03dZ' % (at.microsecond // 1000), (who or '-')[:12], route, str(status), name]) + '\n'
        try:
            with self.locks.hold('access'):
                if month != self.log_month:
                    os.makedirs(folder, exist_ok=True)
                    n = at.year * 12 + at.month - 1 - LOG_MONTHS
                    oldest = '%04d-%02d' % (n // 12, n % 12 + 1)
                    for f in names_in(folder):
                        if re.fullmatch(r'[0-9]{4}-[0-9]{2}\.log', f) and f[:7] < oldest:
                            os.unlink(os.path.join(folder, f))
                    self.log_month = month
                with open(os.path.join(folder, month + '.log'), 'ab') as f:
                    f.write(line.encode('utf-8', 'replace'))
        except (OSError, Fault):
            pass  # 접속 기록을 못 적어도 일은 끝낸 것이다

    # ── 요청 하나 ──
    @staticmethod
    def _body(limit):
        if not re.match(r'application/json\b', request.headers.get('Content-Type') or '', re.I):
            raise Fault(415, 'JSON만 받음')  # 다른 웹 페이지가 로그인된 브라우저를 빌려 몰래 보내는 것도 막는다
        if (request.content_length or 0) > limit:
            raise Fault(413, '너무 큼')
        try:
            data = request.stream.read(limit + 1)
        except RequestEntityTooLarge:
            raise Fault(413, '너무 큼')  # 회사 앱의 MAX_CONTENT_LENGTH가 더 작다
        if len(data) > limit:
            raise Fault(413, '너무 큼')
        try:
            v = json.loads(data.decode('utf-8'))
        except (ValueError, RecursionError):
            raise Fault(400, 'JSON이 아님')
        if not isinstance(v, dict):
            raise Fault(400, 'JSON 객체가 아님')
        return v

    @staticmethod
    def _drain():
        """남은 본문을 흘려보내야 보내던 쪽이 끊김이 아니라 이유를 받는다"""
        try:
            left = 2 * WHOLE
            while left > 0:
                part = request.stream.read(65536)
                if not part:
                    return
                left -= len(part)
        except Exception:  # 이미 끊겼거나 읽을 수 없는 본문이다
            pass

    def _relay(self, inside, who):
        """서버에서 이어 둔 회사 시스템(relay.py). 목록을 주거나, 적힌 도구를 대신 불러 준다"""
        if inside == '/relay':
            if request.method != 'GET':
                raise Fault(404, '없는 길')
            return self._reply(200, self.relay.listing()), '', False
        status, headers, data, tool, keep = self.relay.run(request, inside[len('/relay/'):], g.cemong_login)
        r = Response(data, status)
        for k, v in dict(headers, **{'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'attachment'}).items():
            r.headers[k] = v
        return r, tool, keep

    def _sign_in(self, step, method):
        """사내 로그인(entry.py). 아직 누구인지 모르는 사람이 거치는 길이다"""
        self.store.alive()
        if step == 'ticket':
            if method != 'POST':
                raise Fault(404, '없는 길')
            body = self._body(65536)
            self.lease.take()
            return self._reply(200, self.entry.ticket(body))
        r = self.entry.browser(step)
        for k, v in {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'}.items():
            r.headers[k] = v
        return r

    def health(self):
        self.store.alive()
        other = self.lease.other()
        if other:
            raise Fault(503, self.lease.clash(other))
        return {'ok': True}

    def handle(self, path=''):
        method, inside = request.method, '/' + path
        route, who, name = '%s (없는 길)' % method, None, ''
        extra = {}
        try:
            if method == 'GET' and inside == '/health':
                return self._reply(200, self.health())
            if self.entry.sso and inside in ('/entry/login', '/entry/back', '/entry/ticket') and method in ('GET', 'POST'):
                route = '%s %s' % (method, inside)
                return self._sign_in(inside[len('/entry/'):], method)
            known = self.routes.get('%s %s' % (method, inside))
            if known:
                route = '%s %s' % (method, inside)
            self.store.alive()
            self.locks.keep()
            who = self.who_is()
            self.pace(who)
            if inside != '/entry':
                self.entry.admit(who, g.cemong_account)
            if inside == '/relay' or inside.startswith('/relay/'):
                route = ('%s %s' % (method, '/'.join(inside.split('/')[:3])))[:60]
                answer, name, keep = self._relay(inside, who)
                if keep:
                    self.note('POST ' + route.split(' ')[1], who, answer.status_code, name)
                return answer
            if method == 'HEAD':
                return self._reply(200, {})
            if not known:
                raise Fault(404, '없는 길')
            body = {}
            if method == 'POST':
                body = self._body(WHOLE if inside == '/segment/replace' else LIMIT)
                rule = board.NAME if inside == '/board' else store.NAME
                given = body.get('name')
                if isinstance(given, str) and rule.fullmatch(given) and (inside != '/board' or body.get('do') in ('put', 'drop')):
                    name = given
                if inside == '/org' and body.get('do') in Org.WRITES or inside == '/entry' and body.get('do') in Entry.WRITES:
                    name = body['do']
                if not (inside == '/board' and body.get('do') in ('list', 'read', 'about', 'part') or inside in ('/org', '/entry') and not name):
                    self.lease.take()  # 적는 일은 이 저장 폴더를 맡은 서버만 한다
                    self.keep.tick()  # 그날 처음 적기 바로 앞에 백업한다
                    self.tidy()
            status, value = 200, known(who, body)
        except Fault as e:
            status, value = e.status, dict({'error': e.message}, **e.more)
            extra = {401: {'WWW-Authenticate': 'Bearer'} if self.config['auth']['type'] in ('token', 'sso') else {}, 429: {'Retry-After': '60'}, 503: {'Retry-After': '30'}}.get(status, {})
            if status >= 500:
                log.error('[cemong] %s: %s', route, e.message)
        except HTTPException:
            raise  # 회사 앱의 로그인 함수가 돌려보내는 것
        except Exception as e:  # 내용이 섞일 수 있는 메시지는 찍지 않는다
            status, value = 500, {'error': '서버 오류'}
            log.error('[cemong] %s: %s %s', route, type(e).__name__, errno.errorcode.get(getattr(e, 'errno', None), ''))
        if status >= 400:
            self._drain()
        self.note(route, who, status, name)
        return self._reply(status, value, extra)

    @staticmethod
    def _reply(status, value, extra=None):
        r = Response(json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8', 'replace'), status, content_type='application/json; charset=utf-8')
        r.headers['Cache-Control'] = 'no-store'
        r.headers['X-Content-Type-Options'] = 'nosniff'
        for k, v in (extra or {}).items():
            r.headers[k] = v
        return r


def open_server(config, login=None, standalone=False):
    """config: 설정 파일의 경로나 설정 그대로(dict)"""
    c = check(config, os.getcwd(), standalone) if isinstance(config, dict) else read_config(config, standalone)
    return Server(c, login)


def create_blueprint(config, login=None, name='cemong_store'):
    """사내 Flask 앱에 끼운다: app.register_blueprint(create_blueprint('config.json'), url_prefix='/cemong/api/v1')

    login: auth.type이 "app"일 때, 지금 로그인한 사람의 이름(글)을 주는 함수. 로그인하지 않았으면 None을 준다.
    """
    server = open_server(config, login)
    bp = Blueprint(name, __name__)
    bp.cemong = server
    for rule in ('/', '/<path:path>'):
        bp.add_url_rule(rule, 'handle', server.handle, methods=METHODS, provide_automatic_options=False)
    return bp


def create_app(config):
    """이것만 따로 켤 때. wsgi.py와 serve.py가 쓴다"""
    server = open_server(config, standalone=True)
    app = Flask('cemong_store', static_folder=None)
    app.cemong = server
    base = server.config['basePath']
    app.add_url_rule('/health', 'health', lambda: server.handle('health'), methods=['GET'])
    for rule in (base + '/', base + '/<path:path>'):
        app.add_url_rule(rule, 'handle', server.handle, methods=METHODS, provide_automatic_options=False)
    return app


__all__ = ['create_app', 'create_blueprint', 'open_server', 'team_of', 'Server']
