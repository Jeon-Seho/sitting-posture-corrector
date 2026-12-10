"""Jetson의 카메라, 스위치, RGB LED와 수동 부저를 제어한다."""

import asyncio
from pathlib import Path
from threading import Event
from time import monotonic

from .camera import open_camera
from .frames import CameraError
from .gpio import BUZZER_FREQUENCIES, ButtonDebounce, toggle_tone
from .measurement import SIGNAL_LABELS, Signal, run_measurement

RGB_PINS = (12, 13, 15)
BUZZER_PIN = 16
DEFAULT_BUZZER_HZ = 1000
ALERT_SECONDS = 0.4
BUTTON_PIN = 18
OFF = (0, 0, 0)
RED = (1, 0, 0)
GREEN = (0, 1, 0)
BLUE = (0, 0, 1)
YELLOW = (1, 1, 0)
COLORS = {
    Signal.IDLE: OFF,
    Signal.REGISTERING: BLUE,
    Signal.MEASURING: GREEN,
    Signal.COLLAPSED: RED,
    Signal.UNMEASURABLE: YELLOW,
    Signal.STOPPING: OFF,
    Signal.CAMERA_ERROR: YELLOW,
    Signal.SERVER_ERROR: RED,
}
BLINKING = {Signal.REGISTERING, Signal.CAMERA_ERROR, Signal.SERVER_ERROR}


class Panel:
    def __init__(self, gpio, buzzer_hz=DEFAULT_BUZZER_HZ):
        self.gpio = gpio
        self.buzzer_hz = buzzer_hz
        self.signal = None
        self.blink_at = None
        self.lit = False
        self.cancel_tone = Event()
        self.tone = None

    def emit(self, signal):
        if signal == Signal.ALERT:
            if self.tone is None:
                self.cancel_tone.clear()
                self.tone = asyncio.create_task(asyncio.to_thread(self._beep))
                print(f"부저 경고 (목표 주파수={self.buzzer_hz}Hz, 재생 시간={ALERT_SECONDS:g}초)", flush=True)
            return
        if signal == self.signal:
            return
        if signal in (Signal.IDLE, Signal.STOPPING, Signal.UNMEASURABLE, Signal.CAMERA_ERROR, Signal.SERVER_ERROR):
            self.cancel_tone.set()
        self.signal = signal
        self.lit = True
        self.blink_at = monotonic() + 0.4 if signal in BLINKING else None
        self.gpio.output(RGB_PINS, COLORS[signal])
        print(f"상태={SIGNAL_LABELS[signal]}", flush=True)

    def poll(self, now):
        if self.blink_at is not None and now >= self.blink_at:
            self.lit = not self.lit
            self.gpio.output(RGB_PINS, COLORS[self.signal] if self.lit else OFF)
            self.blink_at = now + 0.4
        if self.tone is not None and self.tone.done():
            tone, self.tone = self.tone, None
            tone.result()

    def _beep(self):
        try:
            if not self.cancel_tone.is_set():
                toggle_tone(self.gpio, BUZZER_PIN, False, self.buzzer_hz, ALERT_SECONDS, self.cancel_tone.wait)
        finally:
            self.gpio.output(BUZZER_PIN, self.gpio.LOW)

    async def close(self):
        self.cancel_tone.set()
        try:
            if self.tone is not None:
                await self.tone
        finally:
            self.gpio.output(RGB_PINS, OFF)
            self.gpio.output(BUZZER_PIN, self.gpio.LOW)


async def run_cycle(model, sensor_id, server, stop, emit, *, preview=False):
    emit(Signal.REGISTERING)
    try:
        async with open_camera(model, sensor_id, preview=preview) as samples:
            await run_measurement(server, samples, stop, emit)
        print("카메라 종료", flush=True)
    except (CameraError, OSError, RuntimeError, ValueError) as error:
        print(f"카메라 오류 ({error})", flush=True)
        emit(Signal.CAMERA_ERROR)


async def run_device(gpio, model, sensor_id, server, buzzer_hz=DEFAULT_BUZZER_HZ, *, preview=False):
    gpio.setmode(gpio.BOARD)
    try:
        gpio.setup(BUTTON_PIN, gpio.IN)
        gpio.setup(RGB_PINS, gpio.OUT, initial=gpio.LOW)
        gpio.setup(BUZZER_PIN, gpio.OUT, initial=gpio.LOW)
        panel = Panel(gpio, buzzer_hz)
        task = None
        stop = None
        released = gpio.input(BUTTON_PIN) == gpio.HIGH
        button = ButtonDebounce(released, monotonic())
        print(f"스위치 초기 신호={'HIGH' if released else 'LOW'}", flush=True)
        panel.emit(Signal.IDLE)
        try:
            while True:
                if task is not None and task.done():
                    await task
                    task = None
                now = monotonic()
                if button.update(gpio.input(BUTTON_PIN) == gpio.HIGH, now):
                    if task is None:
                        stop = asyncio.Event()
                        task = asyncio.create_task(run_cycle(model, sensor_id, server, stop, panel.emit, preview=preview))
                    else:
                        stop.set()
                panel.poll(now)
                await asyncio.sleep(0.01)
        finally:
            if task is not None:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
            await panel.close()
    finally:
        gpio.cleanup()


def add_device_options(parser):
    parser.add_argument("--model", type=Path, default=Path("pose_landmarker_lite.task"))
    parser.add_argument("--sensor-id", type=int, default=0)
    parser.add_argument("--buzzer-hz", type=int, choices=BUZZER_FREQUENCIES, default=DEFAULT_BUZZER_HZ,
                        help="부저 경고음의 목표 주파수(Hz)")
