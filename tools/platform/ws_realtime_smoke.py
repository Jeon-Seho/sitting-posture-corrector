#!/usr/bin/env python3
"""실시간 WebSocket 왕복 점검(계획 0031 3단계, D-57) — 앱처럼 /realtime으로 좌표를 보내고 결과·저장을 확인한다.

판정 경로가 API 안(POSEGOOD_REALTIME_PIPELINE=local, 지금)이든 Kafka(kafka, 1단계 뒤)든 앱이 받는 메시지와 DB 기록은
같아야 한다. 두 경로에서 이 점검을 한 번씩 돌려 결과를 비교하는 것이 전환 시험이다.
통합 테스트 12단계(tools/platform/integration_test.sh)가 부른다. 혼자 실행해도 된다.

    python3 tools/platform/ws_realtime_smoke.py --base http://127.0.0.1:8090 --report http://127.0.0.1:8080

시나리오(합성 좌표, 0.5초 구간 167개, 정책 3000/3000/60000/0.7):
    정상 5s → 고개 숙임 70s → 정상 4s → 휴식(rest) 2.5s → 정상 2s → 1.5s 공백 뒤 end(85000)
기대값:
    decision  collapse_confirmed 8000(시작 5000) → reminder 68000 → recovery_confirmed 78000 → session_ended 85000
              (Kafka 경로는 제외 구간 사건 excluded_started·excluded_ended가 섞여 온다 — 그것은 따로 센다)
    alert     2개(collapse_confirmed·reminder). 새 계정 알림 기본값은 DB에 따라 다를 수 있어(V2.6 016 새 판은 켜짐)
              세션을 만들기 전에 W2(PUT /workspace)로 알림을 켠다
    closed    ended
    요약      total 85000 · valid 81000 · normal 11000 · deviation 70000 · rest 2500 · missing 1500 · 붕괴 1 · 알림 2
    DB        (--report가 있으면 처리 서비스 GET /report/sessions/{id}로) 종료 85000, good_sec 11.0, 붕괴 1(5000 → 8000 → 회복 78000),
              알림 8000·68000(표시), 제외 구간 PAUSE 79000~81500 · MISSING 83500~85000
    (D-129) 판정 전 점수 평활(계획 0109)이 켜져 있으면(--smoothing-ms, 없으면 통합 테스트가 내보낸 SMOOTH_MS) 평활은
    이탈 시작·복귀를 늦출 수만 있으므로 시각은 범위로 본다 — 시작 ≥5000·확정 = 시작 + 3000·재알림 = 확정 + 60000·
    회복 ≥78000, 요약은 바른 + 이탈 = 유효(81000)·바른 ≥11000, DB good_sec ≥11.0·알림 = 확정·확정 + 60000.
    사건 종류·순서·횟수, 제외 구간, 전체·유효·휴식·누락은 평활과 무관해 그대로 같아야 한다.
인증은 토큰 로그인(ADR 0031, D-69): REST는 Authorization: Bearer, WebSocket은 hello.access_token(연결 때 한 번).
끝에서 계정을 탈퇴 접수한다(R3 기록 삭제는 서비스에서 쓰지 않아 부르지 않는다, D-88 — 세션 행은 J3가 30일 뒤 지운다)
(io_api_smoke.py와 같은 합성 시험 계정 test-it-*@example.invalid).
표준 라이브러리만 쓴다(WebSocket 클라이언트도 직접 — 서버 PC에 websockets 패키지가 없어도 된다). 좌표는 로그에 남기지 않는다.
"""

import argparse
import base64
import json
import os
import socket
import ssl
import struct
import sys
import time
import uuid
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from io_api_smoke import (LANDMARKS, PASSWORD, POLICY, USER_AGENT, Client, create_session,  # noqa: E402
                           load_account, register_body, use_test_policy)

PASSED = 0
FAILED = 0
SMOOTHING_MS = 0  # (D-129) 판정 전 점수 평활 시정수 — 0이면 시각을 고정값으로 비교
ORIGIN = None  # --origin: 다른 출처 화면(Vercel)처럼 보낼 Origin. 없으면 --base와 같은 출처
SEGMENT_MS = 500
END_MS = 85000

# 관절 순서: 코·왼눈·오른눈·왼귀·오른귀·입 왼쪽·입 오른쪽·왼어깨·오른어깨 (FrameInterval.JOINTS)
ORDER = ("nose", "left_eye", "right_eye", "left_ear", "right_ear", "mouth_left", "mouth_right",
         "left_shoulder", "right_shoulder")


def ok(name):
    global PASSED
    PASSED += 1
    print(f"PASS  {name}", flush=True)


def bad(name, detail=""):
    global FAILED
    FAILED += 1
    print(f"FAIL  {name}" + (f" — {detail}" if detail else ""), flush=True)


def check(name, condition, detail=""):
    ok(name) if condition else bad(name, detail)
    return condition


# ---------------------------------------------------------------------------
# 최소 WebSocket 클라이언트(RFC 6455, 텍스트 프레임·ping/pong·close만). ws://(서버 PC 안)와 wss://(터널 공개 주소, D-43)

class WebSocket:
    def __init__(self, url, headers, timeout=15):
        parts = urlsplit(url)
        if parts.scheme not in ("ws", "wss"):
            raise ValueError("ws:// 또는 wss:// 주소만 지원")
        host, port = parts.hostname, parts.port or (443 if parts.scheme == "wss" else 80)
        self.sock = socket.create_connection((host, port), timeout=timeout)
        if parts.scheme == "wss":
            self.sock = ssl.create_default_context().wrap_socket(self.sock, server_hostname=host)
        key = base64.b64encode(os.urandom(16)).decode()
        host_header = host if parts.port is None else f"{host}:{port}"
        lines = [f"GET {parts.path or '/'} HTTP/1.1", f"Host: {host_header}", "Upgrade: websocket",
                 "Connection: Upgrade", f"Sec-WebSocket-Key: {key}", "Sec-WebSocket-Version: 13"]
        lines += [f"{k}: {v}" for k, v in headers.items()]
        self.sock.sendall(("\r\n".join(lines) + "\r\n\r\n").encode())
        response = b""
        while b"\r\n\r\n" not in response:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise ConnectionError("핸드셰이크 중 연결이 닫힘")
            response += chunk
        head, self.buffer = response.split(b"\r\n\r\n", 1)
        status = head.split(b"\r\n", 1)[0].decode(errors="replace")
        if " 101 " not in status + " ":
            raise ConnectionError(f"핸드셰이크 실패: {status}")
        self.closed = False

    def send(self, message):
        payload = json.dumps(message, separators=(",", ":"), allow_nan=False).encode()
        self._frame(0x1, payload)

    def _frame(self, opcode, payload):
        mask = os.urandom(4)
        n = len(payload)
        if n < 126:
            header = struct.pack("!BB", 0x80 | opcode, 0x80 | n)
        elif n < 65536:
            header = struct.pack("!BBH", 0x80 | opcode, 0x80 | 126, n)
        else:
            header = struct.pack("!BBQ", 0x80 | opcode, 0x80 | 127, n)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(header + mask + masked)

    def _read(self, n):
        while len(self.buffer) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError("연결이 닫힘")
            self.buffer += chunk
        data, self.buffer = self.buffer[:n], self.buffer[n:]
        return data

    def recv(self, timeout):
        """다음 텍스트 메시지(JSON). 시간 안에 없으면 None, 서버가 닫으면 ConnectionError."""
        self.sock.settimeout(timeout)
        try:
            message = b""
            while True:
                b1, b2 = self._read(2)
                opcode, length = b1 & 0x0F, b2 & 0x7F
                if length == 126:
                    length = struct.unpack("!H", self._read(2))[0]
                elif length == 127:
                    length = struct.unpack("!Q", self._read(8))[0]
                if b2 & 0x80:
                    mask = self._read(4)
                    data = bytes(b ^ mask[i % 4] for i, b in enumerate(self._read(length)))
                else:
                    data = self._read(length)
                if opcode == 0x8:
                    self.closed = True
                    raise ConnectionError("서버가 닫음")
                if opcode == 0x9:
                    self._frame(0xA, data)
                    continue
                if opcode in (0x1, 0x0, 0x2):
                    message += data
                    if b1 & 0x80:
                        return json.loads(message)
        except socket.timeout:
            return None

    def close(self):
        if not self.closed:
            try:
                self._frame(0x8, struct.pack("!H", 1000))
            except OSError:
                pass
        self.sock.close()


# ---------------------------------------------------------------------------
# 합성 좌표

def frame(t_ms, head_drop):
    """프레임 하나. head_drop만큼 얼굴 점을 아래로 — 기준(LANDMARKS) 대비 머리 높이 변화량 −head_drop×480/192."""
    points = []
    for name in ORDER:
        p = LANDMARKS[name]
        face = not name.endswith("shoulder")
        points.append([round(p["x"], 5), round(p["y"] + (head_drop if face else 0.0), 5), 0.95])
    return {"t_ms": t_ms, "p": points}


def plan():
    """(phase, head_drop) 구간 목록과 끝 시각. 0.1 숙임 → 변화량 −0.25 → 점수 0.795(≥ 0.7, unspecified)."""
    parts = [(5000, "running", 0.0), (70000, "running", 0.1), (4000, "running", 0.0),
             (2500, "rest", None), (2000, "running", 0.0)]
    items, t, seq = [], 0, 0
    for length, phase, drop in parts:
        for _ in range(length // SEGMENT_MS):
            message = {"type": "features", "sequence": seq, "start_ms": t,
                       "end_ms": t + SEGMENT_MS, "phase": phase}
            if drop is not None:
                message.update(frame(t, drop))
            items.append(message)
            seq += 1
            t += SEGMENT_MS
    return items, END_MS


# ---------------------------------------------------------------------------

def get_json(url):
    try:
        with urlopen(Request(url, headers={"User-Agent": USER_AGENT}), timeout=10) as response:
            return response.status, json.loads(response.read() or b"null")
    except URLError as error:
        return getattr(error, "code", 0), None


def scenario(base, report, pipeline, account=None):
    owner = Client(base)
    if account:  # (D-108) 가입 이메일 인증이 켜진 서버 — 고정 시험 계정으로 로그인, 끝에 탈퇴하지 않음
        status, user = owner.call("/auth/login", "POST", {"email": account["email"], "password": account["password"]})
        name = "로그인 (고정 시험 계정, access 토큰)"
    else:
        email = f"test-it-{uuid.uuid4().hex[:12]}@example.invalid"
        status, user = owner.call("/auth/register", "POST", register_body(email, PASSWORD))
        name = "가입 (합성 시험 계정, access 토큰)"
    if not check(name,
                 status == 200 and isinstance(user, dict) and user.get("user_id") and user.get("access_token"),
                 f"HTTP {status}"):
        return
    owner.sign_in(user)
    # 새 계정 알림 기본값은 DB 판에 따라 다르다(V2.6 016 새 판은 켜짐) → 세션이 alert_enabled를 복사하기 전에 켠다
    status, settings = use_test_policy(owner)
    alerts_on = isinstance(settings, dict) and (settings.get("preferences") or {}).get("alerts_on")
    if not check("알림 켜기 (W2 alerts_on true)", status == 200 and alerts_on is True, f"HTTP {status}"):
        return
    sid = str(uuid.uuid4())
    path = "/sessions/" + sid
    # 기준 좌표는 S1에 싣는다(B1 등록 없음, 계획 0107)
    status, _ = create_session(owner, path, {"policy": POLICY, "baseline": LANDMARKS})
    if not check("세션 생성", status == 200, f"HTTP {status}"):
        return
    # (D-116) 통합 테스트가 이 세션을 J1 --session으로 적재해 본다 — 세션 UUID만(계정·좌표 없음)
    print(f"  세션: {sid}", flush=True)

    try:
        run_socket(base, owner, sid, pipeline)
        check_records(owner, path, report, sid, pipeline)
        check_unauthenticated(base)
    finally:
        # (D-88) R3는 서비스에서 쓰지 않는다 — 탈퇴 접수만 한다. 시험 계정의 세션 행·사건·알림은 Spark J3(30일 뒤)가 지운다
        # (D-108) 고정 시험 계정은 탈퇴하지 않는다(다음 점검에도 쓴다).
        # finally 안에서 return하면 try의 예외가 사라져 main()이 FAIL로 세지 못한다 — 조건으로만 건너뛴다
        if not account:
            status, _ = owner.call("/auth/account", "DELETE", {"password": PASSWORD})
            if status != 204:
                print(f"  참고: 시험 계정 탈퇴 접수 HTTP {status} — 계정·세션 행이 DB에 남음", flush=True)


def open_socket(base):
    parts = urlsplit(base)
    # (T-13) --base가 nginx(http://127.0.0.1:8088/api)여도 같은 경로로 — 앞 경로(/api)를 붙인다. 출처는 같은 출처(화면과 같음)
    # (D-43) https://api.<도메인>/api면 wss://로, 출처는 --origin(Vercel 화면 주소 — io-api 허용 출처에 있어야 함)
    scheme = "wss" if parts.scheme == "https" else "ws"
    return WebSocket(f"{scheme}://{parts.netloc}{parts.path.rstrip('/')}/realtime",
                     {"Origin": ORIGIN or f"{parts.scheme}://{parts.netloc}", "User-Agent": USER_AGENT})


def check_unauthenticated(base):
    """hello의 access_token이 틀리면 closed(unauthorized) — 토큰은 연결 때 한 번 확인한다(ADR 0031).
    (필드 자체가 없으면 형식 오류라 closed(bad_message)다.)"""
    ws = open_socket(base)
    closed = None
    try:
        ws.send({"type": "hello", "purpose": "measure", "session_id": str(uuid.uuid4()),
                 "access_token": "not-a-valid-token"})
        deadline = time.monotonic() + 6
        while time.monotonic() < deadline:
            message = ws.recv(max(0.1, deadline - time.monotonic()))
            if message is not None and message.get("type") == "closed":
                closed = message
                break
    except (ConnectionError, OSError):
        pass
    finally:
        ws.close()
    check("틀린 access_token의 hello → closed(unauthorized)",
          closed is not None and closed.get("reason") == "unauthorized", f"받음={closed}")


def run_socket(base, owner, sid, pipeline):
    ws = open_socket(base)
    received = []

    def until(predicate, timeout):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            message = ws.recv(max(0.1, deadline - time.monotonic()))
            if message is None:
                continue
            received.append(message)
            if predicate(message):
                return message
        return None

    try:
        hello = {"type": "hello", "purpose": "measure", "session_id": sid, "access_token": owner.access_token}
        ws.send(hello)
        ready = until(lambda m: m.get("type") in ("ready", "closed"), 6)
        if not check("hello → ready", ready is not None and ready.get("type") == "ready", f"받음={ready}"):
            return
        items, end_ms = plan()
        t0 = time.monotonic()
        observed = 0
        for message in items:
            ws.send(message)
            seq = message["sequence"]
            got = until(lambda m: (m.get("type") == "observation" and m.get("observation", {}).get("sequence") == seq)
                        or m.get("type") == "closed", 10)
            if got is None or got.get("type") != "observation":
                bad("구간 observation", f"sequence {seq}에서 {got}")
                return
            observed += 1
        check(f"구간 {len(items)}개 보내고 observation {observed}개 ({time.monotonic() - t0:.1f}초)", observed == len(items))
        ws.send({"type": "end", "end_ms": end_ms})
        closed = until(lambda m: m.get("type") == "closed", 30)
    except (ConnectionError, OSError) as error:
        closed = None
        bad("WebSocket 연결", repr(error))
    finally:
        ws.close()

    kinds = [m.get("type") for m in received]
    decided = [m for m in received if m.get("type") == "decision"]
    decisions = [m["event"] for m in decided]
    main = [(e["kind"], e["timestamp_ms"], e["onset_ms"]) for e in decisions if not e["kind"].startswith("excluded_")]
    excluded = [(e["onset_ms"], e["timestamp_ms"], e["reason"]) for e in decisions if e["kind"] == "excluded_ended"]
    alerts = [(m["kind"], m["event_id"]) for m in received if m.get("type") == "alert"]
    observations = sum(1 for k in kinds if k == "observation")
    print("  받은 메시지: " + ", ".join(f"{k} {kinds.count(k)}" for k in sorted(set(kinds))), flush=True)
    check("closed(ended)", closed is not None and closed.get("reason") == "ended", f"받음={closed}")
    check("decision: 확정 8.0s → 재알림 68.0s → 회복 78.0s → 세션 종료 85.0s" + smoothing_note(),
          decisions_match(main, SMOOTHING_MS), f"받음={main}")
    if pipeline == "kafka" or excluded:
        check("decision 제외 구간: PAUSE 79.0~81.5s · MISSING 83.5~85.0s (Kafka 경로, D-39)",
              excluded == [(79000, 81500, "rest"), (83500, 85000, "missing")], f"받음={excluded}")
    check("alert 2개 (확정·재알림)", [k for k, _ in alerts] == ["collapse_confirmed", "reminder"], f"받음={alerts}")
    check("observation 받음", observations > 0, "0개")
    final = decided[-1]["summary"] if decided else {}
    check("마지막 요약(전체·유효·바른·이탈·휴식·누락·붕괴·알림)" + smoothing_note(), summary_match(final, SMOOTHING_MS),
          f"받음={ {k: final.get(k) for k in SUMMARY_WANT} }")
    stalled = kinds.count("stalled")
    if stalled:
        print(f"  참고: stalled {stalled}개", flush=True)


SUMMARY_WANT = {"total_ms": 85000, "valid_ms": 81000, "normal_ms": 11000, "deviation_ms": 70000, "rest_ms": 2500,
                "missing_ms": 1500, "collapse_count": 1, "alert_count": 2}


def smoothing_note():
    return f" — 평활 {SMOOTHING_MS}ms라 시각은 범위로" if SMOOTHING_MS else ""


def decisions_match(main, smoothing_ms):
    """decision (종류, 시각, 시작) 4개. 평활이 켜지면 시작·확정·회복은 늦어질 수만 있다(D-129)."""
    if not smoothing_ms:
        return main == [("collapse_confirmed", 8000, 5000), ("reminder", 68000, 5000),
                        ("recovery_confirmed", 78000, 5000), ("session_ended", 85000, 85000)]
    if [k for k, _, _ in main] != ["collapse_confirmed", "reminder", "recovery_confirmed", "session_ended"]:
        return False
    (_, confirmed, onset), (_, reminder, r_onset), (_, recovered, v_onset), ended = main
    return (onset >= 5000 and confirmed - onset == 3000 and reminder == confirmed + 60000
            and r_onset == onset and v_onset == onset and recovered >= 78000
            and ended == ("session_ended", 85000, 85000))


def summary_match(final, smoothing_ms):
    """마지막 요약. 평활은 바른·이탈 시간만 나눠 바꾼다(합 = 유효 81000, 바른 ≥11000)."""
    if not smoothing_ms:
        return all(final.get(k) == v for k, v in SUMMARY_WANT.items())
    fixed = ("total_ms", "valid_ms", "rest_ms", "missing_ms", "collapse_count", "alert_count")
    normal, deviation = final.get("normal_ms"), final.get("deviation_ms")
    return (all(final.get(k) == SUMMARY_WANT[k] for k in fixed)
            and isinstance(normal, int) and isinstance(deviation, int)
            and normal + deviation == SUMMARY_WANT["valid_ms"] and normal >= SUMMARY_WANT["normal_ms"])


def stored_events_match(events, alerts, smoothing_ms):
    """DB 사건 (시작, 확정, 회복) 1개와 알림 시각 2개."""
    if not smoothing_ms:
        return events == [(5000, 8000, 78000)] and alerts == [8000, 68000]
    if len(events) != 1 or events[0][2] is None:
        return False
    started, confirmed, recovered = events[0]
    return (started >= 5000 and confirmed - started == 3000 and recovered >= 78000
            and alerts == [confirmed, confirmed + 60000])


def check_records(owner, path, report, sid, pipeline="local"):
    status, view = owner.call(path)
    ended = status == 200 and isinstance(view, dict) and view.get("ended")
    # (D-57 ⑧) kafka 경로의 S4는 연결이 받아 둔 마지막 결과 — 종료·저장 완료를 받았으면 최종 요약(local과 같은 값)
    total = (view.get("summary") or {}).get("total_ms") if ended else None
    check(f"REST 세션 조회: 종료됨 · 전체 85.0s ({pipeline})", ended and total == 85000,
          f"HTTP {status} ended={bool(ended)} total_ms={total}")
    if not report:
        return
    stored = None
    for _ in range(15):
        status, stored = get_json(report.rstrip("/") + "/report/sessions/" + sid)
        if status == 200 and stored and stored.get("ended_ms") is not None:
            break
        time.sleep(1)
    if not check("DB 기록 조회(처리 서비스 /report/sessions)", status == 200 and stored, f"HTTP {status}"):
        return
    events = [(e["started_ms"], e["confirmed_ms"], e.get("recovered_ms")) for e in stored.get("events") or []]
    alerts = [a["attempted_ms"] for a in stored.get("alerts") or []]
    shown = [a.get("displayed") for a in stored.get("alerts") or []]
    spans = [(x["started_ms"], x["ended_ms"], x["exclusion_reason"]) for x in stored.get("excluded") or []]
    good = float(stored.get("good_sec") or -1)
    check("DB: 종료 85.0s · good_sec 11.0" + smoothing_note(),
          stored.get("ended_ms") == 85000 and (good == 11.0 if SMOOTHING_MS == 0 else good >= 11.0),
          f"ended_ms={stored.get('ended_ms')} good_sec={stored.get('good_sec')}")
    check("DB: 붕괴 1(5.0 → 8.0 → 회복 78.0) · 알림 8.0·68.0(표시)" + smoothing_note(),
          stored_events_match(events, alerts, SMOOTHING_MS) and shown == [True, True],
          f"events={events} alerts={alerts} displayed={shown}")
    check("DB: 제외 구간 PAUSE 79.0~81.5s · MISSING 83.5~85.0s",
          spans == [(79000, 81500, "PAUSE"), (83500, 85000, "MISSING")], f"받음={spans}")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base", default="http://127.0.0.1:8090",
                        help="io-api 주소 (기본 %(default)s). FE nginx(web)를 거칠 때는 http://127.0.0.1:8088/api")
    parser.add_argument("--report", default=None,
                        help="처리 서비스(api-server) 주소 — 주면 DB 기록까지 확인 (예: http://127.0.0.1:8080)")
    parser.add_argument("--pipeline", choices=["local", "kafka"], default="local",
                        help="io-api의 POSEGOOD_REALTIME_PIPELINE (kafka면 제외 구간 사건도 기대)")
    parser.add_argument("--origin", default=None,
                        help="WebSocket Origin 헤더 (기본: --base와 같은 출처). 터널 공개 주소 시험은 https://app.posegood.site")
    parser.add_argument("--smoothing-ms", type=int, default=int(os.environ.get("SMOOTH_MS") or 0),
                        help="(D-129) 판정 전 점수 평활 시정수(ms, 처리 서비스 GET /judge/status smoothingMs). 0보다 크면 "
                             "판정 시각을 범위로 비교. 기본: 환경 변수 SMOOTH_MS(통합 테스트 8단계가 내보냄), 없으면 0")
    parser.add_argument("--account-file", default=None,
                        help="(D-108) 고정 시험 계정 JSON {email, password} — 가입 이메일 인증이 켜진 서버용")
    args = parser.parse_args()
    account = load_account(args.account_file)
    global ORIGIN, SMOOTHING_MS
    ORIGIN = args.origin
    SMOOTHING_MS = max(args.smoothing_ms, 0)
    if SMOOTHING_MS:
        print(f"  판정 전 점수 평활 {SMOOTHING_MS}ms — 판정 시각은 범위로 비교", flush=True)
    try:
        scenario(args.base, args.report, args.pipeline, account)
    except (RuntimeError, URLError, OSError) as error:
        bad("입출구 서버 접속", repr(error))
    print(f"ws realtime ({args.pipeline}): PASS {PASSED} / FAIL {FAILED}", flush=True)
    sys.exit(1 if FAILED else 0)


if __name__ == "__main__":
    main()
