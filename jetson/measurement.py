"""스위치로 시작한 한 번의 측정에서 자세 표본을 처리한다."""

import asyncio
import logging
from contextlib import AsyncExitStack
from enum import Enum
from uuid import uuid4

import httpx
from websockets.exceptions import WebSocketException

from .frames import INTERVAL_MS, MAX_SESSION_MS, CameraError, FrameIntervals, capture_baseline, now_ms
from .server import ServerError, receive, send

LOG = logging.getLogger(__name__)
READY_TIMEOUT = 5
END_TIMEOUT = 30
SCORE_LOG_INTERVAL = 1


class Signal(str, Enum):
    IDLE = "idle"
    REGISTERING = "registering"
    MEASURING = "measuring"
    COLLAPSED = "collapsed"
    UNMEASURABLE = "unmeasurable"
    ALERT = "alert"
    STOPPING = "stopping"
    CAMERA_ERROR = "camera_error"
    SERVER_ERROR = "server_error"


SIGNAL_LABELS = {
    Signal.IDLE: "대기 중",
    Signal.REGISTERING: "기준 자세 등록 중",
    Signal.MEASURING: "측정 중",
    Signal.COLLAPSED: "자세 붕괴",
    Signal.UNMEASURABLE: "측정 불가",
    Signal.ALERT: "부저 경고",
    Signal.STOPPING: "측정 종료 중",
    Signal.CAMERA_ERROR: "카메라 오류",
    Signal.SERVER_ERROR: "서버 연결 또는 측정 오류",
}
DECISION_LABELS = {
    "collapse_confirmed": "붕괴 확정",
    "reminder": "재알림",
    "recovery_confirmed": "복귀 확정",
    "interrupted": "붕괴 판정 중단",
    "session_ended": "세션 종료",
    "excluded_started": "측정 제외 시작",
    "excluded_ended": "측정 제외 종료",
}
POSTURE_LABELS = {"good": "정상", "bad": "이탈"}
INVALID_REASON_LABELS = {"unmeasurable": "측정 불가", "head_turn": "고개 돌림", "settling": "자세 안정화 중"}


async def _cancel(*tasks):
    for task in tasks:
        if not task.done():
            task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)


async def _prepare(server, samples, resources):
    baseline = await capture_baseline(samples)
    session_id = str(uuid4())
    token = await server.create_session(session_id, baseline)
    socket = await resources.enter_async_context(server.realtime())
    await send(socket, {"type": "hello", "purpose": "measure", "session_id": session_id, "access_token": token})
    reply = await asyncio.wait_for(receive(socket), READY_TIMEOUT)
    if (reply.get("type"), reply.get("purpose"), reply.get("session_id")) != ("ready", "measure", session_id):
        raise ServerError("서버가 측정 시작 요청(hello)을 수락하지 않았습니다")
    return socket


class _Display:
    def __init__(self, emit):
        self.emit = emit
        self.signal = Signal.MEASURING
        self.collapsed = False
        self.measurable = True
        self.observation = None
        self.emit(self.signal)

    def update(self):
        if not self.measurable:
            next_signal = Signal.UNMEASURABLE
        elif self.collapsed:
            next_signal = Signal.COLLAPSED
        else:
            next_signal = Signal.MEASURING
        if next_signal != self.signal:
            self.signal = next_signal
            self.emit(self.signal)

    def apply(self, message):
        kind = message["type"]
        if kind == "decision":
            event = message["event"]["kind"]
            print(f"서버 이벤트={DECISION_LABELS.get(event, event)} "
                  f"발생 시각(ms)={message['event'].get('timestamp_ms', '-')}", flush=True)
            if event == "collapse_confirmed":
                self.collapsed = True
            elif event in ("recovery_confirmed", "interrupted", "session_ended"):
                self.collapsed = False
        elif kind == "session_rollover":
            self.collapsed = False
            self.observation = None
        elif kind == "observation":
            observation = message["observation"]
            if self.observation is None or observation["sequence"] > self.observation["sequence"]:
                self.observation = observation
        elif kind == "alert" and self.measurable:
            self.emit(Signal.ALERT)
        self.update()

    def stop(self):
        if self.signal != Signal.STOPPING:
            self.signal = Signal.STOPPING
            self.emit(self.signal)


async def _log_scores(display):
    previous = None
    while True:
        await asyncio.sleep(SCORE_LOG_INTERVAL)
        if display.signal == Signal.STOPPING:
            return
        observation = display.observation
        status = SIGNAL_LABELS[display.signal]
        if observation is None or observation is previous:
            print(f"이탈 점수=없음 사유=새 관측 없음 표시 상태={status}", flush=True)
        else:
            probability = observation["collapse_probability"]
            score = "없음" if probability is None else f"{probability:.4f}"
            posture = observation["posture"] or "-"
            reason = observation["invalid_reason"] or "-"
            print(f"이탈 점수={score} 순번={observation['sequence']} 자세={POSTURE_LABELS.get(posture, posture)} "
                  f"이탈 유지(ms)={observation['hold_ms']} 복귀 유지(ms)={observation.get('recovery_ms', '-')} "
                  f"사유={INVALID_REASON_LABELS.get(reason, reason)} 표시 상태={status}", flush=True)
        previous = observation


async def _receive_until_closed(socket, stop, ending, display):
    while True:
        message = await receive(socket)
        if message["type"] == "closed":
            if ending.is_set() and message["reason"] == "ended":
                return
            raise ServerError(f"서버가 측정을 종료했습니다 (사유 코드={message['reason']})")
        if not stop.is_set() and not ending.is_set():
            display.apply(message)


async def _stream(socket, samples, stopping, ending, display):
    origin = now_ms()
    intervals = FrameIntervals()
    pending = asyncio.create_task(_next_sample(samples))
    try:
        while not stopping.done():
            elapsed = now_ms() - origin
            if elapsed >= MAX_SESSION_MS:
                break
            deadline = intervals.start_ms + INTERVAL_MS
            delay = max(0, deadline - elapsed) / 1000
            done, _ = await asyncio.wait((pending, stopping), timeout=delay, return_when=asyncio.FIRST_COMPLETED)
            if stopping in done:
                break
            if pending in done:
                sample = pending.result()
                captured = sample.monotonic_ms - origin
                if 0 <= captured < MAX_SESSION_MS and captured >= intervals.start_ms:
                    display.measurable = sample.pose is not None
                    display.update()
                    for message in intervals.push(captured, sample.pose):
                        await send(socket, message)
                pending = asyncio.create_task(_next_sample(samples))
            for message in intervals.tick(min(now_ms() - origin, MAX_SESSION_MS)):
                if "t_ms" not in message:
                    display.measurable = False
                    display.update()
                await send(socket, message)

        display.stop()
        end_ms = min(now_ms() - origin, MAX_SESSION_MS)
        for message in intervals.finish(end_ms):
            await send(socket, message)
        ending.set()
        await send(socket, {"type": "end", "end_ms": end_ms})
    finally:
        await _cancel(pending)


async def _next_sample(samples):
    try:
        return await samples.__anext__()
    except StopAsyncIteration as error:
        raise CameraError("측정 중 카메라 영상이 끊겼습니다") from error


async def _measure(socket, samples, stop, stopping, emit):
    ending = asyncio.Event()
    display = _Display(emit)
    sender = asyncio.create_task(_stream(socket, samples, stopping, ending, display))
    receiver = asyncio.create_task(_receive_until_closed(socket, stop, ending, display))
    score_log = asyncio.create_task(_log_scores(display))
    try:
        done, _ = await asyncio.wait((sender, receiver, stopping), return_when=asyncio.FIRST_COMPLETED)
        if stopping in done:
            display.stop()
            done, _ = await asyncio.wait((sender, receiver), return_when=asyncio.FIRST_COMPLETED)
        if receiver in done:
            receiver.result()
        await sender
        await asyncio.wait_for(receiver, END_TIMEOUT)
    finally:
        await _cancel(sender, receiver, score_log)


async def run_measurement(server, samples, stop, emit):
    """카메라에서 받은 자세 표본으로 측정한다. 카메라는 호출한 쪽에서 닫는다.

    스위치를 다시 누르면 stop을 설정한다. LED 상태와 부저 경고는 emit으로 전달한다.
    """
    if stop.is_set():
        emit(Signal.IDLE)
        return
    emit(Signal.REGISTERING)
    stopping = asyncio.create_task(stop.wait())
    try:
        async with AsyncExitStack() as resources:
            prepare = asyncio.create_task(_prepare(server, samples, resources))
            try:
                await asyncio.wait((prepare, stopping), return_when=asyncio.FIRST_COMPLETED)
                if not stop.is_set():
                    await _measure(prepare.result(), samples, stop, stopping, emit)
            finally:
                await _cancel(prepare)
        emit(Signal.IDLE)
    except CameraError as error:
        LOG.warning("%s", error)
        emit(Signal.CAMERA_ERROR)
    except ServerError as error:
        LOG.warning("측정 서버 오류 (%s)", error)
        emit(Signal.SERVER_ERROR)
    except (httpx.HTTPError, WebSocketException, OSError, asyncio.TimeoutError, ValueError, KeyError) as error:
        LOG.warning("측정 서버 오류 (예외 유형=%s)", type(error).__name__)
        emit(Signal.SERVER_ERROR)
    finally:
        await _cancel(stopping)
