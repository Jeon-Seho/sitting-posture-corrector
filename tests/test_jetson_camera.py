"""실제 장치나 영상 없이 CSI 표본 처리와 카메라 점검을 검증한다."""

import asyncio
import io
import unittest
from contextlib import asynccontextmanager, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from jetson.camera import FRAME_BYTES, JOINT_INDICES, _camera_command, _pose, _samples
from jetson.checks.camera import check
from jetson.frames import CameraError, Sample, capture_baseline

POSE = [(0.5, 0.3, 0.99)] * 7 + [(0.3, 0.6, 0.99), (0.7, 0.6, 0.99)]


class PoseTests(unittest.TestCase):
    def test_preview_branches_after_conversion_with_one_camera_source(self):
        normal = _camera_command(0, 7)
        preview = _camera_command(0, 7, preview=True)
        self.assertEqual(preview[:preview.index("tee") - 1], normal[:-4])
        self.assertEqual(preview.count("nvarguscamerasrc"), 1)
        self.assertEqual(preview.count("frames."), 2)
        self.assertEqual(preview.count("fdsink"), 1)
        self.assertIn("ximagesink", preview)
        self.assertNotIn("ximagesink", normal)

    def test_output_uses_contract_order_and_rejects_unmeasurable_landmarks(self):
        landmarks = [SimpleNamespace(x=0.3 + index * 0.02, y=0.25, visibility=0.99) for index in range(33)]
        landmarks[12].x = 0.8
        self.assertEqual([joint[0] for joint in _pose(landmarks)],
                         [round(landmarks[index].x, 5) for index in JOINT_INDICES])
        landmarks[11].visibility = 0.6
        self.assertIsNone(_pose(landmarks))
        landmarks[11].visibility = 0.99
        landmarks[10].x = float("nan")
        self.assertIsNone(_pose(landmarks))
        self.assertIsNone(_pose([]))


class CameraCheckTests(unittest.IsolatedAsyncioTestCase):
    async def test_rgb_pipe_yields_complete_frame_as_pose_and_reports_short_frame(self):
        reader = asyncio.StreamReader()
        reader.feed_data(bytes(FRAME_BYTES + 1))
        reader.feed_eof()

        def infer(frame, timestamp):
            self.assertEqual(len(frame), FRAME_BYTES)
            self.assertGreater(timestamp, 0)
            return POSE

        samples = _samples(reader, infer)
        self.assertEqual((await samples.__anext__()).pose, POSE)
        with self.assertRaisesRegex(CameraError, "완전한 RGB 프레임을 받기 전에"):
            await samples.__anext__()

    async def test_camera_check_reopens_camera_for_each_registration(self):
        lifecycle = []

        async def samples():
            for timestamp in range(0, 6001, 125):
                yield Sample(timestamp, POSE)
            while True:
                yield Sample(6100, POSE)
                await asyncio.sleep(0.001)

        @asynccontextmanager
        async def fake_camera(model, sensor_id):
            lifecycle.append(("open", model.name, sensor_id))
            stream = samples()
            try:
                yield stream
            finally:
                await stream.aclose()
                lifecycle.append(("close", model.name, sensor_id))

        with patch("jetson.checks.camera.open_camera", fake_camera), redirect_stdout(io.StringIO()) as output:
            await check(Path("pose_landmarker_lite.task"), 0, 3, 0.025)
        self.assertEqual([step for step, _, _ in lifecycle], ["open", "close"] * 3)
        self.assertEqual(output.getvalue().count("기준 자세 등록 소요 시간="), 3)
        self.assertEqual(output.getvalue().count("측정 가능 비율=100.0%"), 3)
        self.assertEqual(output.getvalue().count("카메라 종료"), 3)

    async def test_registration_times_out_and_cancels_an_idle_camera_read(self):
        closed = []

        async def idle():
            try:
                await asyncio.Future()
                yield Sample(0, None)
            finally:
                closed.append(True)

        with patch("jetson.frames.REGISTER_TIMEOUT_SECONDS", 0.02):
            with self.assertRaisesRegex(CameraError, "기준 자세 등록 제한 시간"):
                await capture_baseline(idle())
        self.assertEqual(closed, [True])
