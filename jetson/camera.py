"""CSI 영상을 받아 MediaPipe로 추적한 자세 표본을 단말에 전달한다."""

import asyncio
import math
import os
import signal
from contextlib import asynccontextmanager

from .frames import CameraError, Sample, now_ms

WIDTH = 640
HEIGHT = 480
FRAME_BYTES = WIDTH * HEIGHT * 3
JOINT_INDICES = (0, 2, 5, 7, 8, 9, 10, 11, 12)


def _camera_command(sensor_id, output_fd, preview=False):
    command = [
        "gst-launch-1.0", "-q", "nvarguscamerasrc", f"sensor-id={sensor_id}",
        "!", "video/x-raw(memory:NVMM),format=NV12,width=1640,height=1232",
        "!", "queue", "max-size-buffers=1", "max-size-bytes=0", "max-size-time=0", "leaky=downstream",
        "!", "nvvidconv", "!", f"video/x-raw,format=BGRx,width={WIDTH},height={HEIGHT}",
        "!", "videoconvert", "!", "video/x-raw,format=RGB",
    ]
    if preview:
        command += ["!", "tee", "name=frames", "frames.", "!", "queue", "max-size-buffers=1",
                    "max-size-bytes=0", "max-size-time=0"]
    command += ["!", "fdsink", f"fd={output_fd}", "sync=false"]
    if preview:
        command += ["frames.", "!", "queue", "max-size-buffers=1", "max-size-bytes=0", "max-size-time=0",
                    "leaky=downstream", "!", "videoconvert", "!", "ximagesink", "sync=false", "async=false"]
    return command


async def _stop_camera(process):
    if process.returncode is None:
        try:
            process.send_signal(signal.SIGINT)
        except ProcessLookupError:
            pass
    try:
        await asyncio.wait_for(process.wait(), 3)
    except asyncio.TimeoutError:
        try:
            process.kill()
        except ProcessLookupError:
            pass
        await process.wait()
        raise CameraError("SIGINT를 보낸 뒤에도 GStreamer가 카메라를 해제하지 않았습니다")


@asynccontextmanager
async def _rgb_stream(sensor_id, preview=False):
    # Argus 진단 메시지는 표준 출력으로 보내고, 파이프에는 영상 데이터만 전달한다.
    read_fd, write_fd = os.pipe()
    with os.fdopen(read_fd, "rb", buffering=0) as pipe:
        reader = asyncio.StreamReader()
        transport = None
        process = None
        try:
            try:
                transport, _ = await asyncio.get_running_loop().connect_read_pipe(
                    lambda: asyncio.StreamReaderProtocol(reader), pipe,
                )
                process = await asyncio.create_subprocess_exec(
                    *_camera_command(sensor_id, write_fd, preview), pass_fds=(write_fd,),
                )
            finally:
                os.close(write_fd)
            yield reader
        finally:
            if transport is not None:
                transport.close()
            if process is not None:
                await _stop_camera(process)


def _pose(points):
    if len(points) <= JOINT_INDICES[-1]:
        return None
    joints = [points[index] for index in JOINT_INDICES]
    if any(value is None or not math.isfinite(value) for point in joints for value in (point.x, point.y)):
        return None
    nose, left, right = joints[0], joints[-2], joints[-1]
    if any(point.visibility is None or not 0.65 <= point.visibility <= 1
           or not (0.02 <= point.x <= 0.98 and 0.02 <= point.y <= 0.98)
           for point in (nose, left, right)):
        return None
    if math.hypot((left.x - right.x) * WIDTH, (left.y - right.y) * HEIGHT) < 0.1 * WIDTH:
        return None

    def visibility(value):
        return round(min(1, max(0, value)), 2) if value is not None and math.isfinite(value) else 0

    return [(round(min(2, max(-1, p.x)), 5), round(min(2, max(-1, p.y)), 5), visibility(p.visibility)) for p in joints]


async def _samples(reader, infer):
    timestamp = -1
    while True:
        try:
            frame = await reader.readexactly(FRAME_BYTES)
        except asyncio.IncompleteReadError as error:
            raise CameraError("완전한 RGB 프레임을 받기 전에 CSI 영상이 끊겼습니다") from error
        timestamp = max(timestamp + 1, now_ms())
        task = asyncio.create_task(asyncio.to_thread(infer, frame, timestamp))
        try:
            pose = await asyncio.shield(task)
        except asyncio.CancelledError:
            # 추론이 끝날 때까지 기다린 뒤 추적기를 닫는다.
            await asyncio.gather(task, return_exceptions=True)
            raise
        yield Sample(timestamp, pose)


@asynccontextmanager
async def open_camera(model, sensor_id=0, *, preview=False):
    """검증한 IMX219 CSI 모드로 카메라를 열고 CPU에서 Lite 모델을 실행한다."""
    import mediapipe as mp
    import numpy as np

    vision = mp.tasks.vision
    options = vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(model), delegate=mp.tasks.BaseOptions.Delegate.CPU),
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1,
        min_pose_detection_confidence=0.6,
        min_pose_presence_confidence=0.6,
        min_tracking_confidence=0.6,
    )
    with vision.PoseLandmarker.create_from_options(options) as detector:
        def infer(frame, timestamp):
            pixels = np.frombuffer(frame, dtype=np.uint8).reshape(HEIGHT, WIDTH, 3)
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=pixels)
            poses = detector.detect_for_video(image, timestamp).pose_landmarks
            return _pose(poses[0]) if poses else None

        async with _rgb_stream(sensor_id, preview) as reader:
            samples = _samples(reader, infer)
            try:
                yield samples
            finally:
                await samples.aclose()
