"""팀 공유 폴더나 ledger.cmd backup의 사본을 빈 저장 폴더로 옮겨 담는다. 하나라도 이상하면 아무것도 옮기지 않는다."""
import hashlib
import json
import os
import shutil

from .board import ITEM_MAX, NAME as ITEM, SHELVES
from .disk import HALFWAY, folder_of, names_in, read_bytes, remove, retry, swap
from .people import team_of
from .store import FILE_MAX, NAME

EXTRA = (('team.json',), ('releases', 'latest.json'))


def _source(folder):
    def text(file):
        return (read_bytes(file) or b'').decode('utf-8-sig')
    about = json.loads(text(os.path.join(folder, 'about.json')) or 'null')
    base = next((d for d in (folder, os.path.join(folder, 'ledger')) if os.path.isdir(os.path.join(d, 'log'))), None)
    if not base and not any(os.path.isdir(os.path.join(folder, s)) for s in SHELVES):
        raise ValueError('옮길 것을 찾지 못했어요. 팀 공유 폴더나 ledger.cmd backup이 만든 cemong-ledger-… 폴더를 적어요.')
    info = (about.get('info') or '') if about else text(os.path.join(base, 'ledger.json')) if base else ''
    return base and os.path.join(base, 'log'), info, (about or {}).get('files')


def _ledger(log, sums):
    out = []
    for d in names_in(log) if log else []:
        for f in names_in(os.path.join(log, d)):
            name = '%s/%s' % (d, f)
            data = read_bytes(os.path.join(log, d, f)) if NAME.fullmatch(name) else None
            if not data:
                continue
            if len(data) > FILE_MAX:
                raise ValueError('한 달치가 %dMB를 넘는 파일이 있어 아무것도 옮기지 않았어요: %s' % (FILE_MAX // 1048576, name))
            try:
                text = data.decode('utf-8')
            except ValueError:
                text = None
            if text is None or (sums and (sums.get(name) or {}).get('sha256') != hashlib.sha256(data).hexdigest()):
                raise ValueError('상한 파일이 있어 아무것도 옮기지 않았어요: %s\nledger.cmd verify로 살펴봐요.' % name)
            out.append((name, text))
    lost = [n for n in (sums or {}) if n not in {x[0] for x in out}]
    if lost:
        raise ValueError('사본에 빠진 파일이 있어 아무것도 옮기지 않았어요: ' + ', '.join(lost[:5]))
    return out


def _board(folder):
    """이슈, 팀 지식, 팀 이름과 분류표, 새 버전 소식. 앱이 읽지 못할 만큼 큰 파일은 뺀다"""
    out = []
    for shelf in SHELVES:
        for d in names_in(os.path.join(folder, shelf)):
            for f in names_in(os.path.join(folder, shelf, d)):
                if f.endswith('.json') and ITEM.fullmatch('%s/%s' % (d, f[:-5])):
                    data = read_bytes(os.path.join(folder, shelf, d, f))
                    if data and len(data) <= ITEM_MAX:
                        out.append(((shelf, folder_of(d), folder_of(f[:-5]) + '.json'), data))
    for at in EXTRA:
        data = read_bytes(os.path.join(folder, *at))
        if at[0] == 'releases' and b'"sealed"' in (data or b''):
            continue  # release.cmd가 내보낸 것은 파일과 한 벌이다. 옮긴 뒤 새 자리로 다시 내보낸다
        if data and len(data) <= ITEM_MAX:
            out.append((at, data))
    return out


def _wipe(store):
    for x in list(store.all()):
        store.drop(x['name'])
    store.write_info('')
    for shelf in SHELVES:
        folder = os.path.join(store.dir, shelf)
        if os.path.isdir(folder):
            retry(lambda folder=folder: shutil.rmtree(folder))  # 못 지웠으면 멈춘다. 아래의 표시가 남아야 반만 옮겨진 채로 켜지지 않는다
    for at in EXTRA:
        remove(os.path.join(store.dir, *at))
    remove(os.path.join(store.dir, HALFWAY))


def bring(store, folder):
    folder = os.path.abspath(folder)
    halfway = os.path.join(store.dir, HALFWAY)
    if os.path.exists(os.path.join(store.dir, 'org.json')):
        raise ValueError('조직 기능을 켠 서버예요. org off를 하고 옮겨 담은 뒤 다시 켜요.')
    log, info, sums = _source(folder)
    if os.path.exists(halfway):
        _wipe(store)
    if any(x['size'] for x in store.all()):
        raise ValueError('서버에 이미 기록이 있어요. 섞이지 않게 빈 서버에만 옮겨 담아요.')
    if store.read_info():
        raise ValueError('서버에 이미 팀 설정이 있어요. 빈 서버에만 옮겨 담아요.')
    if any(names_in(os.path.join(store.dir, s)) for s in SHELVES):
        raise ValueError('서버에 이미 이슈나 팀 지식이 있어요. 섞이지 않게 빈 서버에만 옮겨 담아요.')
    try:
        bosses = [str(x) for x in team_of(info).get('managers') or []]
    except ValueError:
        raise ValueError('팀 설정(ledger.json)이 깨져 있어 아무것도 옮기지 않았어요. 관리자 PC의 설정 → 팀 보관함에서 팀 설정을 다시 저장한 뒤에 해요.')
    files, items = _ledger(log, sums), _board(folder)  # 먼저 모두 살펴본 뒤에 적는다
    with open(halfway, 'w'):
        pass
    try:
        for name, text in files:
            store.append(name, 0, text)
        if info:
            store.write_info(info)
        for at, data in items:
            file = os.path.join(store.dir, *at)
            os.makedirs(os.path.dirname(file), exist_ok=True)
            swap(file, data)
        remove(halfway)
    except Exception as e:  # 반만 옮겨진 채로 두지 않는다. 옮기기 전에는 비어 있던 서버다
        try:
            _wipe(store)
        except Exception:
            pass  # 못 되돌렸으면 표시가 남아 다음 import가 치운다
        raise ValueError('옮기다 멈춰서(%s) 처음으로 되돌려요. 디스크 여유를 보고 다시 해요.' % type(e).__name__)
    return {'files': len(files), 'info': bool(info), 'items': sum(len(at) == 3 for at, _ in items), 'bosses': bosses}
