"""서버가 혼자 쓰는 작은 JSON 파일: 읽기, 갈아 끼우기, 바뀌었을 때만 다시 읽기"""
import json
import os

from .disk import Fault, read_bytes, stamp, swap


def read_json(file):
    data = read_bytes(file)
    if data is None:
        return None
    try:
        return json.loads(data.decode('utf-8'))
    except ValueError:  # 깨진 파일을 빈 것으로 보면 모두의 짝이 풀린다. 고칠 때까지 멈춘다
        raise Fault(503, '%s이 깨져 있음. 서버 담당이 백업에서 되돌려야 함' % os.path.basename(file))


def write_json(file, value):
    """명단, 키, 관리자처럼 서버만 볼 것. 이 서버를 돌리는 계정만 읽게 둔다"""
    swap(file, (json.dumps(value, indent=1, ensure_ascii=False) + '\n').encode('utf-8'), mine=True)


class Watched:
    """바뀌었을 때만 다시 읽는 JSON 파일"""

    def __init__(self, file):
        self.file = file
        self.have = (None, None)  # (바뀌었는지 보는 값, 내용). 한 번에 갈아 끼운다. 따로 두면 두 요청이 겹칠 때 옛 내용에 새 표시가 붙는다

    def get(self):
        s, have = stamp(self.file), self.have
        if s is None:
            have = (None, None)
        elif s[0] != have[0]:
            have = (s[0], read_json(self.file))
        self.have = have
        return have[1]
