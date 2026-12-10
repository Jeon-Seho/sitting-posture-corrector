"""추적한 관절 9점으로 기준 자세를 등록하고 실시간 측정 구간을 만든다."""

import asyncio
from dataclasses import dataclass
from time import monotonic_ns
from typing import Optional, Sequence, Tuple

JOINT_NAMES = (
    "nose", "left_eye", "right_eye", "left_ear", "right_ear",
    "mouth_left", "mouth_right", "left_shoulder", "right_shoulder",
)
Joint = Tuple[float, float, float]
Pose = Sequence[Joint]

PREPARE_MS = 3000
BASELINE_MS = 3000
MIN_SAMPLES = 20
MAX_CAPTURE_GAP_MS = 1000
INTERVAL_MS = 500
MAX_SESSION_MS = 86_400_000
REGISTER_TIMEOUT_SECONDS = 15


class CameraError(Exception):
    pass


def now_ms():
    return monotonic_ns() // 1_000_000


@dataclass(frozen=True)
class Sample:
    monotonic_ms: int
    # 추적 품질을 검사한 관절 9점을 서버 계약의 순서대로 담는다.
    pose: Optional[Pose]


class BaselineCapture:
    def __init__(self):
        self.preparing_since = None
        self.last_sample = None
        self.prepared = False
        self.samples = []

    def add(self, sample: Sample):
        now, pose = sample.monotonic_ms, sample.pose
        if self.last_sample is not None and not 0 < now - self.last_sample <= MAX_CAPTURE_GAP_MS:
            self.preparing_since = None
            self.samples.clear()
        self.last_sample = now
        if pose is None:
            self.preparing_since = None
            self.samples.clear()
            return None
        if not self.prepared:
            if self.preparing_since is None:
                self.preparing_since = now
            if now - self.preparing_since < PREPARE_MS:
                return None
            self.prepared = True

        self.samples.append(sample)
        if len(self.samples) < MIN_SAMPLES or now - self.samples[0].monotonic_ms < BASELINE_MS:
            return None
        count = len(self.samples)
        baseline = {
            name: {
                axis: round(sum(frame.pose[joint][index] for frame in self.samples) / count, 5)
                for index, axis in enumerate(("x", "y"))
            }
            for joint, name in enumerate(JOINT_NAMES)
        }
        if any(not 0 <= value <= 1 for point in baseline.values() for value in point.values()):
            return None
        return baseline


async def capture_baseline(samples):
    """카메라 점검과 실제 측정에 같은 등록 절차와 제한 시간을 적용한다."""
    async def collect():
        capture = BaselineCapture()
        async for sample in samples:
            baseline = capture.add(sample)
            if baseline is not None:
                return baseline
        raise CameraError("기준 자세를 등록하는 중 카메라 영상이 끊겼습니다")

    try:
        return await asyncio.wait_for(collect(), REGISTER_TIMEOUT_SECONDS)
    except asyncio.TimeoutError as error:
        raise CameraError(f"기준 자세 등록 제한 시간({REGISTER_TIMEOUT_SECONDS}초)을 넘겼습니다") from error


class FrameIntervals:
    """구간마다 관측 하나를 유지하고 표본이 없는 구간은 500ms마다 마감한다."""

    def __init__(self):
        self.start_ms = 0
        self.sequence = 0
        self.frame = None

    def push(self, time_ms, pose):
        if time_ms < self.start_ms or (self.frame and time_ms <= self.frame[0]):
            return []
        messages = self.tick(time_ms)
        if time_ms > self.start_ms and self.frame is not None:
            messages.append(self._close(time_ms))
        self.frame = (time_ms, pose)
        return messages

    def tick(self, time_ms):
        messages = []
        while self.start_ms < MAX_SESSION_MS:
            end_ms = min(self.start_ms + INTERVAL_MS, MAX_SESSION_MS)
            if time_ms < end_ms:
                break
            messages.append(self._close(end_ms))
        return messages

    def finish(self, time_ms):
        messages = self.tick(time_ms)
        if time_ms > self.start_ms:
            messages.append(self._close(time_ms))
        return messages

    def _close(self, end_ms):
        message = {
            "type": "features", "sequence": self.sequence, "start_ms": self.start_ms,
            "end_ms": end_ms, "phase": "unmeasurable", "p": None,
        }
        if self.frame is not None:
            time_ms, pose = self.frame
            message["t_ms"] = time_ms
            if pose is not None:
                message.update(phase="running", p=pose)
        self.sequence += 1
        self.start_ms = end_ms
        self.frame = None
        return message
