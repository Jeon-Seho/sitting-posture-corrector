"""합성 자세와 로컬 실시간 서버로 Jetson 단말의 측정 흐름을 검증한다."""

import asyncio
import io
import json
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from time import monotonic_ns
from unittest.mock import patch

import httpx
from jsonschema import Draft202012Validator
from referencing import Registry, Resource
from websockets.asyncio.server import serve

from jetson.frames import BaselineCapture, FrameIntervals, Sample
from jetson.measurement import Signal, _Display, _log_scores, run_measurement
from jetson.server import Server, ServerError

CONTRACTS = Path(__file__).resolve().parents[1] / "contracts"
REALTIME = CONTRACTS / "realtime"
POSE = [(0.5, 0.3, 0.99)] * 7 + [(0.3, 0.6, 0.99), (0.7, 0.6, 0.99)]
RULES = {"holdSeconds": 3.5, "recoverSeconds": 3, "realertSeconds": 60, "threshold": 0.7}
POLICY = {"hold_ms": 3500, "recovery_ms": 3000, "reminder_ms": 60000, "threshold": 0.7}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def example(name):
    return read_json(REALTIME / "examples-ws" / f"ws-{name}.json")


def websocket_schema():
    schemas = (read_json(path) for path in CONTRACTS.rglob("*.schema.json"))
    registry = Registry().with_resources(
        (schema["$id"], Resource.from_contents(schema)) for schema in schemas if "$id" in schema
    )
    return Draft202012Validator(read_json(REALTIME / "realtime-ws.schema.json"), registry=registry)


async def pose_stream(unmeasurable=None):
    for timestamp in range(0, 6001, 125):
        yield Sample(timestamp, POSE)
    while True:
        await asyncio.sleep(0.02)
        pose = None if unmeasurable and unmeasurable.is_set() else POSE
        yield Sample(monotonic_ns() // 1_000_000, pose)


class FrameTests(unittest.TestCase):
    def test_registration_needs_time_and_twenty_valid_samples_after_loss(self):
        baseline = BaselineCapture()
        for timestamp in range(0, 6000, 250):
            self.assertIsNone(baseline.add(Sample(timestamp, POSE)))
        self.assertIsNone(baseline.add(Sample(6000, None)))
        for timestamp in range(6250, 11000, 250):
            self.assertIsNone(baseline.add(Sample(timestamp, POSE)))
        result = baseline.add(Sample(11000, POSE))
        self.assertEqual(result["nose"], {"x": 0.5, "y": 0.3})
        self.assertEqual(len(result), 9)

    def test_intervals_are_contiguous_for_pose_no_pose_and_no_frames(self):
        intervals = FrameIntervals()
        self.assertEqual(intervals.push(20, POSE), [])
        messages = intervals.push(100, None)
        messages += intervals.tick(1200)
        messages += intervals.finish(1250)
        self.assertEqual([(m["start_ms"], m["end_ms"]) for m in messages],
                         [(0, 100), (100, 600), (600, 1100), (1100, 1250)])
        self.assertEqual([m.get("t_ms") for m in messages], [20, 100, None, None])
        validator = websocket_schema()
        for message in messages:
            validator.validate(json.loads(json.dumps(message)))


class ServerTests(unittest.IsolatedAsyncioTestCase):
    async def test_cookie_refresh_after_unauthorized_and_login_fallback(self):
        calls = []
        logins = 0
        refreshes = 0

        def api(request):
            nonlocal logins, refreshes
            path = request.url.path
            calls.append(path)
            if path == "/api/auth/login":
                logins += 1
                self.assertEqual(json.loads(request.content), {"email": "jetson@example.invalid", "password": "synthetic"})
                return httpx.Response(200, json={"user_id": "42", "access_token": f"login-{logins}", "expires_in": 1800},
                                      headers={"Set-Cookie": "posegood_refresh=first; Path=/api/auth; HttpOnly; Secure"})
            if path == "/api/auth/refresh":
                refreshes += 1
                cookie = "first" if refreshes == 1 else "rotated"
                self.assertEqual(request.headers["cookie"], f"posegood_refresh={cookie}")
                if refreshes == 1:
                    return httpx.Response(200, json={"user_id": "42", "access_token": "renewed", "expires_in": 1800},
                                          headers={"Set-Cookie": "posegood_refresh=rotated; Path=/api/auth; HttpOnly; Secure"})
                return httpx.Response(401)
            self.assertNotIn("cookie", request.headers)
            token = request.headers["authorization"]
            if request.headers.get("X-PoseGood-User-Id") != "42":
                return httpx.Response(409, json={"code": "AUTH_CHANGED"})
            if path == "/api/workspace":
                if token == "Bearer login-1":
                    return httpx.Response(401)
                return httpx.Response(200, json={"rules": RULES})
            self.assertEqual(path, "/api/sessions/test")
            self.assertEqual(request.method, "PUT")
            self.assertEqual(json.loads(request.content), {"policy": POLICY, "baseline": {}})
            return httpx.Response(200, json={})

        async with httpx.AsyncClient(base_url="https://posegood.example.invalid/api", transport=httpx.MockTransport(api)) as http:
            server = Server(http, "jetson@example.invalid", "synthetic")
            self.assertEqual(await server.create_session("test", {}), "renewed")
            with patch("jetson.server.monotonic", return_value=server.expires_at + 1):
                self.assertEqual(await server.create_session("test", {}), "login-2")
        self.assertEqual(calls, [
            "/api/auth/login", "/api/workspace", "/api/auth/refresh", "/api/workspace", "/api/sessions/test",
            "/api/auth/refresh", "/api/auth/login", "/api/workspace", "/api/sessions/test",
        ])

    def test_error_reports_api_code_without_logging_response_body(self):
        cases = [
            (httpx.Response(409, json={"code": "AUTH_CHANGED", "message": "private response"}), " AUTH_CHANGED"),
            (httpx.Response(409, json={"code": "account@example.invalid"}), ""),
            (httpx.Response(409, text="private proxy response"), ""),
        ]
        for response, suffix in cases:
            with self.subTest(suffix=suffix), self.assertRaises(ServerError) as error:
                Server._data(response, "workspace")
            self.assertEqual(str(error.exception), f"요청 경로=workspace HTTP 409{suffix}")


class MeasurementTests(unittest.IsolatedAsyncioTestCase):
    async def test_logs_the_latest_observation_each_second_and_marks_missing_scores(self):
        display = _Display(lambda signal: None)
        observation = example("observation")["observation"]

        def receive_observation(**fields):
            display.apply({"type": "observation", "observation": {**observation, **fields}})

        def receive_recovery():
            message = example("decision")
            message["event"]["kind"] = "recovery_confirmed"
            display.apply(message)

        ticks = iter([
            lambda: receive_observation(collapse_probability=0, posture="good", hold_ms=0, recovery_ms=1200),
            lambda: receive_observation(sequence=41),
            lambda: receive_observation(sequence=43, valid=False, collapse_probability=None, posture=None, hold_ms=0,
                                        invalid_reason="unmeasurable"),
            receive_recovery,
            display.stop,
        ])

        async def tick(seconds):
            self.assertEqual(seconds, 1)
            next(ticks)()

        with patch("jetson.measurement.asyncio.sleep", tick), redirect_stdout(io.StringIO()) as output:
            await _log_scores(display)
        lines = output.getvalue().splitlines()
        self.assertIn("이탈 점수=0.0000 순번=42 자세=정상 이탈 유지(ms)=0 복귀 유지(ms)=1200", lines[0])
        self.assertIn("사유=새 관측 없음", lines[1])
        self.assertIn("이탈 점수=없음 순번=43", lines[2])
        self.assertIn("사유=측정 불가", lines[2])
        self.assertTrue(lines[3].startswith("서버 이벤트=복귀 확정 발생 시각(ms)="))
        self.assertIn("사유=새 관측 없음", lines[4])
        self.assertEqual(len(lines), 5)

    async def test_hello_frames_decisions_alert_and_confirmed_end(self):
        messages = []
        signals = []
        stop = asyncio.Event()
        unmeasurable = asyncio.Event()
        requests = []

        def api(request):
            requests.append(request)
            if request.url.path == "/api/auth/login":
                return httpx.Response(200, json={"user_id": "42", "access_token": "synthetic", "expires_in": 1800})
            if request.url.path == "/api/workspace":
                return httpx.Response(200, json={"rules": RULES})
            return httpx.Response(200, json={})

        async def realtime(socket):
            hello = json.loads(await socket.recv())
            messages.append(hello)
            await socket.send(json.dumps({**example("ready-measure"), "session_id": hello["session_id"]}))
            messages.append(json.loads(await socket.recv()))
            decision = example("decision")
            await socket.send(json.dumps(decision))
            await socket.send(json.dumps(example("alert")))
            decision["event"]["kind"] = "recovery_confirmed"
            await socket.send(json.dumps(decision))
            async for raw in socket:
                message = json.loads(raw)
                messages.append(message)
                if message.get("phase") == "unmeasurable":
                    stop.set()
                if message["type"] == "end":
                    await socket.send(json.dumps(example("closed")))
                    return

        def emit(signal):
            signals.append(signal)
            if signal == Signal.MEASURING and Signal.COLLAPSED in signals:
                unmeasurable.set()

        async with serve(realtime, "127.0.0.1", 0) as endpoint:
            port = endpoint.sockets[0].getsockname()[1]
            async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}/api", transport=httpx.MockTransport(api)) as http:
                server = Server(http, "jetson@example.invalid", "synthetic")
                await asyncio.wait_for(run_measurement(server, pose_stream(unmeasurable), stop, emit), 3)

        self.assertEqual(signals, [Signal.REGISTERING, Signal.MEASURING, Signal.COLLAPSED, Signal.ALERT,
                                   Signal.MEASURING, Signal.UNMEASURABLE, Signal.STOPPING, Signal.IDLE])
        hello = messages[0]
        self.assertEqual(hello["access_token"], "synthetic")
        self.assertEqual(requests[2].url.path, f"/api/sessions/{hello['session_id']}")
        self.assertEqual(json.loads(requests[2].content)["baseline"]["right_shoulder"], {"x": 0.7, "y": 0.6})
        self.assertEqual(messages[1]["phase"], "running")
        self.assertEqual(messages[-1]["type"], "end")
        self.assertEqual(messages[-1]["end_ms"], messages[-2]["end_ms"])
        validator = websocket_schema()
        for message in messages:
            validator.validate(message)

    async def test_cancel_during_connect_returns_to_idle(self):
        waiting = asyncio.Event()
        released = asyncio.Event()
        stop = asyncio.Event()
        signals = []

        async def api(request):
            waiting.set()
            try:
                await asyncio.Future()
            finally:
                released.set()

        async with httpx.AsyncClient(base_url="https://posegood.example.invalid/api", transport=httpx.MockTransport(api)) as http:
            server = Server(http, "jetson@example.invalid", "synthetic")
            task = asyncio.create_task(run_measurement(server, pose_stream(), stop, signals.append))
            await asyncio.wait_for(waiting.wait(), 1)
            stop.set()
            await asyncio.wait_for(task, 1)

        self.assertTrue(released.is_set())
        self.assertEqual(signals, [Signal.REGISTERING, Signal.IDLE])

    async def test_unexpected_disconnect_ends_measurement(self):
        async def realtime(socket):
            hello = json.loads(await socket.recv())
            await socket.send(json.dumps({**example("ready-measure"), "session_id": hello["session_id"]}))
            await socket.close(code=1011)

        def api(request):
            if request.url.path == "/api/auth/login":
                return httpx.Response(200, json={"user_id": "42", "access_token": "synthetic", "expires_in": 1800})
            return httpx.Response(200, json={"rules": RULES})

        signals = []
        async with serve(realtime, "127.0.0.1", 0) as endpoint:
            port = endpoint.sockets[0].getsockname()[1]
            async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}/api", transport=httpx.MockTransport(api)) as http:
                server = Server(http, "jetson@example.invalid", "synthetic")
                with self.assertLogs("jetson.measurement", "WARNING"):
                    await asyncio.wait_for(run_measurement(server, pose_stream(), asyncio.Event(), signals.append), 3)

        self.assertEqual(signals, [Signal.REGISTERING, Signal.MEASURING, Signal.SERVER_ERROR])
