"""CE몽 과제 저장 서버(Flask판)의 명령. 설정은 이 파일 옆의 config.json(다른 파일이면 --config=파일), 자세한 것은 docs/FLASK.md"""
import os
import shutil
import signal
import subprocess
import sys
import time
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

HELP = """CE몽 과제 저장 서버 (Flask판)
처음 한 번
  python serve.py init              저장 폴더를 준비하기 (공유 스토리지를 붙인 뒤에 해요)
  python serve.py check             저장 폴더와 잠금이 제대로 되는지 시험하기
켜기 (사내 Flask 앱에 끼웠거나 wsgi.py로 켜면 쓰지 않아요)
  python serve.py start             서버 켜기 (끄기는 Ctrl+C)
살피고 관리하기. 서버를 켜 둔 채로 해도 돼요. 서버와 같은 계정으로 실행해요
  python serve.py status            파일 수와 크기, 맡은 서버
  python serve.py token add 이름표 …   들어올 때 쓸 키 만들기 (한 번만 보여 줘요. 여러 개도 돼요)
  python serve.py token list        만든 키의 번호와 이름표 보기
  python serve.py token drop 번호   키 없애기
  python serve.py pair 사람번호 로그인  사람 번호의 주인을 정하기 (로그인을 비우면 풀기)
  python serve.py who 로그인        접속 기록에서 이 사람을 찾을 때 쓰는 번호 보기
관리자 (앱의 팀 보관함 → 관리에서도 돼요. 관리자가 아무도 없을 때는 여기서 다시 시작해요)
  python serve.py admin list        지금 관리자 보기
  python serve.py admin code        관리자가 될 사람에게 줄 코드 만들기 (3일, 한 번). CE몽 대화창에 붙여 넣으면 돼요
  python serve.py admin add 로그인   로그인 이름을 알 때 바로 정하기
  python serve.py admin drop 로그인  관리자에서 빼기
들어올 수 있는 사람 (docs/LOGIN.md. 앱의 팀 보관함 → 관리에서도 돼요)
  python serve.py entry check [아이디]   사내 로그인 파일(site_login.py)을 살피고, 임직원 정보를 찾아보기
  python serve.py entry list        명단과 기다리는 요청 보기
  python serve.py entry add 아이디 …  허용하기 (메일 주소도 돼요)
  python serve.py entry drop 아이디   빼기. 바로 못 들어와요
백업과 되살리기 (작은 백업은 날마다 저절로, 전체 백업은 config.json의 backupDir을 적으면 저절로)
  python serve.py backup [폴더]      지금 전체 백업하기
  python serve.py restore           되살릴 수 있는 것 보기
  python serve.py restore org.json [날짜]   파일 하나 되돌리기 (서버를 끄고)
  python serve.py restore 백업.zip   새로 준비한 빈 저장 폴더에 모두 되살리기 (서버를 끄고)
회사 시스템을 서버에서 한 번 이어 모두가 쓰게 하기 (docs/RELAY.md)
  python serve.py systems           systems.json에 적은 것을 살피고 하나씩 불러 보기
조직별로 나눠 보기 (docs/ORG.md. on과 off는 서버를 끄고 해요)
  python serve.py org on [팀 이름]   켜기. 쌓인 기록을 과제별로 나눠 담아요
  python serve.py org people 명단.csv  조직도와 자리를 한 번에 넣기 (로그인, 그룹, 파트, 역할)
  python serve.py org status        조직과 자리, 기다리는 신청 보기
  python serve.py org off --yes     끄기. 모두가 모두의 것을 보게 돼요
옮겨 담기
  python serve.py import 폴더       팀 공유 폴더나 ledger.cmd backup의 사본을 옮겨 담기 (빈 저장 폴더에만)
  python serve.py seal              아직 주인이 없는 번호(떠난 사람)를 잠그기"""


def start(server, app):
    try:
        import waitress
    except ImportError:
        print('waitress가 없어요. pip install waitress 를 하거나, 사내에서 쓰는 WSGI 서버로 wsgi.py를 켜요(docs/FLASK.md).')
        return 1
    c = server.config
    server.store.alive()
    server.store.tidy()
    other = server.lease.other()
    if other:
        print('다른 서버(%s)가 이 저장 폴더를 쓰고 있어요. 먼저 꺼요. 방금 껐으면 1분 뒤에 다시 해요.' % other.get('host'))
        return 1
    keys = len(server.tokens.list())
    how = {'token': '키 %d개%s' % (keys, '' if keys else ' (python serve.py token add 이름표 로 만들어요)'),
           'proxy': '프록시가 넣는 %s 헤더' % c['auth'].get('header', 'x-remote-user'), 'none': '없음(이 서버에서 시험할 때만)',
           'sso': '사내 로그인 (%s), 허용한 사람 %d명' % (os.path.basename(c['auth'].get('file') or ''), server.entry.look()['in'])}[c['auth']['type']]
    # waitress는 연결을 100개까지만 받는다. 그대로 두면 팀이 크거나 프록시가 연결을 잡고 있을 때 나머지가 2분씩 기다린다.
    # Windows의 select는 512개까지만 살필 수 있다.
    many = {'connection_limit': 480} if os.name == 'nt' else {'connection_limit': 900, 'asyncore_use_poll': True}
    made = waitress.create_server(app, host=c['host'], port=c['port'], threads=16, channel_timeout=120, max_request_body_size=64 * 1024 * 1024, ident=None, **many)
    port = getattr(made, 'effective_port', c['port'])
    print('과제 저장 서버가 켜졌어요: http://%s:%s%s\n저장하는 곳: %s\n로그인: %s' % (c['host'], port, c['basePath'], c['dataDir'], how), flush=True)
    if not c['managers']:
        print('managers가 비어 있어요. 팀 설정을 처음 저장하는 사람이 관리자가 돼요.', flush=True)

    def stop(*_):
        raise SystemExit(0)
    signal.signal(signal.SIGTERM, stop)
    if hasattr(signal, 'SIGBREAK'):
        signal.signal(signal.SIGBREAK, stop)
    try:
        made.run()
    except (KeyboardInterrupt, SystemExit):
        pass
    finally:
        made.close()
        try:
            server.lease.release()
        except Exception:
            pass
    return 0


def check(server, file):
    """저장 폴더가 이 서버의 일을 감당하는지. 임시 폴더를 하나 만들어 보고 지운다"""
    from cemong_store.disk import digest, names_in, read_bytes, stamp, swap
    root = server.config['dataDir']
    bad = []

    def step(label, run):
        try:
            why = run()
        except Exception as e:
            why = '%s %s' % (type(e).__name__, e)
        print('%s %s%s' % ('막힘 ' if why else '좋음 ', label, ': ' + why if why else ''))
        if why:
            bad.append(label)

    def marked():
        server.store.alive()
        return ''
    step('저장 폴더의 표시 (%s)' % root, marked)
    if bad:
        print('처음이면 python serve.py init 을 먼저 해요. 쓰던 폴더라면 공유 스토리지가 붙어 있는지 봐요.')
        return 1
    area = os.path.join(root, '.check-' + uuid.uuid4().hex[:8])
    one = os.path.join(area, 'one')
    try:
        def write():
            os.mkdir(area)
            swap(one, '첫 글'.encode())
            return '' if read_bytes(one) == '첫 글'.encode() else '적은 것과 읽은 것이 달라요'

        def change():
            before = stamp(one)
            swap(one, '둘째'.encode())
            if read_bytes(one) != '둘째'.encode():
                return '바꾼 뒤에도 옛 글이 읽혀요'
            return '' if stamp(one)[0] != before[0] else '파일이 바뀐 것을 알아볼 수 없어요(시각·크기·번호가 그대로)'

        def add():
            data = os.urandom(300000)
            for part in (data[:100000], data[100000:]):
                with open(os.path.join(area, 'two'), 'ab') as f:
                    f.write(part)
                    f.flush()
                    os.fsync(f.fileno())
            with open(os.path.join(area, 'two'), 'r+b') as f:
                os.ftruncate(f.fileno(), 200000)
            return '' if digest(read_bytes(os.path.join(area, 'two'))) == digest(data[:200000]) else '이어 적은 것이 달라요'

        def listed():
            for i in range(50):
                with open(os.path.join(area, 'n%d' % i), 'wb'):
                    pass
            if len(names_in(area)) != 52:
                return '방금 만든 파일이 목록에 안 보여요'
            for i in range(50):
                os.unlink(os.path.join(area, 'n%d' % i))
            return '' if len(names_in(area)) == 2 else '지운 파일이 목록에 남아 있어요'

        def clock():
            with open(os.path.join(area, 'now'), 'wb') as f:
                f.write(b'x')
            gap = os.stat(os.path.join(area, 'now')).st_mtime - time.time()
            return '' if abs(gap) < 120 else '스토리지와 이 서버의 시계가 %d초 달라요. 시계를 맞춰요' % gap

        def speed():
            began = time.monotonic()
            for i in range(20):
                swap(one, b'%d' % i)
            ms = (time.monotonic() - began) * 50
            print('     한 번 적는 데 %.0fms%s' % (ms, ' (느린 편이에요. 스토리지까지의 길을 봐요)' if ms > 200 else ''))
            return ''

        def lock():
            with server.locks.hold('check'):
                r = subprocess.run([sys.executable, os.path.join(HERE, 'serve.py'), '--config=' + file, '_lock'], capture_output=True)
                if r.returncode != 7:
                    return '다른 프로세스가 잠금을 뚫었어요(%s). 설정의 lockDir을 이 서버의 디스크에 있는 폴더로 바꿔요' % r.returncode
            r = subprocess.run([sys.executable, os.path.join(HERE, 'serve.py'), '--config=' + file, '_lock'], capture_output=True)
            return '' if r.returncode == 0 else '잠금이 풀리지 않아요(%s)' % r.returncode

        def alone():
            v = server.lease.other()
            return '다른 서버(%s)가 이 저장 폴더를 쓰고 있어요. 한 대만 켜야 해요' % v.get('host') if v else ''
        step('적고 읽기', write)
        step('통째로 바꿔 끼우기', change)
        step('이어 적기', add)
        step('목록', listed)
        step('시계', clock)
        step('빠르기', speed)
        step('워커끼리 줄 서기 (%s)' % server.locks.folder, lock)
        step('이 폴더를 쓰는 서버가 하나인지', alone)
        free = shutil.disk_usage(root).free / 1024 ** 3
        step('빈 자리 %.0fGB' % free, lambda: '' if free > 1 else '자리가 1GB도 안 남았어요')
    finally:
        shutil.rmtree(area, ignore_errors=True)
    print('\n고칠 것이 있어요: ' + ', '.join(bad) if bad else '\n모두 좋아요. 서버를 켠 뒤 CE몽 PC에서 ledger.cmd check로 한 번 더 봐요.')
    return 1 if bad else 0


def org(server, args, login):
    from cemong_store import split
    what, rest = (args[0] if args else ''), args[1:]
    if what == 'status':
        v = server.org.data()
        if v is None:
            print('조직 기능이 꺼져 있어요. 모두가 모두의 기록을 봐요.')
            return 0
        names = {'member': '담당자', 'lead': '조직장', 'staff': '스태프'}
        tree = server.org.tree(v)
        for u in sorted(v['units'], key=lambda u: [x['name'] for i in reversed(tree.above(u['id'])) for x in v['units'] if x['id'] == i]):
            seats = [s for all_ in v['seats'].values() for s in all_ if s['unit'] == u['id']]
            count = ', '.join('%s %d명' % (names[r], sum(s['role'] == r for s in seats)) for r in names if any(s['role'] == r for s in seats))
            print('%s%s%s' % ('  ' * (len(tree.above(u['id'])) - 1), u['name'], ': ' + count if count else ''))
        lone = sum(not s['at'] for s in v['scopes'].values())
        print('기다리는 신청 %d건 · 과제 %d개%s' % (len(v['asks']), len(v['scopes']), ' (그중 %d개는 만든 사람의 자리가 아직 없어 그 사람과 관리자만 봐요)' % lone if lone else ''))
        return 0
    server.lease.take()
    if what == 'on' and len(rest) <= 1:
        r = split.turn_on(server.store, server.org, *rest)
        print('켰어요. 과제 %d개의 기록을 파일 %d개로 나눠 담았어요.%s\n옛 폴더는 %s에 남겨 뒀어요. 확인이 끝나면 지워요.\n이제 서버를 켜기 전에 python serve.py org people 명단.csv 로 자리를 넣거나, 서버를 켜고 각자 신청하게 해요.' % (
            r['projects'], r['files'], ' 읽을 수 없는 줄 %d개는 옮기지 못했어요.' % r['lost'] if r['lost'] else '', os.path.join(server.config['dataDir'], split.OLD)))
        return 0
    if what == 'people' and len(rest) == 1:
        r = split.seat_all(server.org, split.read_people(os.path.abspath(rest[0])), lambda v: server.people.mark(login(v)))
        print('%d명의 자리를 정했어요. 새로 만든 조직 %d개. 명단에는 로그인 이름이 있으니 이제 지워요.' % (r['people'], r['units']))
        return 0
    if what == 'off':
        if rest != ['--yes']:
            print('끄면 모두가 모두의 기록을 보게 되고, 정해 둔 자리와 보이는 곳이 지워져요. 정말이면 python serve.py org off --yes')
            return 1
        split.turn_off(server.store, server.org)
        print('껐어요. 이제 모두가 모두의 기록을 봐요.')
        return 0
    print(HELP)
    return 1


def admin(server, args, login):
    admins, what = server.people.admins, args[0] if args else 'list'
    if what == 'list' and len(args) <= 1:
        rows = admins.rows()
        print('\n'.join('%s  %s%s' % (r['id'][:12], r['alias'] or '(아직 별명을 몰라요)', '  설정 파일에 적힌 사람' if r['from'] == 'config' else '  %s부터' % r['at']) for r in rows) or '관리자가 아직 없어요. python serve.py admin code 로 첫 관리자를 정해요.')
        if len(rows) == 1:
            print('한 명뿐이에요. 그 사람이 없어도 되게 한 명 더 정해 두면 좋아요.')
        return 0
    if what not in ('code', 'add', 'drop') or len(args) != (1 if what == 'code' else 2):
        print(HELP)
        return 1
    server.lease.take()
    if what == 'code':
        print('%s\n관리자가 될 사람에게 직접 전해요. 그 사람의 CE몽 대화창에 붙여 넣으면 관리자가 돼요. 3일 동안 한 번만 쓸 수 있어요.' % admins.make_code())
        return 0
    who = server.people.mark(login(args[1]))
    if what == 'add':
        admins.grant(who)
        server.people.crown(add=server.people.ids_of(who))
        admins.note('admin', by='서버 담당')
        print('관리자로 정했어요. 그 사람의 CE몽이 다음에 맞출 때 "관리"가 보여요.')
        return 0
    if not admins.has(who):
        print('관리자가 아니에요.')
        return 1
    name = admins.name_of(who)
    admins.drop(who)
    server.people.crown(drop=server.people.ids_of(who))
    admins.note('unadmin', by='서버 담당', who=name)
    print('관리자에서 뺐어요.')
    return 0


def entry(server, args):
    from cemong_store.entry import account_of, accounts_in
    e, what, names = server.entry, args[0] if args else 'list', args[1:]
    if what == 'check' and len(names) <= 1:
        if not e.site:
            print('사내 로그인 파일을 쓰지 않는 설정이에요. config.json의 auth를 {"type": "sso"}로 적어요(docs/LOGIN.md).')
            return 1
        print('좋음  sign_in 함수가 있어요: %s' % e.site.file)
        members = e.site.members()
        print('%s' % ('좋음  기존 사이트의 명단에서 %d명을 읽었어요.' % len(members) if members else '안내  기존 사이트의 명단(members)은 쓰지 않아요. 관리자가 허용한 사람만 들어와요.'))
        if not e.auth.get('domains'):
            print('안내  auth.domains를 비워 뒀어요. 협력사처럼 메일 뒷부분이 다른 사람도 같은 로그인을 쓰면, 아이디가 겹치지 않게 회사 메일의 뒷부분을 적어요.')
        if not names:
            print('안내  python serve.py entry check 내아이디 로 임직원 정보도 찾아봐요.')
            return 0
        got = e.site.person(account_of(names[0]))
        print('\n'.join('%s  %s: %s' % ('좋음' if got.get(k) else '없음', label, got.get(k) or '못 찾았어요') for k, label in (('name', '이름'), ('rank', '직급(관리자에게만 보여요)'), ('dept', '부서(추천으로만 써요)'))))
        return 0 if got.get('name') else 1
    if what == 'list' and not names:
        rows = e.data()['rows']
        said = {'in': '들어옴', 'wait': '기다림', 'no': '거절'}
        print('\n'.join('%s  %s  %s' % (said.get(r.get('state'), '?'), a, r.get('name', '')) for a, r in sorted(rows.items(), key=lambda x: x[1].get('state') != 'wait')) or '명단이 비어 있어요.')
        return 0
    if what not in ('add', 'drop') or not names:
        print(HELP)
        return 1
    server.lease.take()
    if what == 'add':
        found, strange = accounts_in('\n'.join(names))
        fresh = e._put([(a, e._info(a)) for a in found], '서버 담당')
        print('허용했어요: %d명%s' % (len(fresh), ' · 이미 있던 사람 %d명' % (len(found) - len(fresh)) if len(found) > len(fresh) else ''))
        if strange:
            print('아이디로 볼 수 없어 넘긴 것: ' + ', '.join(strange[:10]))
        return 0
    for a in map(account_of, names):
        e.remove(a, '서버 담당')
    print('뺐어요. 이제 들어올 수 없어요.')
    return 0


def restore(server, args):
    from cemong_store import split
    from cemong_store.keep import SMALL, ZIP
    keep = server.keep
    if not args:
        print('파일 하나 되돌리기 (python serve.py restore 이름 [날짜])')
        print('\n'.join('  %-12s %s' % (n, ', '.join(keep.dates(n)[:8]) or '백업 없음') for n in SMALL))
        full = sorted((f for f in (os.listdir(keep.folder) if keep.folder and os.path.isdir(keep.folder) else []) if ZIP.fullmatch(f)), reverse=True)
        print('전체 백업 (%s)\n%s' % (keep.folder or 'config.json의 backupDir을 적으면 날마다 만들어요', '\n'.join('  ' + f for f in full[:8]) or '  아직 없어요'))
        return 0
    if len(args) > 2:
        print(HELP)
        return 1
    server.lease.take()
    if args[0].lower().endswith('.zip'):
        print('파일 %d개를 되살렸어요. 이제 서버를 켜요. 팀원의 CE몽은 그대로 이어져요.' % keep.unpack(os.path.abspath(args[0])))
        return 0
    date, kept = keep.bring_back(*args)
    print('%s을 %s의 것으로 되돌렸어요.%s' % (args[0], date, ' 바꾸기 전의 것은 %s에 있어요.' % kept if kept else ''))
    if args[0] == 'org.json':
        n = split.mend(server.store, server.org)
        if n:
            print('그사이에 생긴 과제 %d개는 만든 사람의 조직에 보이게 했어요.' % n)
        print('백업한 뒤에 바뀐 자리는 옛것이에요. 관리 화면의 최근 바뀐 일을 보고 다시 맞춰요.')
    return 0


def systems(server):
    """서버에서 이어 둔 회사 시스템을 하나씩 불러 본다. 열쇠와 답은 보여 주지 않는다"""
    relay = server.relay
    found = relay.load()
    if not relay.file or not os.path.exists(relay.file):
        print('아직 이어 둔 시스템이 없어요. systems.example.json을 systems.json으로 복사해 적어요.\n적는 곳: %s\n방법: docs/RELAY.md' % relay.file)
        return 0
    stuck = len(relay.bad)
    for line in relay.bad:
        print('고칠 것 ' + line)
    for s in found.values():
        why = relay.probe(s)
        stuck += bool(why)
        out = [t['name'] for t in s.tools.values() if t['risk'] != 'off']
        print('%s %s(%s) · 도구 %d개: %s%s' % ('막힘 ' if why else '좋음 ', s.label, s.id, len(out), ', '.join(out) or '없음', '\n      ' + why if why else ''))
        off = [t['name'] for t in s.tools.values() if t['risk'] == 'off']
        if off:
            print('      내보내지 않는 도구: %s (바꾸는 도구는 write를 true로 적어야 내보내요)' % ', '.join(off))
    if not stuck:
        print('다 좋아요. 사람들의 CE몽에는 30분 안에 저절로 나타나요. 새로 깔 것은 없어요.')
    return 1 if stuck else 0


def main(argv):
    option = next((a for a in argv if a.startswith('--config=')), None)
    file = os.path.abspath(option[9:]) if option else os.path.join(HERE, 'config.json')
    args = [a for a in argv if a != option]
    name, args = (args[0] if args else ''), args[1:]
    if name not in ('init', 'check', 'start', 'status', 'token', 'pair', 'who', 'admin', 'backup', 'restore', 'import', 'seal', 'org', 'systems', 'entry', '_lock'):
        print(HELP)
        return 0 if name in ('', 'help') else 1
    if not os.path.exists(file):
        shutil.copyfile(os.path.join(HERE, 'config.example.json'), file)
        print('설정 파일을 만들었어요: %s\ndataDir에 저장할 폴더(공유 스토리지를 붙인 경로)를 적고 같은 명령을 다시 해요.' % file)
        return 1
    from cemong_store.config import read_config
    from cemong_store.web import Server, create_app
    config = read_config(file, standalone=name == 'start')
    if name == 'start':
        app = create_app(file)
        return start(app.cemong, app)
    server = Server(config, login=lambda: None)
    if name == '_lock':  # check가 부른다. 다른 프로세스가 잡은 잠금을 기다리지 않고 알린다
        from cemong_store.disk import Fault
        server.locks.WAIT = 0.3
        try:
            with server.locks.hold('check'):
                return 0
        except Fault:
            return 7
    if name == 'init':
        if not os.path.isdir(config['dataDir']):
            print('저장 폴더가 없어요: %s\n공유 스토리지가 붙어 있는지 보고, 폴더를 먼저 만들어요.' % config['dataDir'])
            return 1
        server.init()
        print('저장 폴더를 준비했어요: %s\n이제 python serve.py check 로 시험해 봐요.' % config['dataDir'])
        if not server.people.admins.all():
            print('그다음 python serve.py admin code 로 첫 관리자를 정해요.')
        return 0
    if name == 'check':
        return check(server, file)
    if not os.path.isfile(os.path.join(config['dataDir'], 'cemong-store.json')):
        server.store.alive()  # 까닭을 말하고 멈춘다
    if name == 'status':
        files = [x for x in server.store.all() if x['size']]
        v = server.lease.other()
        count = server.people.count()
        print('기록 파일 %d개, %.1fMB · 짝지은 번호 %d개, 잠근 번호 %d개 · 키 %d개\n저장하는 곳: %s\n잠금 폴더: %s%s' % (
            len(files), sum(x['size'] for x in files) / 1048576, count['paired'], count['sealed'], len(server.tokens.list()), config['dataDir'], server.locks.folder,
            '\n다른 서버(%s)가 이 저장 폴더를 쓰고 있어요.' % v.get('host') if v else ''))
        return 0
    if name == 'token':
        what, names = (args[0] if args else ''), args[1:]
        if what == 'add' and names:
            for label in names:
                key, token = server.tokens.add(label)
                print('%s  %s\n  %s' % (key, label, token))
            print('키는 지금만 보여요. 쓰는 사람에게 안전한 방법으로 전하고, CE몽의 설정 → 사내 연결 → 과제 장부 저장소의 비밀 칸에 넣게 해요.')
            return 0
        if what == 'list':
            print('\n'.join('%(id)s  %(at)s  %(label)s' % t for t in server.tokens.list()) or '아직 만든 키가 없어요.')
            return 0
        if what == 'drop' and len(names) == 1:
            ok = server.tokens.drop(names[0])
            print('없앴어요. 이제 그 키로 들어올 수 없어요.' if ok else '그런 번호는 없어요. token list로 봐요.')
            return 0 if ok else 1
        print(HELP)
        return 1

    def login(v):
        if v and config['auth']['type'] == 'sso':
            from cemong_store.entry import account_of
            return account_of(v)
        return 'token:' + v.replace('token:', '', 1) if v and config['auth']['type'] == 'token' else v
    if name == 'who' and len(args) == 1:
        who = server.people.mark(login(args[0]))
        print('접속 기록의 번호: %s\n짝지은 사람 번호: %s' % (who[:12], ', '.join(server.people.ids_of(who)) or '(없음)'))
        return 0
    if name == 'systems':
        return systems(server)
    if name == 'org':
        return org(server, args, login)
    if name == 'entry':
        return entry(server, args)
    if name == 'admin':
        return admin(server, args, login)
    if name == 'restore':
        return restore(server, args)
    if name == 'backup' and len(args) <= 1:
        if not args and not config['backupDir']:
            print('어디에 둘지 적어요. 예: python serve.py backup D:\\cemong-backup\nconfig.json의 backupDir에 적어 두면 날마다 저절로 해요.')
            return 1
        file, n = server.keep.full(*args)
        print('전체 백업을 만들었어요. 파일 %d개\n%s' % (n, file))
        return 0
    server.lease.take()  # 여기부터는 적는 일이다
    if name == 'pair' and 1 <= len(args) <= 2:
        server.people.pair(args[0], login(args[1]) if len(args) > 1 else '')
        print('짝지었어요.' if len(args) > 1 and args[1] else '짝을 풀었어요. 다음에 처음 쓰는 사람과 짝지어져요.')
        return 0
    if name == 'seal':
        n = server.people.seal()
        print('주인이 없던 번호 %d개를 잠갔어요. 이제 관리자만 쓸 수 있어요. 아직 쓰는 사람이 있으면 pair로 풀어요.' % n if n else '잠글 번호가 없어요.')
        return 0
    if name == 'import' and len(args) == 1:
        from cemong_store.move import bring
        r = bring(server.store, args[0])
        done = ['기록 파일 %d개' % r['files']] + (['팀 설정'] if r['info'] else []) + (['이슈와 팀 지식 %d개' % r['items']] if r['items'] else [])
        print('옮겨 담았어요: %s. 팀원 PC에서 ledger.cmd verify로 확인해요.' % ', '.join(done))
        left = [i for i in r['bosses'] if not server.people.owner_of(i)]
        if left:
            print('관리자 번호부터 짝지어요. 안 하면 그 사람의 쓰기가 막혀요(설정의 managers에 적힌 사람은 안 해도 돼요).\n' + '\n'.join('  python serve.py pair %s 로그인' % i for i in left))
        return 0
    print(HELP)
    return 1


if __name__ == '__main__':
    for out in (sys.stdout, sys.stderr):
        if hasattr(out, 'reconfigure'):
            out.reconfigure(encoding='utf-8', errors='replace')
    try:
        sys.exit(main(sys.argv[1:]))
    except KeyboardInterrupt:
        sys.exit(1)
    except Exception as e:
        print(getattr(e, 'message', None) or str(e) or type(e).__name__, file=sys.stderr)
        sys.exit(2)
