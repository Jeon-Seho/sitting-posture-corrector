"""합성 판정으로 실제 카메라, 스위치, RGB LED와 수동 부저를 함께 점검한다."""

import argparse
import asyncio
import json
from contextlib import asynccontextmanager

from ..device import add_device_options, run_device

COLLAPSE_AFTER_MS = 2000
RECOVER_AFTER_MS = 5000


class ScriptedServer:
    """네트워크 연결 없이 실제 측정과 같은 형식으로 메시지를 주고받는다."""

    async def create_session(self, session_id, baseline):
        print("기준 자세 등록 완료", flush=True)
        return "device-check"

    @asynccontextmanager
    async def realtime(self):
        yield ScriptedSocket()


class ScriptedSocket:
    def __init__(self):
        self.replies = asyncio.Queue()
        self.valid_ms = 0

    def reply(self, message):
        self.replies.put_nowait(json.dumps(message))

    async def send(self, raw):
        message = json.loads(raw)
        if message["type"] == "hello":
            self.reply({"type": "ready", "purpose": "measure", "session_id": message["session_id"]})
        elif message["type"] == "end":
            self.reply({"type": "closed", "reason": "ended"})
        elif message["type"] == "features" and message["phase"] == "running":
            previous = self.valid_ms
            self.valid_ms += message["end_ms"] - message["start_ms"]
            if previous < COLLAPSE_AFTER_MS <= self.valid_ms:
                print("합성 판정=붕괴 확정", flush=True)
                self.reply({"type": "decision", "event": {"kind": "collapse_confirmed"}})
                self.reply({"type": "alert", "kind": "collapse_confirmed", "event_id": 1})
            if previous < RECOVER_AFTER_MS <= self.valid_ms:
                print("합성 판정=복귀 확정", flush=True)
                self.reply({"type": "decision", "event": {"kind": "recovery_confirmed"}})

    async def recv(self):
        return await self.replies.get()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    add_device_options(parser)
    args = parser.parse_args()
    if not args.model.is_file():
        parser.error(f"Lite 모델 파일을 찾을 수 없습니다 ({args.model})")
    try:
        import Jetson.GPIO as gpio

        print("단말 점검 시작 (로컬 합성 판정 사용)", flush=True)
        asyncio.run(run_device(gpio, args.model, args.sensor_id, ScriptedServer(), args.buzzer_hz))
    except KeyboardInterrupt:
        parser.exit(130, "단말 점검을 종료했습니다.\n")
    except (ImportError, OSError, RuntimeError, ValueError) as error:
        parser.exit(1, f"단말 점검 오류 ({error})\n")


if __name__ == "__main__":
    main()
