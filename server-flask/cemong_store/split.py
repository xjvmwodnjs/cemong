"""조직 기능을 켜고 끈다(python serve.py org …). 켤 때는 쌓여 있던 기록을 과제마다 한 파일이 되게 나눠 담는다.

줄의 내용은 바꾸지 않는다. 앞줄과 이어지는 표시(sum)만 새 파일에 맞게 다시 잇는다(app/main/ledger/log.js의 sumOf와 같은 셈).
"""
import csv
import hashlib
import io
import json
import os
import re
import secrets
import shutil

from .board import SHELVES
from .disk import MARK, SPLITTING, known, names_in, read_bytes, remove, retry, swap
from .org import tidy_units
from .jsonfile import write_json
from .store import FILE_MAX, NAME

OLD, NEW = 'log.before-org', 'log.org-new'
ROLE = {'': 'member', '담당자': 'member', '과제담당자': 'member', '파트장': 'lead', '그룹장': 'lead', '팀장': 'lead', '스태프': 'staff', '스탭': 'staff'}
COLUMNS = ('로그인', '그룹', '파트', '역할')
SUM = re.compile(r'"sum":"[^"]*"\}\s*$')


def _hash(text):
    return hashlib.sha256(text.encode('utf-8', 'surrogatepass')).hexdigest()[:32]


def _events(store):
    """(사람, 달, 줄, 사건)의 목록. 읽을 수 없는 줄은 옮기지 못하고 옛 폴더에만 남는다"""
    out, lost = [], 0
    for name in sorted(x['name'] for x in store.all()):
        person, month, _ = NAME.fullmatch(name).groups()
        for raw in (read_bytes(store.file_of(name)) or b'').decode('utf-8', 'replace').split('\n'):
            if not raw.strip():
                continue
            try:
                e = json.loads(raw)
                if isinstance(e['clock'], bool) or not isinstance(e['clock'], int) or not all(isinstance(e[k], str) for k in ('id', 'at', 'op', 'on', 'body')):
                    raise ValueError
            except (ValueError, KeyError, TypeError):
                lost += 1
                continue
            out.append((person, month, raw, e))
    return out, lost


def _top(project, merged, known_):
    """합쳐 둔 것을 따라가 대표 과제로. 서로 반대로 합쳤으면 번호가 앞선 쪽(app/main/ledger/service.js의 root와 같다)"""
    past = []
    while project in merged and merged[project][1] in known_ and project not in past:
        past.append(project)
        project = merged[project][1]
    return min(past[past.index(project):]) if project in past else project


def plan(store):
    """(새로 적을 파일들, 과제마다 만든 사람, 옮기지 못한 줄 수)"""
    events, lost = _events(store)
    home = {}  # 기록 → 마지막으로 놓인 과제. 과제를 옮긴 기록은 모든 줄이 지금 과제의 파일로 간다
    for person, _, _, e in events:
        to = e['set'].get('project') if isinstance(e.get('set'), dict) else None
        at = (e['clock'], person, e['id'])
        if e['op'].startswith('record.') and isinstance(to, str) and (e['on'] not in home or home[e['on']][0] < at):
            home[e['on']] = (at, to)
    made, first, files, sums, merged = {}, {}, {}, {}, {}
    for person, month, raw, e in events:
        whole = e['op'].startswith('project.')
        project = e['on'] if whole else home.get(e['on'], (0, e.get('in')))[1]
        name = '%s/%s~%s.jsonl' % (person, month, project)
        if not isinstance(project, str) or not NAME.fullmatch(name):
            lost += 1
            continue
        if e['op'] == 'project.add' and (project not in made or (e['clock'], person) < made[project]):
            made[project] = (e['clock'], person)
        first.setdefault(project, person)
        if e['op'] == 'project.merge' and isinstance(e.get('set'), dict) and (project not in merged or merged[project][0] < (e['clock'], person, e['id'])):
            merged[project] = ((e['clock'], person, e['id']), e['set'].get('into'))
        kept = (e.get('in') or '') if whole else project
        sums[name] = _hash('\n'.join([sums.get(name) or _hash('cemong-ledger\n' + name), e['id'], str(e['clock']), e['at'], e['op'], e['on'], kept, e['body']]))
        if (whole or e.get('in') == project) and SUM.search(raw):
            line = SUM.sub(lambda _, s=sums[name]: '"sum":"%s"}' % s, raw)
        else:
            line = json.dumps(dict(e, sum=sums[name], **({} if whole else {'in': project})), separators=(',', ':'))
        files.setdefault(name, []).append(line + '\n')
    by = {p: made[p][1] if p in made else first[p] for p in first}
    scopes = {p: {'at': '', 'by': by[_top(p, merged, by)]} for p in first}  # 합쳐 둔 과제는 합쳐진 쪽과 같은 곳에 보여야 기록이 빠지지 않는다
    return {n: ''.join(lines).encode('utf-8', 'surrogatepass') for n, lines in files.items()}, scopes, lost


def _flag(store, on):
    """저장 폴더의 표시에도 적어 둔다. org.json만 사라졌을 때 모두에게 열리지 않게 한다"""
    file = os.path.join(store.dir, MARK)
    v = json.loads(read_bytes(file).decode('utf-8'))
    v.pop('org', None)
    swap(file, json.dumps(dict(v, org=True) if on else v, ensure_ascii=False).encode('utf-8'))


def _undo(store, org):
    """나누다 멈춘 것을 처음으로 되돌린다. 옛 폴더가 있으면 그것이 진짜다"""
    old, new = os.path.join(store.dir, OLD), os.path.join(store.dir, NEW)
    if os.path.isdir(old):
        if os.path.isdir(store.log):
            retry(lambda: shutil.rmtree(store.log))
        retry(lambda: os.rename(old, store.log))
    if os.path.isdir(new):
        retry(lambda: shutil.rmtree(new))
    _flag(store, False)
    remove(org.file.file)
    remove(os.path.join(store.dir, SPLITTING))


def _posts(store):
    """올려 둔 이슈와 팀 지식의 이름. 올린 사람이 자리를 받으면 그 조직에 보인다"""
    out = {}
    for shelf in SHELVES:
        base = os.path.join(store.dir, shelf)
        for d in names_in(base):
            for f in names_in(os.path.join(base, d)) if known(d) else []:
                if f.endswith('.json') and known(f[:-5]):
                    out['%s/%s/%s' % (shelf, known(d), known(f[:-5]))] = ''
    return out


def turn_on(store, org, team='우리 팀'):
    half = os.path.join(store.dir, SPLITTING)
    if os.path.exists(half):
        _undo(store, org)
    if org.data() is not None:
        raise ValueError('이미 켜져 있어요.')
    if not org.people.admins.all():
        raise ValueError('관리자부터 정해요. 조직장 신청을 확인할 사람이 있어야 해요. python serve.py admin code 로 코드를 만들어 그 사람의 CE몽에 넣거나, config.json의 managers에 로그인 이름을 적어요.')
    old, new = os.path.join(store.dir, OLD), os.path.join(store.dir, NEW)
    if os.path.isdir(old):
        raise ValueError('예전에 나눌 때 남긴 %s 폴더가 있어요. 확인이 끝났으면 지우고 다시 해요.' % OLD)
    files, scopes, lost = plan(store)
    big = [n for n, data in files.items() if len(data) > FILE_MAX]
    if big:
        raise ValueError('한 달치가 너무 큰 파일이 있어요: ' + big[0])
    with open(half, 'w'):
        pass
    try:
        if os.path.isdir(new):
            retry(lambda: shutil.rmtree(new))
        os.makedirs(new)
        for name, data in files.items():
            file = store.file_of(name, new)
            os.makedirs(os.path.dirname(file), exist_ok=True)
            swap(file, data)
        retry(lambda: os.rename(store.log, old))
        retry(lambda: os.rename(new, store.log))
        write_json(org.file.file, {'schema': 1, 'units': tidy_units([{'id': 'team', 'name': team, 'up': ''}]), 'seats': {}, 'asks': {}, 'scopes': scopes, 'posts': _posts(store)})
        _flag(store, True)
        remove(half)
    except Exception:
        _undo(store, org)
        raise
    finally:
        store.listing.changed()
    return {'files': len(files), 'projects': len(scopes), 'lost': lost}


def mend(store, org):
    """org.json을 옛 백업으로 되돌린 뒤, 그사이에 생긴 과제의 자리를 다시 적는다. 안 하면 만든 사람과 관리자에게만 보이고 더 적을 수도 없다"""
    found = {}
    for x in store.all():
        person, _, project = NAME.fullmatch(x['name']).groups()
        if x['size'] and project:
            found.setdefault(project, []).append((person, x['name']))
    with org.changing() as v:
        lost = [p for p in found if p not in v['scopes']]
        for p in lost:
            by = next((person for person, name in found[p] if b'"op":"project.add"' in (read_bytes(store.file_of(name)) or b'')), found[p][0][0])
            v['scopes'][p] = {'at': org.home(v, org.people.owner_of(by)), 'by': by}
        for key in _posts(store):
            if key not in v['posts']:
                v['posts'][key] = org.home(v, org.people.owner_of(key.split('/')[1]))
    return len(lost)


def turn_off(store, org):
    """기록 파일은 나뉜 채로 둔다. 새 판의 CE몽은 두 모양을 다 읽는다"""
    if org.data() is None:
        raise ValueError('켜져 있지 않아요.')
    _flag(store, False)
    remove(org.file.file)
    store.listing.changed()


def read_people(file):
    """명단(CSV)을 읽어 (로그인, 그룹, 파트, 역할)로"""
    data = read_bytes(file)
    if data is None:
        raise ValueError('명단 파일이 없어요: ' + file)
    try:
        text = data.decode('utf-8-sig')
    except ValueError:
        text = data.decode('cp949', 'replace')  # 엑셀이 그냥 CSV로 저장한 것
    rows = [[c.strip() for c in row] for row in csv.reader(io.StringIO(text))]
    if not rows or '로그인' not in rows[0]:
        raise ValueError('첫 줄에 칸 이름을 적어요: ' + ', '.join(COLUMNS))
    out = []
    for n, row in enumerate(rows[1:], 2):
        r = dict(zip(rows[0], row))
        login, group, part, role = (r.get(k, '') for k in COLUMNS)
        if not any((login, group, part, role)):
            continue
        want = role.replace(' ', '')
        fits = {'파트장': part, '그룹장': group and not part, '팀장': not group, '스태프': not group, '스탭': not group}.get(want, group)
        if not login or want not in ROLE or (part and not group) or not fits:
            raise ValueError('%d번째 줄을 고쳐 주세요. 담당자는 그룹(과 파트), 파트장은 그룹과 파트, 그룹장은 그룹만 적고, 팀장과 스태프는 둘 다 비워요.' % n)
        out.append((login, group, part, ROLE[want]))
    return out


def seat_all(org, rows, mark):
    """명단대로 조직도를 늘리고 자리를 준다. mark는 로그인 이름을 섞는 함수"""
    with org.changing() as v:
        have = {(u['up'], u['name']): u['id'] for u in v['units']}
        root, before, seen = have[next(k for k in have if not k[0])], len(have), set()

        def unit(name, up):
            if not name:
                return up
            name = name[:40]
            if (up, name) not in have:
                have[(up, name)] = 'u-' + secrets.token_hex(5)
                v['units'].append({'id': have[(up, name)], 'name': name, 'up': up})
            return have[(up, name)]
        for login, group, part, role in rows:
            who = mark(login)
            org.seat(v, who, unit(part, unit(group, root)), role, also=who in seen)  # 같은 로그인이 두 번 나오면 겸임이다
            seen.add(who)
        v['units'] = tidy_units(v['units'])
    return {'people': len(seen), 'units': len(have) - before}
