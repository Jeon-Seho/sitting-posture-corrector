#!/usr/bin/env python3
"""입출구 서버(팀 backend/api, D-48) REST 점검 — 서버 PC에 띄운 io-api 컨테이너를 실제 DB(V2.6)로 확인한다.

통합 테스트 10단계(tools/platform/integration_test.sh)가 부른다. 혼자 실행해도 된다.
    python3 tools/platform/io_api_smoke.py --base http://127.0.0.1:8090

API 명세: 저장소 docs/design/api-spec.md. 앱은 /api 접두사를 붙이지만 io-api 컨테이너에는 접두사 없이 보낸다.
로그인은 access·refresh 토큰(ADR 0031, D-69): 보호 요청은 Authorization: Bearer, 로그인 유지는 쿠키 posegood_refresh(A8).
합성 시험 계정(test-it-<임의값>@example.invalid, DB 회신 DB-6의 시험 계정 형식)만 쓴다.
측정(좌표 → 추론 → 판정)은 /realtime으로만 한다 — ws_realtime_smoke.py(12단계)가 본다. REST 구간 입력(S2)·메타데이터(S5)·
세션 삭제(S6)는 2026-10-28 API에서 지웠다(계획 0062, D-75). 여기서는 세션을 S1로 만들고 S4로 본다(열린 채).
S3(REST 세션 종료)·R3(기록 삭제)는 실제 서비스에서 쓰지 않아 보지 않는다(D-88, PM 11/11). 세션 종료는 WebSocket이 한다.
끝에서 계정을 탈퇴 접수한다(CLOSED) — 시험 계정의 세션 행까지 Spark J3(30일 뒤)가 지운다.
(D-108) 서버가 가입 이메일 인증(6자리 코드)을 켜면 매회 가입할 수 없다 → --account-file(고정 시험 계정 JSON
{"email", "password"}, 서버 infra/compose/secrets/it-test-account.json)을 주면 가입(A2) 대신 로그인하고 탈퇴(A7)는 하지 않는다.
계정 이메일·비밀번호는 출력하지 않는다.
표준 라이브러리만 쓴다(서버 PC에 jsonschema·requests가 없어도 된다).
"""

import argparse
import json
import re
import sys
import time
import uuid
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener

# 새 계정의 기본 정책(DB 시드 DEFAULT_TEMP — threshold 0.7, 3초·3초·60초). 세션 생성 정책은 계정 현재 정책과 같아야 한다.
POLICY = {"hold_ms": 3000, "recovery_ms": 3000, "reminder_ms": 60000, "threshold": 0.7}
PASSWORD = "synthetic-password-1"
CONSENTS = ("TERMS", "ACCOUNT_INFO", "POSE_COORDINATES", "MEASUREMENT_RECORD", "AGE_14_OVER", "OPTIONAL_PROFILE")
LANDMARKS = {
    "nose": {"x": 0.5, "y": 0.4}, "left_eye": {"x": 0.52, "y": 0.37},
    "right_eye": {"x": 0.48, "y": 0.37}, "left_ear": {"x": 0.56, "y": 0.38},
    "right_ear": {"x": 0.44, "y": 0.38}, "mouth_left": {"x": 0.515, "y": 0.45},
    "mouth_right": {"x": 0.485, "y": 0.45}, "left_shoulder": {"x": 0.65, "y": 0.62},
    "right_shoulder": {"x": 0.35, "y": 0.62},
}

REFRESH_COOKIE = "posegood_refresh"
# (D-43) 터널 경유(Cloudflare)에서는 파이썬 기본 User-Agent(Python-urllib)가 봇으로 막힌다(403) — 이름을 밝힌 값을 쓴다
USER_AGENT = "PoseGood-IntegrationTest/1.0 (+tools/platform)"

PASSED = 0
FAILED = 0


def ok(name):
    global PASSED
    PASSED += 1
    print(f"PASS  {name}", flush=True)


def bad(name, detail=""):
    global FAILED
    FAILED += 1
    print(f"FAIL  {name}" + (f" — {detail}" if detail else ""), flush=True)


class Client:
    """앱처럼: access 토큰(Authorization: Bearer), 로그인 유지 쿠키(posegood_refresh), 계정 확인 헤더(X-PoseGood-User-Id).

    쿠키는 직접 다룬다 — 서버가 Secure 쿠키를 주어도(POSEGOOD_COOKIE_SECURE=true) http 시험 주소로 보낼 수 있게.
    """

    def __init__(self, base):
        self.base = base.rstrip("/")
        self.opener = build_opener()
        self.access_token = None
        self.refresh_cookie = None
        self.cookie_attributes = ""
        self.user_id = None

    def call(self, path, method="GET", body=None):
        headers = {"Content-Type": "application/json", "User-Agent": USER_AGENT}
        if self.access_token:
            headers["Authorization"] = "Bearer " + self.access_token
        if self.user_id:
            headers["X-PoseGood-User-Id"] = self.user_id
        if self.refresh_cookie:
            headers["Cookie"] = f"{REFRESH_COOKIE}={self.refresh_cookie}"
        data = None if body is None else json.dumps(body, allow_nan=False).encode()
        try:
            with self.opener.open(Request(self.base + path, data=data, method=method, headers=headers),
                                  timeout=15) as response:
                status, raw, received = response.status, response.read(), response.headers
        except HTTPError as error:
            status, raw, received = error.code, error.read(), error.headers
        self._remember(received.get_all("Set-Cookie") or [])
        try:
            payload = json.loads(raw) if raw else None
        except ValueError:
            payload = raw[:200]
        return status, payload

    def _remember(self, set_cookies):
        for header in set_cookies:
            first, _, attributes = header.partition(";")
            name, _, value = first.strip().partition("=")
            if name != REFRESH_COOKIE:
                continue
            gone = not value or re.search(r"max-age=0(?:;|$)", attributes.replace(" ", "").lower())
            self.refresh_cookie = None if gone else value
            self.cookie_attributes = attributes.lower()

    def sign_in(self, body):
        """A2·A3·A8 응답의 토큰을 쓴다."""
        self.access_token = body["access_token"]
        self.user_id = body["user_id"]


def signed_in(client):
    """가입·로그인 응답 검사: 사용자, access 토큰(Bearer, 남은 초), HttpOnly 로그인 유지 쿠키."""
    def check(body):
        if not body.get("user_id"):
            return "user_id 없음"
        if not body.get("access_token") or body.get("token_type") != "Bearer" or not body.get("expires_in", 0) > 0:
            return f"토큰 형식 다름(token_type={body.get('token_type')}, expires_in={body.get('expires_in')})"
        if not client.refresh_cookie or "httponly" not in client.cookie_attributes:
            return f"로그인 유지 쿠키 {REFRESH_COOKIE}(HttpOnly) 없음"
        return None
    return check


def skip(name, why):
    """세지 않는 항목(고정 시험 계정이라 하지 않는 검사)."""
    print(f"SKIP  {name} — {why}", flush=True)


def load_account(path):
    """(D-108) 고정 시험 계정 — JSON {"email": …, "password": …}. 없으면 None(매회 합성 계정 가입)."""
    if not path:
        return None
    with open(path, encoding="utf-8") as source:
        account = json.load(source)
    if not isinstance(account, dict) or not account.get("email") or not account.get("password"):
        raise SystemExit(f"{path}: email·password가 있는 JSON이어야 한다")
    return account


def register_body(email, password):
    return {
        "email": email, "password": password,
        "profile": {"name": "합성 사용자", "age": 30, "occupation": "합성 시험"},
        "consents": [{"type": t, "document_version": "service-v2"} for t in CONSENTS],
    }


def use_test_policy(client):
    """W2: 계정 설정을 시험 정책(POLICY)·알림 켜짐으로. S1은 계정 현재 정책과 같아야 하는데, 고정 시험 계정은
    전에 누가 바꿨을 수 있다(D-108). 새 계정도 알림 기본값이 DB 판에 따라 달라 켠다."""
    return client.call("/workspace", "PUT", {
        "profile": {"name": "합성 사용자", "age": 30, "occupation": "합성 시험"},
        "rules": {"holdSeconds": POLICY["hold_ms"] / 1000, "recoverSeconds": POLICY["recovery_ms"] / 1000,
                  "realertSeconds": POLICY["reminder_ms"] // 1000, "threshold": POLICY["threshold"]},
        "preferences": {"alerts_on": True},
    })


def workspace_volume_problem(preferences):
    """W1 preferences.alert_sound_volume이 0~100 정수면 None, 아니면 문제 설명."""
    volume = preferences.get("alert_sound_volume")
    if isinstance(volume, bool) or not isinstance(volume, int) or not 0 <= volume <= 100:
        return f"alert_sound_volume이 0~100 정수가 아님: {volume!r}"
    return None


def create_session(client, path, body, wait_s=40):
    """S1. 고정 시험 계정은 바로 앞 점검이 연결 없이 만든 세션이 30초(posegood.realtime.measurement-claim-grace)
    동안 「측정 중」이라 409 MEASUREMENT_IN_PROGRESS가 날 수 있다 → 그동안만 기다렸다 다시(D-108)."""
    deadline = time.monotonic() + wait_s
    while True:
        status, view = client.call(path, "PUT", body)
        code = view.get("code") if isinstance(view, dict) else None
        if status != 409 or code != "MEASUREMENT_IN_PROGRESS" or time.monotonic() > deadline:
            return status, view
        time.sleep(3)


def expect(name, result, status, check=None):
    """응답 상태(와 선택 검사)가 맞으면 PASS. 본문을 돌려준다."""
    got, body = result
    if got != status:
        code = body.get("code") if isinstance(body, dict) else None
        bad(name, f"HTTP {got}{' ' + code if code else ''} (기대 {status})")
        return None
    if check is not None:
        try:
            detail = check(body)
        except (KeyError, TypeError, IndexError) as error:
            detail = f"응답 형식 다름: {error!r}"
        if detail:
            bad(name, detail)
            return None
    ok(name)
    return body


def scenario(base, account=None):
    owner = Client(base)
    expect("H1 GET /health (DB 연결)", owner.call("/health"), 200,
           lambda b: None if b.get("status") == "ok" else f"status={b.get('status')}")

    # --- 계정 (A2·A3·A4·A8, 토큰 로그인 ADR 0031) ---
    if account:
        email, password = account["email"], account["password"]
        skip("A2 가입", "가입 이메일 인증이 켜진 서버 — 고정 시험 계정으로 로그인(D-108)")
        user = expect("A3 로그인 → access 토큰·로그인 유지 쿠키 (고정 시험 계정)",
                      owner.call("/auth/login", "POST", {"email": email, "password": password}), 200, signed_in(owner))
    else:
        email, password = f"test-it-{uuid.uuid4().hex[:12]}@example.invalid", PASSWORD
        user = expect("A2 가입 → access 토큰·로그인 유지 쿠키 (합성 시험 계정)",
                      owner.call("/auth/register", "POST", register_body(email, password)), 200, signed_in(owner))
    if user is None:
        return
    owner.sign_in(user)
    secure = "secure" in [a.strip() for a in owner.cookie_attributes.split(";")]
    print(f"  참고: 로그인 유지 쿠키 Secure={'예' if secure else '아니요'} (POSEGOOD_COOKIE_SECURE)", flush=True)
    expect("A4 GET /auth/me (Bearer)", owner.call("/auth/me"), 200,
           lambda b: None if b["user_id"] == owner.user_id else "다른 계정")
    expect("토큰 없는 요청은 401", Client(base).call("/auth/me"), 401)

    device = Client(base)  # 다른 기기: A3 로그인 → 아래에서 A5 로그아웃
    signed = expect("A3 로그인 (다른 기기)", device.call("/auth/login", "POST", {"email": email, "password": password}),
                    200, signed_in(device))
    if signed is not None:
        device.sign_in(signed)

    old_cookie = owner.refresh_cookie
    refreshed = expect("A8 POST /auth/refresh → 새 access 토큰, 쿠키 교체", owner.call("/auth/refresh", "POST"), 200,
                       lambda b: None if b.get("access_token") and b.get("user_id") == owner.user_id
                       and owner.refresh_cookie and owner.refresh_cookie != old_cookie else "토큰·쿠키가 바뀌지 않음")
    if refreshed is not None:
        owner.sign_in(refreshed)
        expect("A8 새 토큰으로 A4", owner.call("/auth/me"), 200)
    expect("A8 쿠키 없이는 401", Client(base).call("/auth/refresh", "POST"), 401)

    # --- 설정 (W1·W2). 측정 기록은 W1에 없고 R1이 준다. 기준 자세 등록 B1·조회 B2는 2026-12-02 지웠다(계획 0062) ---
    # 알림 소리 크기(DB V3.2, 계획 0110)는 0~100 정수다. 이 칸이 없으면 서버가 계획 0110 전 판이다.
    expect("W1 GET /workspace (기록 칸 없음, 알림 소리 크기 있음)", owner.call("/workspace"), 200,
           lambda b: "W1에 records가 있음" if "records" in b else workspace_volume_problem(b["preferences"]))
    if account:
        expect("W2 설정을 시험 정책으로 (고정 시험 계정)", use_test_policy(owner), 200)

    # --- 세션 (S1·S4) — 측정 입력·종료는 /realtime(ws_realtime_smoke.py) ---
    # S1은 이 측정 직전에 찍은 기준 좌표를 싣는다. 서버는 측정 동안 메모리에만 둔다(계획 0107)
    sid = str(uuid.uuid4())
    path = "/sessions/" + sid
    expect("S1 옛 본문(baseline_id만)은 400", owner.call(path, "PUT", {"policy": POLICY, "baseline_id": str(uuid.uuid4())}), 400)
    expect("S1 세션 생성 (200 SessionView)", create_session(owner, path, {"policy": POLICY, "baseline": LANDMARKS}),
           200, lambda b: None if b["last_sequence"] == -1 and not b["ended"] else "새 세션 상태 아님")
    expect("S1 같은 요청 재시도는 멱등", owner.call(path, "PUT", {"policy": POLICY, "baseline": LANDMARKS}), 200)

    expect("S4 세션 조회 (열린 세션)", owner.call(path), 200,
           lambda b: None if not b["ended"] and b["last_sequence"] == -1 else f"ended={b.get('ended')}")

    # --- 기록 (R1) — 기록 = 끝난(저장된) 세션. 끝난 세션의 목록은 ws_realtime_smoke.py가 본다 ---
    def listed(b):
        return [r.get("id") for r in b["records"]]
    expect("R1 기록 목록 {today, records} · 열린 세션은 없음", owner.call("/records"), 200,
           lambda b: None if re.fullmatch(r"\d{4}-\d{2}-\d{2}", b["today"]) and sid not in listed(b)
           else f"today={b.get('today')} / 열린 세션이 목록에 있음")

    # --- 로그아웃 (A5): 이 기기의 로그인 유지만 끊는다 ---
    if signed is not None:
        revoked = device.refresh_cookie
        expect("A5 로그아웃 (204, 쿠키 지움)", device.call("/auth/logout", "POST"), 204,
               lambda _: None if device.refresh_cookie is None else "쿠키가 남음")
        device.refresh_cookie = revoked
        expect("A5 로그아웃한 쿠키로 A8은 401", device.call("/auth/refresh", "POST"), 401)

    # --- 탈퇴 접수 (A7, 철회 없음 — 최종 삭제는 J3) ---
    if account:
        skip("A7 탈퇴 접수·탈퇴 뒤 401·403", "고정 시험 계정은 탈퇴하지 않음(D-108)")
        return
    expect("A7 탈퇴 접수 (204)", owner.call("/auth/account", "DELETE", {"password": password}), 204)
    expect("탈퇴 뒤 남은 access 토큰도 401", owner.call("/auth/me"), 401)
    again = Client(base)
    expect("탈퇴한 계정 로그인은 403 ACCOUNT_CLOSED",
           again.call("/auth/login", "POST", {"email": email, "password": PASSWORD}), 403,
           lambda b: None if b.get("code") == "ACCOUNT_CLOSED" else f"code={b.get('code')}")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base", default="http://127.0.0.1:8090", help="io-api 주소 (기본 %(default)s)")
    parser.add_argument("--account-file", default=None,
                        help="(D-108) 고정 시험 계정 JSON {email, password} — 가입 이메일 인증이 켜진 서버용")
    args = parser.parse_args()
    account = load_account(args.account_file)
    try:
        scenario(args.base, account)
    except (RuntimeError, URLError, OSError) as error:
        bad("입출구 서버 접속", repr(error))
    print(f"io-api REST: PASS {PASSED} / FAIL {FAILED}", flush=True)
    sys.exit(1 if FAILED else 0)


if __name__ == "__main__":
    main()
