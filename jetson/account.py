"""단말 전용 계정 정보를 실행 사용자의 비공개 설정 디렉터리에 저장한다."""

import json
import os
import sys
import warnings
from getpass import GetPassWarning, getpass
from pathlib import Path
from tempfile import mkstemp


def account_path():
    return Path.home() / ".config" / "posegood" / "jetson-account.json"


def load_account(path):
    try:
        with path.open(encoding="utf-8") as stream:
            if os.name == "posix" and os.fstat(stream.fileno()).st_mode & 0o077:
                raise ValueError(f"계정 파일의 권한을 소유자로 제한하세요 (chmod 600 {path})")
            data = json.load(stream)
    except FileNotFoundError as error:
        raise ValueError("계정 파일이 없습니다. 먼저 python -m jetson --setup-account를 실행하세요.") from error
    except (json.JSONDecodeError, UnicodeError) as error:
        raise ValueError("계정 파일 형식이 올바르지 않습니다. python -m jetson --setup-account를 다시 실행하세요.") from error

    if not isinstance(data, dict):
        raise ValueError("계정 파일에 이메일과 비밀번호가 있어야 합니다")
    email, password = data.get("email"), data.get("password")
    if not isinstance(email, str) or not email.strip() or not isinstance(password, str) or not password:
        raise ValueError("계정 파일에 이메일과 비밀번호가 있어야 합니다")
    return email.strip(), password


def setup_account(path):
    if not sys.stdin.isatty():
        raise ValueError("비밀번호를 입력하려면 대화형 SSH 터미널에서 실행하세요")
    email = input("전용 계정 이메일: ").strip()
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", GetPassWarning)
            password = getpass("전용 계정 비밀번호: ")
    except GetPassWarning as error:
        raise ValueError("비밀번호 입력을 숨길 수 없습니다. 대화형 SSH 터미널을 사용하세요.") from error
    if not email or not password:
        raise ValueError("이메일과 비밀번호를 모두 입력하세요")

    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, name = mkstemp(prefix=".jetson-account-", dir=path.parent)
    temporary = Path(name)
    try:
        with os.fdopen(fd, mode="w", encoding="utf-8") as stream:
            json.dump({"email": email, "password": password}, stream)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)
