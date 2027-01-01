"""서버에서 한 번 이어 두면 모두가 쓰는 연결. 회사 시스템의 열쇠는 이 서버에만 있고, 사람들의 PC에는 가지 않는다.

systems.json에 적힌 시스템의, 적힌 도구만 대신 불러 준다. 적히지 않은 주소, 값, 도구는 부르지 않는다.
오간 내용은 저장하지 않는다. 자세한 것: docs/RELAY.md
"""
import json
import logging
import os
import re
import ssl
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import parse_qsl, quote, urlencode, urlsplit

from .disk import Fault

LIMIT = 2 * 1024 * 1024
AT_ONCE = 6  # 느린 시스템 하나가 저장 서버의 일손을 다 붙잡지 못하게 한다. 워커마다 따로 센다
ID = re.compile(r'[a-z0-9_-]{1,40}')
TOOL = re.compile(r'[A-Za-z0-9_-]{1,80}')
TOKEN = re.compile(r'\{([A-Za-z_][\w-]*)\}', re.A)
HEADER = re.compile(r"[A-Za-z0-9-]{1,60}")
RESERVED = re.compile(r'host|cookie|content-.*|connection|transfer-encoding|upgrade|origin|referer|proxy-.*|sec-.*|mcp-.*|accept', re.I)
RISKS = ('read', 'write', 'external', 'off')
VERBS = ('GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE')
MCP_FREE = ('initialize', 'ping', 'tools/list')
MCP_HEADERS = ('Accept', 'Mcp-Session-Id', 'Mcp-Protocol-Version')
PASSED = (400, 404, 405, 409, 410, 422, 429)  # 부른 쪽이 고칠 수 있는 답. 나머지는 이 서버와 시스템 사이의 일이다
log = logging.getLogger('cemong_store')


def _js(v):
    """앱이 주소에 적는 모양 그대로(자바스크립트의 String)"""
    return {True: 'true', False: 'false', None: 'null'}[v] if v is None or isinstance(v, bool) else str(v)


def _same(a, b):
    return a == b and isinstance(a, bool) == isinstance(b, bool)


def fits(shape, value, enums):
    """보낸 값이 적어 둔 모양과 맞는가. {이름} 자리만 바꿀 수 있고, 나머지는 적힌 그대로 있어야 한다"""
    if isinstance(shape, dict):
        if not isinstance(value, dict) or any(k not in shape for k in value):
            return False
        return all(fits(s, value[k], enums) if k in value else may_miss(s) for k, s in shape.items())
    if isinstance(shape, list):
        if not isinstance(value, list):
            return False
        if not has_token(shape):
            return value == shape
        return all(any(fits(s, v, enums) for s in shape) for v in value) and all(s in value for s in shape if not has_token(s))
    if not isinstance(shape, str) or not TOKEN.search(shape):
        return _same(shape, value)
    whole = TOKEN.fullmatch(shape)
    if whole:
        allowed = enums.get(whole.group(1))
        return allowed is None or any(_same(a, value) or _js(a) == value for a in allowed)
    return isinstance(value, str) and re.fullmatch('.*'.join(re.escape(p) for p in TOKEN.split(shape)[::2]), value, re.S) is not None


def has_token(v):
    if isinstance(v, dict):
        return any(has_token(x) for x in v.values())
    if isinstance(v, list):
        return any(has_token(x) for x in v)
    return isinstance(v, str) and TOKEN.search(v) is not None


def may_miss(shape):
    """앱은 값을 받지 못한 {이름} 글만 빼고 보낸다"""
    return isinstance(shape, str) and has_token(shape)


def _written(shape, text, enums):
    """주소 뒤에 글로 적혀 온 값이 모양과 맞는가"""
    if not isinstance(shape, (dict, list)):
        return fits(shape if isinstance(shape, str) else _js(shape), text, enums)
    try:
        return fits(shape, json.loads(text), enums)
    except (ValueError, RecursionError):
        return False


def _address(v, field, bad):
    try:
        u = urlsplit(v if isinstance(v, str) else '')
        ok = u.scheme in ('http', 'https') and u.hostname and not (u.username or u.password or u.query or u.fragment) and u.port != 0
    except ValueError:
        ok = False
    if not ok:
        bad.append('%s에 http(s) 주소를 적어요. 아이디, 비밀번호, ? 뒤의 값은 적지 않아요.' % field)
    return ok


class System:
    """시스템 하나. 잘못 적은 것이 있으면 bad에 무엇을 고칠지 적는다"""

    def __init__(self, raw, folder):
        bad = self.bad = []
        raw = raw if isinstance(raw, dict) else {}
        self.id = raw.get('id') if isinstance(raw.get('id'), str) else ''
        if not ID.fullmatch(self.id):
            bad.append('id는 영어 소문자, 숫자, -, _로 40자까지예요.')
        strange = [k for k in raw if k not in ('id', 'label', 'kind', 'baseUrl', 'url', 'key', 'headers', 'ca', 'perMinute', 'timeoutSec', 'write', 'personHeader', 'log', 'test', 'tools', 'note')]
        if strange:
            bad.append('모르는 칸이 있어요: ' + ', '.join(strange))
        self.label = raw['label'].strip()[:60] if isinstance(raw.get('label'), str) and raw['label'].strip() else self.id
        self.kind = raw.get('kind', 'mcp' if 'url' in raw else 'api')
        if self.kind not in ('api', 'mcp'):
            bad.append('kind는 api나 mcp예요.')
        self.base = raw.get('url' if self.kind == 'mcp' else 'baseUrl')
        if _address(self.base, 'url' if self.kind == 'mcp' else 'baseUrl', bad):
            self.base = self.base if self.kind == 'mcp' else self.base.rstrip('/')
        self.write, self.log = raw.get('write') is True, raw.get('log') is True
        self.timeout = raw.get('timeoutSec', 30)
        self.per_minute = raw.get('perMinute', 300)
        for name, v, top in (('timeoutSec', self.timeout, 120), ('perMinute', self.per_minute, 100000)):
            if not isinstance(v, (int, float)) or isinstance(v, bool) or not 1 <= v <= top:
                bad.append('%s는 1에서 %d 사이의 숫자예요.' % (name, top))
        self.headers = raw.get('headers', {})
        if not isinstance(self.headers, dict) or not all(HEADER.fullmatch(k) and not RESERVED.fullmatch(k) and isinstance(v, str) and v.isprintable() and v.isascii() for k, v in self.headers.items()):
            bad.append('headers에는 늘 붙일 헤더의 이름과 값을 적어요. 열쇠는 key에 적어요.')
            self.headers = {}
        if any(re.search(r'authorization|token|secret|password|api[-_]?key|cookie', k, re.I) for k in self.headers):
            bad.append('열쇠로 보이는 헤더가 있어요. 값을 파일에 적지 말고 key의 env나 file로 알려 주세요.')
        self.person_header = raw.get('personHeader', '')
        if self.person_header and not (isinstance(self.person_header, str) and HEADER.fullmatch(self.person_header) and not RESERVED.fullmatch(self.person_header)):
            bad.append('personHeader에는 누가 부탁했는지 적을 헤더의 이름을 적어요.')
        self._key(raw.get('key'), folder)
        self.ca = raw.get('ca', '')
        self.context = None
        if self.ca:
            try:
                self.context = ssl.create_default_context(cafile=os.path.join(folder, self.ca))
            except (OSError, TypeError, ValueError):
                bad.append('ca에 적은 인증서 파일을 읽지 못했어요.')
        self.test = raw.get('test', '')
        if self.test and not (isinstance(self.test, str) and self.test.startswith('/') and self._segments(self.test.lstrip('/')) is not None and not re.search(r'[?#{}]', self.test)):
            bad.append('test는 /로 시작하는 확인 경로예요.')
        self.tools = self._mcp_tools(raw.get('tools', {})) if self.kind == 'mcp' else self._api_tools(raw.get('tools'))
        self.minute = (0, 0)

    def _key(self, v, folder):
        self.key = None
        if v is None:
            return
        if not isinstance(v, dict) or [k for k in v if k not in ('header', 'prefix', 'env', 'file')] or ('env' in v) == ('file' in v):
            self.bad.append('key는 {"header": "Authorization", "prefix": "Bearer ", "env": "환경변수 이름"}처럼 적어요. env 대신 file(열쇠만 든 파일)도 돼요. 열쇠 값을 여기 적지 않아요.')
            return
        header, prefix = v.get('header', 'Authorization'), v.get('prefix', 'Bearer ' if 'header' not in v else '')
        source = v.get('env', v.get('file'))
        if not isinstance(header, str) or not HEADER.fullmatch(header) or RESERVED.fullmatch(header) or not isinstance(prefix, str) or not (prefix.isprintable() and prefix.isascii()) or not isinstance(source, str) or not source:
            self.bad.append('key의 header, prefix, env(또는 file)를 확인해 주세요.')
            return
        self.key = (header, prefix, source if 'env' in v else None, os.path.join(folder, source) if 'file' in v else None)
        if self.secret() is None:
            self.bad.append('열쇠를 찾지 못했어요. %s' % ('환경변수 %s에 넣고 서버를 다시 켜요.' % source if 'env' in v else '%s 파일에 열쇠만 한 줄로 적어요.' % source))

    def secret(self):
        """열쇠는 쓸 때마다 읽는다. 파일을 바꾸면 서버를 다시 켜지 않아도 된다"""
        _, _, env, file = self.key
        try:
            if env:
                value = os.environ.get(env, '')
            else:
                with open(file, encoding='utf-8-sig') as f:
                    value = f.read(8193)
        except (OSError, ValueError):
            return None
        value = value.strip()
        return value if value and len(value) <= 8192 and value.isascii() and value.isprintable() else None

    def _risk(self, v, name):
        if v not in RISKS:
            self.bad.append('%s: read, write, external, off 중 하나를 적어요.' % name)
            return 'off'
        return v if v in ('read', 'off') or self.write else 'off'  # 바꾸는 도구는 write를 true로 적은 시스템만 내보낸다

    def _mcp_tools(self, raw):
        if not isinstance(raw, dict) or not raw:
            self.bad.append('tools에 쓸 도구를 {"도구 이름": "read"}처럼 적어요. 적지 않은 도구는 쓰지 못해요.')
            return {}
        return {name: {'name': name, 'risk': self._risk(risk, name)} for name, risk in raw.items()}

    def _api_tools(self, raw):
        out = {}
        if not isinstance(raw, list) or not raw:
            self.bad.append('tools에 쓸 도구를 적어요. 모양은 connections.json의 api 도구와 같아요.')
            return out
        for t in raw:
            t = t if isinstance(t, dict) else {}
            name, verb, path = t.get('name'), str(t.get('method', 'GET')).upper(), t.get('path')
            if not isinstance(name, str) or not TOOL.fullmatch(name) or name in out:
                self.bad.append('도구 이름이 비었거나 겹쳐요: %s' % name)
                continue
            risk = self._risk(t.get('risk', 'external'), name)
            params = t.get('parameters', {'type': 'object', 'properties': {}})
            props = params.get('properties', {}) if isinstance(params, dict) else None
            ok = verb in VERBS and isinstance(path, str) and path.startswith('/') and not re.search(r'[?#\\\s]', path) and self._segments(TOKEN.sub('x', path).lstrip('/')) is not None
            if not ok or not isinstance(t.get('query', {}), dict) or not isinstance(props, dict) or not isinstance(t.get('description'), str) or (risk == 'read' and verb not in ('GET', 'HEAD', 'POST')) or t.get('bodyType', 'json') not in ('json', 'form'):
                self.bad.append('%s 도구의 description, method, path, query, risk를 확인해 주세요. GET, HEAD, POST만 read로 적을 수 있어요.' % name)
                continue
            out[name] = {'name': name, 'risk': risk, 'verb': verb, 'raw': dict({k: v for k, v in t.items() if k in ('name', 'description', 'method', 'path', 'query', 'body', 'bodyType', 'parameters', 'pick', 'confirm')}, risk=t.get('risk', 'external')),
                         'path': re.compile('[^/]+'.join(re.escape(p) for p in TOKEN.split(path.lstrip('/'))[::2])), 'form': t.get('bodyType') == 'form',
                         'enums': {k: p['enum'] for k, p in props.items() if isinstance(p, dict) and isinstance(p.get('enum'), list)}}
        return out

    @staticmethod
    def _segments(path):
        """주소 조각. 위로 올라가거나 글자를 숨긴 것이면 None"""
        if path == '':
            return []
        parts = path.split('/')
        return None if any(p in ('', '.', '..') or re.search(r'[\\%\x00-\x1f\x7f]', p) for p in parts) else parts

    def about(self):
        """사람들의 PC에 알려 주는 것. 진짜 주소와 열쇠는 알려 주지 않는다"""
        tools = [t for t in self.tools.values() if t['risk'] != 'off']
        out = {'id': self.id, 'label': self.label, 'kind': self.kind, 'timeoutSec': min(300, int(self.timeout) + 5)}
        if self.test:
            out['test'] = self.test
        return dict(out, tools={t['name']: t['risk'] for t in tools} if self.kind == 'mcp' else [t['raw'] for t in tools])


class _Stay(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None  # 다른 주소로 열쇠를 들고 가지 않는다


class Relay:
    def __init__(self, file):
        self.file, self.seen = file, None
        self.systems, self.bad = {}, []
        self.lock, self.room = threading.Lock(), threading.BoundedSemaphore(AT_ONCE)

    def load(self):
        """파일이 바뀌었으면 다시 읽는다. 서버를 다시 켜지 않아도 된다"""
        if not self.file:
            return self.systems
        try:
            s = os.stat(self.file)
            seen = (s.st_mtime_ns, s.st_size)
        except OSError:
            seen = None
        with self.lock:
            if seen == self.seen and (seen or not self.systems):
                return self.systems
            self.seen = seen
            systems, self.bad = {}, []
            if seen:
                try:
                    with open(self.file, encoding='utf-8-sig') as f:
                        raw = json.loads(f.read(LIMIT))
                    rows = raw['systems']
                    if not isinstance(rows, list):
                        raise ValueError
                except (OSError, ValueError, KeyError, TypeError, RecursionError):
                    self.bad.append('systems.json을 읽지 못했어요. {"systems": [ … ]} 모양인지, 쉼표와 따옴표를 봐요.')
                    log.error('[cemong] systems.json을 읽지 못했어요.')
                    return self.systems  # 쓰던 것은 계속 쓴다
                for row in rows[:40]:
                    one = System(row, os.path.dirname(os.path.abspath(self.file)))
                    if one.id in systems:
                        one.bad.append('id가 겹쳐요.')
                    self.bad += ['%s: %s' % (one.id or '이름 없는 시스템', b) for b in one.bad]
                    if not one.bad:
                        systems[one.id] = one
                if self.bad:
                    log.error('[cemong] systems.json에 고칠 것이 %d개 있어요. 켜는 명령 대신 systems를 적으면 보여 줘요.', len(self.bad))
            self.systems = systems
            return systems

    def listing(self):
        return {'systems': [s.about() for s in self.load().values()]}

    def state(self):
        return {'count': len(self.load()), 'bad': len(self.bad)}

    def probe(self, system):
        """한 번 불러 본다. 막혔으면 까닭, 아니면 빈 글(systems 명령)"""
        headers = dict(system.headers)
        if system.key:
            headers[system.key[0]] = system.key[1] + (system.secret() or '')
        body = None
        method, url = ('GET', system.base + system.test) if system.test else ('HEAD', system.base)
        if system.kind == 'mcp':
            headers.update({'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream'})
            method, body = 'POST', json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {'protocolVersion': '2025-06-18', 'capabilities': {}, 'clientInfo': {'name': 'CEmong', 'version': '1'}}}).encode()
        try:
            self.send(system, method, url, headers, body)
        except Fault as e:
            return '' if method == 'HEAD' and e.status in (400, 404, 405) else e.message
        return ''

    # ── 요청 하나 ──
    def run(self, req, path, login):
        """(상태, 헤더, 본문, 도구 이름, 기록할지). 적힌 도구가 아니면 시스템을 부르지 않는다"""
        if req.headers.get('X-CEmong') != 'relay':
            raise Fault(403, 'CE몽만 부를 수 있음')  # 다른 웹 페이지가 로그인된 브라우저를 빌려 부르지 못하게 한다
        name, _, rest = path.partition('/')
        system = self.load().get(name)
        if not system:
            raise Fault(404, '이 서버에 없는 연결')
        body = self._body(req)
        url, method, tool, kind = (self._mcp if system.kind == 'mcp' else self._api)(system, req, rest, body)
        self._pace(system)
        headers = dict(system.headers)
        if system.kind == 'mcp':
            headers.update({k: req.headers[k] for k in MCP_HEADERS if req.headers.get(k, '').isprintable() and k in req.headers})
        if kind:
            headers['Content-Type'] = kind
        if system.person_header:
            headers[system.person_header] = quote(str(login or ''), safe=' @.-_:\\')
        if system.key:
            secret = system.secret()
            if not secret:
                raise Fault(502, '이 서버에 둔 "%s"의 열쇠를 읽지 못했어요. 서버 담당자에게 알려 주세요.' % system.label)
            headers[system.key[0]] = system.key[1] + secret
        status, answer, data = self.send(system, method, url, headers, body if body else None)
        return status, answer, data, tool['name'] if tool else '', system.log or bool(tool and tool['risk'] != 'read')

    @staticmethod
    def _body(req):
        if (req.content_length or 0) > LIMIT:
            raise Fault(413, '너무 큼')
        data = req.stream.read(LIMIT + 1) if req.method in ('POST', 'PUT', 'PATCH', 'DELETE') else b''
        if len(data) > LIMIT:
            raise Fault(413, '너무 큼')
        return data

    def _api(self, system, req, rest, body):
        parts = system._segments(rest)
        if parts is None:
            raise Fault(400, '주소가 올바르지 않음')
        url = system.base + ''.join('/' + quote(p, safe='') for p in parts)
        query = parse_qsl(req.query_string.decode('latin-1'), keep_blank_values=True)
        if req.method == 'HEAD' and not parts and not query:
            return url or system.base, 'HEAD', None, ''
        if system.test and req.method == 'GET' and '/' + rest == system.test and not query:
            return url, 'GET', None, ''
        form = (req.mimetype or '') == 'application/x-www-form-urlencoded'
        try:
            given = (dict(parse_qsl(body.decode('utf-8'), keep_blank_values=True)) if form else json.loads(body.decode('utf-8'))) if body else None
        except (ValueError, RecursionError):
            raise Fault(400, 'JSON이 아님')
        for t in system.tools.values():
            if t['risk'] == 'off' or t['verb'] != req.method or not t['path'].fullmatch('/'.join(parts)) or (body and t['form'] != form):
                continue
            if self._query_fits(t, query) and self._body_fits(t, given):
                kind = '' if not body else 'application/x-www-form-urlencoded;charset=UTF-8' if form else 'application/json'
                return url + ('?' + urlencode(query) if query else ''), req.method, t, kind
        raise Fault(404, '이 연결에 적어 두지 않은 요청')

    @staticmethod
    def _query_fits(tool, query):
        shape = tool['raw'].get('query') or {}
        given = {}
        for k, v in query:
            given.setdefault(k, []).append(v)
        if any(k not in shape for k in given):
            return False
        for k, s in shape.items():
            options, values = s if isinstance(s, list) else [s], given.get(k, [])
            if not all(any(_written(o, v, tool['enums']) for o in options) for v in values) or not all(may_miss(o) or any(_written(o, v, tool['enums']) for v in values) for o in options):
                return False
            if not isinstance(s, list) and len(values) > 1 and not may_miss(s):
                return False  # 적힌 값 뒤에 하나를 더 붙여 보낸 것
        return True

    @staticmethod
    def _body_fits(tool, given):
        shape = tool['raw'].get('body')
        if shape is None or given is None:
            return given is None and (shape is None or may_miss(shape))
        if tool['form'] and isinstance(shape, dict):  # 양식은 모두 글로 온다
            shape = {k: v if isinstance(v, str) else '' if v is None else _js(v) for k, v in shape.items()}
        return fits(shape, given, tool['enums'])

    def _mcp(self, system, req, rest, body):
        if rest or req.query_string:
            raise Fault(404, '없는 길')
        if req.method == 'DELETE':
            return system.base, 'DELETE', None, ''
        if req.method == 'HEAD':
            return system.base, 'HEAD', None, ''
        if req.method != 'POST':
            raise Fault(405, '이 서버는 물을 때만 답해요')  # 늘 열어 두는 통로는 일손을 붙잡아 두지 않는다
        try:
            v = json.loads(body.decode('utf-8'))
        except (ValueError, RecursionError):
            raise Fault(400, 'JSON이 아님')
        method = v.get('method') if isinstance(v, dict) else None
        tool = None
        if method == 'tools/call':
            params = v.get('params')
            tool = system.tools.get(params.get('name')) if isinstance(params, dict) and isinstance(params.get('name'), str) else None
            if not tool or tool['risk'] == 'off':
                raise Fault(403, '이 연결에 적어 두지 않은 도구')
        elif isinstance(v, dict) and method is None and 'id' in v and ('result' in v or 'error' in v):
            pass  # 시스템이 물은 것에 대한 답(ping 등)
        elif method not in MCP_FREE and not (isinstance(method, str) and method.startswith('notifications/')):
            raise Fault(403, '이 연결에서 쓰지 않는 요청')
        return system.base, 'POST', tool, 'application/json'

    def _pace(self, system):
        minute = int(time.time() // 60)
        with self.lock:
            at, n = system.minute
            n = n + 1 if at == minute else 1
            system.minute = (minute, n)
        if n > system.per_minute:
            raise Fault(429, '"%s"에 부탁이 몰렸어요. 잠시 뒤에 다시 해 주세요.' % system.label)

    def send(self, system, method, url, headers, body):
        if not self.room.acquire(timeout=3):
            raise Fault(503, '지금 부탁이 몰려 있어요. 잠시 뒤에 다시 해 주세요.')
        try:
            https = [urllib.request.HTTPSHandler(context=system.context)] if system.context else []
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _Stay(), *https)
            headers = dict({'User-Agent': 'CEmong', 'Accept': 'application/json, */*;q=0.5'}, **headers)
            try:
                with opener.open(urllib.request.Request(url, data=body, headers=headers, method=method), timeout=system.timeout) as r:
                    kind = r.headers.get('Content-Type') or 'application/octet-stream'
                    data = self._read(r, kind, system.timeout)
                    answer = {'Content-Type': kind if re.match(r'[\w.+-]+/[\w.+-]+(;[ \w.+="-]*)?$', kind) else 'application/octet-stream'}
                    session = r.headers.get('Mcp-Session-Id')
                    if system.kind == 'mcp' and session and re.fullmatch(r'[\x21-\x7e]{1,500}', session):
                        answer['Mcp-Session-Id'] = session
                    return r.status, answer, data
            except urllib.error.HTTPError as e:
                e.close()
                if e.code in PASSED:
                    raise Fault(e.code, '시스템이 받지 않음')
                why = '이 서버에 둔 열쇠를 받아 주지 않았어요' if e.code in (401, 403) else '다른 주소로 보내려고 해요' if 300 <= e.code < 400 else '오류를 돌려줬어요'
                raise Fault(502, '"%s"이(가) %s(%d). 서버 담당자에게 알려 주세요.' % (system.label, why, e.code))
            except (OSError, ValueError, ssl.SSLError) as e:
                late = isinstance(e, TimeoutError) or isinstance(getattr(e, 'reason', None), TimeoutError)
                raise Fault(504 if late else 502, '"%s"%s' % (system.label, '이(가) 제때 답하지 않았어요.' if late else '에 이 서버가 닿지 못했어요. 서버 담당자에게 알려 주세요.'))
        finally:
            self.room.release()

    @staticmethod
    def _read(r, kind, timeout):
        """다 읽는다. 흘려보내는 답(text/event-stream)은 물은 것의 답이 오면 그만 읽는다"""
        stream, data, until = kind.lower().startswith('text/event-stream'), b'', time.monotonic() + timeout
        while True:
            part = r.readline(LIMIT + 1) if stream else r.read(65536)
            data += part
            if len(data) > LIMIT:
                raise Fault(502, '답이 너무 커서 멈췄어요. 범위를 줄여 주세요.')
            if not part or (stream and part in (b'\n', b'\r\n') and re.search(rb'"(result|error)"\s*:', data)):
                return data
            if time.monotonic() > until:
                raise Fault(504, '제때 답하지 않았어요.')
