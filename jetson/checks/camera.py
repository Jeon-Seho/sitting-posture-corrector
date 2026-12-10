"""서버 연결 없이 Jetson의 CSI 영상과 기준 자세 등록을 점검한다."""

import argparse
import asyncio
from pathlib import Path
from time import monotonic

from ..camera import HEIGHT, WIDTH, open_camera
from ..frames import CameraError, capture_baseline


async def _measure_tracking(samples, seconds):
    processed = 0
    measurable = 0

    async def count():
        nonlocal processed, measurable
        async for sample in samples:
            processed += 1
            measurable += sample.pose is not None

    started = monotonic()
    try:
        await asyncio.wait_for(count(), seconds)
    except asyncio.TimeoutError:
        pass
    elapsed = monotonic() - started
    if processed == 0:
        raise CameraError("추적 점검 중 완전한 프레임을 받지 못했습니다")
    print(f"처리 속도={processed / elapsed:.2f}FPS 유효 처리 속도={measurable / elapsed:.2f}FPS "
          f"측정 가능 비율={measurable / processed:.1%} ({measurable}/{processed})", flush=True)


async def check(model, sensor_id, trials, seconds):
    for trial in range(1, trials + 1):
        print(f"점검 {trial}/{trials}회 | CSI {sensor_id} | {WIDTH}×{HEIGHT} | {model.name}", flush=True)
        async with open_camera(model, sensor_id) as samples:
            opened = monotonic()
            await capture_baseline(samples)
            print(f"기준 자세 등록 소요 시간={monotonic() - opened:.2f}초", flush=True)
            await _measure_tracking(samples, seconds)
        print("카메라 종료", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, default=Path("pose_landmarker_lite.task"))
    parser.add_argument("--sensor-id", type=int, default=0)
    parser.add_argument("--trials", type=int, default=3)
    parser.add_argument("--seconds", type=int, default=10, help="회차별 추적 점검 시간(초)")
    args = parser.parse_args()
    if not args.model.is_file():
        parser.error(f"Lite 모델 파일을 찾을 수 없습니다 ({args.model})")
    if args.sensor_id < 0 or args.trials < 1 or args.seconds < 1:
        parser.error("센서 번호는 0 이상, 점검 횟수와 시간은 1 이상으로 지정하세요")
    try:
        asyncio.run(check(args.model, args.sensor_id, args.trials, args.seconds))
    except KeyboardInterrupt:
        parser.exit(130, "카메라 점검을 종료했습니다.\n")
    except (CameraError, ImportError, OSError, RuntimeError, ValueError) as error:
        parser.exit(1, f"카메라 점검 오류 ({error})\n")


if __name__ == "__main__":
    main()
