"""사내 로그인(AD SSO)과 임직원 정보를 잇는 파일. site_login.py로 복사해 채운다. 자세한 것: docs/LOGIN.md

이미 사내 로그인을 쓰는 Flask 사이트가 있으면 그 사이트의 코드를 그대로 옮긴다. 방식(OIDC, SAML, 사내 전용)은 아무것이나 된다.
이 파일은 사내 것이다. 새 틀을 넣어도 바뀌지 않고, 밖으로 내보내는 꾸러미에도 들어가지 않는다.
열쇠와 비밀값은 여기에 적지 않고 서버의 환경 변수나 keys/ 폴더에서 읽는다.

채울 것은 셋이고, 꼭 있어야 하는 것은 sign_in 하나다.
다 채웠으면:  python serve.py entry check 내아이디
"""
import os

from flask import redirect  # noqa: F401  (아래 보기에서 쓴다)


def sign_in(request, back, state):
    """지금 로그인한 사람의 메일 주소를 준다. 아직 로그인 전이면 회사 로그인 화면으로 보내는 응답을 준다.

    request  Flask의 요청. 이 함수는 두 번 불린다. 처음 들어왔을 때와, 회사 로그인을 마치고 back으로 돌아왔을 때.
    back     로그인을 마치고 돌아올 주소. 회사 로그인 서버에 등록해 둔다. 예: https://서버/api/v1/entry/back
    state    돌아올 때 그대로 돌려받을 값. OIDC는 state, SAML은 RelayState에 넣는다. 넣을 곳이 없으면 안 넣어도 된다(쿠키로 이어진다).

    보기 1. OIDC나 ADFS
        if not request.values.get('code'):
            return redirect(AUTHORIZE + '?' + urlencode({'client_id': CLIENT, 'redirect_uri': back, 'response_type': 'code', 'scope': 'openid email', 'state': state}))
        return 코드를_토큰으로_바꿔_메일을_꺼내는_기존_함수(request.values['code'], back)

    보기 2. SAML(돌아올 때 POST로 온다)
        if 'SAMLResponse' not in request.form:
            return redirect(기존_로그인_주소(back, relay_state=state))
        return 서명을_확인하고_메일을_꺼내는_기존_함수(request.form['SAMLResponse'])

    보기 3. 앞단(IIS, nginx)이 이미 로그인을 마치고 이름을 넘겨줄 때
        return request.environ.get('REMOTE_USER')
        앞단을 거치지 않고는 이 서버에 닿을 수 없어야 한다. 아니면 누구나 이름을 지어 보낼 수 있다.

    회사 로그인 서버가 준 답의 서명이나 토큰 확인은 기존 사이트와 똑같이 한다. 건너뛰면 남의 이름으로 들어올 수 있다.
    """
    raise NotImplementedError('기존 사이트의 로그인 방식을 옮겨 적어요.')


def person(account):
    """임직원 API에서 이름, 직급, 부서를 찾아 준다. account는 메일 주소의 앞부분이다. 못 찾으면 None.

    이름은 CE몽이 그대로 쓰고, 직급은 관리자에게만 보이고, 부서는 조직을 고를 때 추천으로만 쓴다.
    답이 늦으면 들어오는 사람이 기다린다. timeout을 3초쯤으로 둔다.
    """
    # r = requests.get(os.environ['STAFF_API'], params={'id': account}, headers={...}, timeout=3).json()
    # return {'name': r['이름 칸'], 'rank': r['직급 칸'], 'dept': r['부서 칸']}
    return None


# 기존 사이트의 허용 명단을 함께 쓰고 싶을 때만 푼다. 여기 있는 사람은 관리자가 따로 허용하지 않아도 들어온다.
# 메일 주소나 아이디의 목록을 준다. 5분마다 다시 부른다.
# def members():
#     return [row.email for row in 기존_사이트의_허용_명단()]
