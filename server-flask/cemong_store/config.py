"""설정을 읽고, 위험한 조합이면 켜지 않는다."""
import json
import os
import re

LOCAL = ('127.0.0.1', '::1', 'localhost')
DEFAULTS = {'dataDir': '', 'lockDir': '', 'auth': {'type': 'token'}, 'managers': [], 'accessLog': True, 'backupDir': '', 'systems': '',
            'host': '127.0.0.1', 'port': 43200, 'basePath': '/api/v1', 'plainHttp': False}


def _texts(v):
    return isinstance(v, list) and all(isinstance(x, str) and x.strip() for x in v)


def check(raw, base='', standalone=False):
    """raw를 살펴 빠진 칸을 채운다. standalone이면 혼자 켜는 서버의 주소까지 본다"""
    if not isinstance(raw, dict):
        raise ValueError('서버 설정은 { } 모양이어야 해요.')
    c = dict(DEFAULTS, **raw)
    auth = c['auth'] if isinstance(c['auth'], dict) else {}
    bad = []
    strange = [k for k in raw if k not in DEFAULTS] + ['auth.' + k for k in auth if k not in ('type', 'header', 'from')]
    if strange:
        bad.append('모르는 칸이 있어요: ' + ', '.join(strange))
    if not isinstance(c['dataDir'], str) or not c['dataDir'].strip():
        bad.append('dataDir에 저장할 폴더를 적어요. 공유 스토리지를 붙인 경로도 돼요. 예: /mnt/share/cemong 또는 \\\\\\\\filer.example.internal\\\\cemong')
    if not isinstance(c['lockDir'], str):
        bad.append('lockDir에는 이 서버의 디스크에 있는 폴더를 적어요. 비워 두면 임시 폴더를 써요.')
    if not isinstance(c['backupDir'], str):
        bad.append('backupDir에는 날마다 전체 백업을 둘 폴더를 적어요. 저장 폴더와 다른 디스크가 좋아요. 비워 두면 전체 백업은 하지 않아요.')
    if not isinstance(c['systems'], str):
        bad.append('systems에는 회사 시스템 연결을 적은 파일의 경로를 적어요. 비워 두면 설정 파일 옆의 systems.json을 써요.')
    if auth.get('type') not in ('token', 'proxy', 'app', 'none'):
        bad.append('auth.type은 token, proxy, app, none 가운데 하나예요.')
    if 'header' in auth and not re.fullmatch(r'[A-Za-z0-9-]+', str(auth['header'])):
        bad.append('auth.header에는 프록시가 로그인 이름을 넣는 헤더의 이름을 적어요.')
    if 'from' in auth and not (_texts(auth['from']) and auth['from']):
        bad.append('auth.from에는 프록시의 IP 주소 목록을 적어요. 유닉스 소켓으로 받으면 "unix"라고 적어요.')
    if not _texts(c['managers']):
        bad.append('managers는 따옴표로 묶은 목록이에요. 로그인 이름을 적고, 키 방식이면 키의 번호를 적어요.')
    if standalone:
        if auth.get('type') == 'app':
            bad.append('auth.type "app"은 사내 Flask 앱에 끼울 때만 써요. 혼자 켤 때는 token이나 proxy예요.')
        if not isinstance(c['host'], str) or not c['host']:
            bad.append('host에 이 서버가 받을 주소를 적어요. 이 서버에서만이면 127.0.0.1, 모두에게 열려면 0.0.0.0이에요.')
        if not isinstance(c['port'], int) or isinstance(c['port'], bool) or not 0 <= c['port'] <= 65535:
            bad.append('port는 0~65535 사이의 숫자예요.')
        if not isinstance(c['basePath'], str) or not re.fullmatch(r'(/[A-Za-z0-9_-][A-Za-z0-9_.-]*)+', c['basePath']):
            bad.append('basePath는 /api/v1처럼 적어요.')
        if c['host'] not in LOCAL:
            if auth.get('type') == 'none':
                bad.append('로그인 없이(none) 다른 PC에 열 수 없어요. 시험은 127.0.0.1에서만 해요.')
            if auth.get('type') == 'proxy' and 'from' not in auth:
                bad.append('프록시 방식으로 다른 PC에 열려면 auth.from에 프록시의 IP를 적어요. 안 그러면 누구나 남의 이름으로 들어올 수 있어요.')
            if c['plainHttp'] is not True:
                bad.append('암호화하지 않고 다른 PC에 열려고 해요. 앞에 https 프록시(nginx, IIS 등)를 두고, 그래서 괜찮다면 plainHttp를 true로 적어요.')
    if bad:
        raise ValueError('서버 설정을 고쳐 주세요.\n- ' + '\n- '.join(bad))
    if auth['type'] == 'token':
        c['managers'] = ['token:' + re.sub(r'^token:', '', m) for m in c['managers']]
    c['dataDir'] = os.path.abspath(os.path.join(base, c['dataDir']))
    c['lockDir'] = os.path.abspath(os.path.join(base, c['lockDir'])) if c['lockDir'].strip() else ''
    c['systems'] = os.path.abspath(os.path.join(base, c['systems'].strip() or 'systems.json'))
    c['backupDir'] = os.path.abspath(os.path.join(base, c['backupDir'])) if c['backupDir'].strip() else ''
    return c


def read_config(file, standalone=False):
    with open(file, encoding='utf-8-sig') as f:
        text = f.read()
    try:
        raw = json.loads(text)
    except ValueError as e:
        raise ValueError('설정 파일을 읽지 못했어요. 쉼표와 따옴표를 봐요. 역슬래시(\\)는 두 번 적어요.\n%s\n%s' % (file, str(e)[:160]))
    return check(raw, os.path.dirname(os.path.abspath(file)), standalone)
