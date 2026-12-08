"""PoseGood 측정 단말을 배포 서버에 연결해 실행한다."""

import argparse
import asyncio
import os

import httpx

from .account import account_path, load_account, setup_account
from .device import add_device_options, run_device
from .server import Server

API_BASE = "https://api.posegood.site/api"
WEB_ORIGIN = "https://app.posegood.site"
USER_AGENT = "PoseGood-Jetson/1.0"


async def run_live(gpio, model, sensor_id, buzzer_hz, email, password, *, preview=False):
    async with httpx.AsyncClient(base_url=API_BASE, timeout=10, headers={"User-Agent": USER_AGENT}) as http:
        server = Server(http, email, password, origin=WEB_ORIGIN)
        await run_device(gpio, model, sensor_id, server, buzzer_hz, preview=preview)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--setup-account", action="store_true", help="입력한 전용 계정 정보를 저장합니다")
    parser.add_argument("--preview", action="store_true", help="현재 X11 화면에 카메라 영상을 표시합니다")
    add_device_options(parser)
    args = parser.parse_args()
    path = account_path()
    try:
        if args.setup_account:
            setup_account(path)
            print(f"계정 저장 완료 ({path})", flush=True)
            return
        if not args.model.is_file():
            parser.error(f"Lite 모델 파일을 찾을 수 없습니다 ({args.model})")
        if args.preview and not os.environ.get("DISPLAY"):
            parser.error("--preview에는 DISPLAY가 필요합니다. Jetson 데스크톱의 터미널에서 실행하세요.")
        email, password = load_account(path)
        import Jetson.GPIO as gpio

        print(f"API 주소={API_BASE}", flush=True)
        asyncio.run(run_live(gpio, args.model, args.sensor_id, args.buzzer_hz, email, password, preview=args.preview))
    except (KeyboardInterrupt, EOFError):
        parser.exit(130, "Jetson 단말을 종료했습니다.\n")
    except (ImportError, OSError, RuntimeError, ValueError) as error:
        parser.exit(1, f"Jetson 단말 오류 ({error})\n")


if __name__ == "__main__":
    main()
