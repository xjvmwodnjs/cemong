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
           'proxy': '프록시가 넣는 %s 헤더' % c['auth'].get('header', 'x-remote-user'), 'none': '없음(이 서버에서 시험할 때만)'}[c['auth']['type']]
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
        print('기다리는 신청 %d건 · 과제 %d개%s' % (len(v['asks']), len(v['scopes']), ' (그중 %d개는 만든 사람의 자리가 아직 없어 그 사람과 중앙 담당자만 봐요)' % lone if lone else ''))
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


def main(argv):
    option = next((a for a in argv if a.startswith('--config=')), None)
    file = os.path.abspath(option[9:]) if option else os.path.join(HERE, 'config.json')
    args = [a for a in argv if a != option]
    name, args = (args[0] if args else ''), args[1:]
    if name not in ('init', 'check', 'start', 'status', 'token', 'pair', 'who', 'import', 'seal', 'org', '_lock'):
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
        return 'token:' + v.replace('token:', '', 1) if v and config['auth']['type'] == 'token' else v
    if name == 'who' and len(args) == 1:
        who = server.people.mark(login(args[0]))
        print('접속 기록의 번호: %s\n짝지은 사람 번호: %s' % (who[:12], ', '.join(server.people.ids_of(who)) or '(없음)'))
        return 0
    if name == 'org':
        return org(server, args, login)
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
