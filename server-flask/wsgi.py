"""사내에서 쓰는 WSGI 서버로 켤 때: gunicorn -w 4 --threads 8 wsgi:app 처럼. 설정은 옆의 config.json, 다른 파일이면 환경 변수 CEMONG_STORE_CONFIG"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

from cemong_store import create_app  # noqa: E402

app = application = create_app(os.environ.get('CEMONG_STORE_CONFIG') or os.path.join(HERE, 'config.json'))
