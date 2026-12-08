"""Jetson의 40핀 헤더에 연결한 스위치, RGB LED 또는 부저를 개별 점검한다."""

import argparse
from math import isfinite
from time import monotonic, sleep

from ..gpio import BUZZER_FREQUENCIES, ButtonDebounce, toggle_tone

SIGNAL_PINS = (7, 11, 12, 13, 15, 16, 18, 19, 21, 22, 23, 24, 26, 29, 31, 32, 33, 35, 36, 37, 38, 40)
LED_PATTERN = (
    ("시작 시 전체 소등", (False, False, False)),
    ("빨간불", (True, False, False)),
    ("초록불", (False, True, False)),
    ("파란불", (False, False, True)),
    ("노란불", (True, True, False)),
    ("종료 전 전체 소등", (False, False, False)),
)


def check_button(gpio, pin, seconds):
    gpio.setup(pin, gpio.IN)
    started = monotonic()
    released = gpio.input(pin) == gpio.HIGH
    button = ButtonDebounce(released, started)
    print(f"스위치 핀={pin} 초기 신호={'HIGH' if released else 'LOW'}", flush=True)
    count = 0
    try:
        while monotonic() - started < seconds:
            if button.update(gpio.input(pin) == gpio.HIGH, monotonic()):
                count += 1
                print(f"스위치 누름={count}회", flush=True)
            sleep(0.01)
    finally:
        print(f"스위치 누름 합계={count}회", flush=True)


def check_output(gpio, pins, active_low, pattern):
    off, on = (gpio.HIGH, gpio.LOW) if active_low else (gpio.LOW, gpio.HIGH)
    configured = []
    try:
        for pin in pins:
            gpio.setup(pin, gpio.OUT, initial=off)
            configured.append(pin)
        for name, lit, seconds in pattern:
            for pin, enabled in zip(pins, lit):
                gpio.output(pin, on if enabled else off)
            print(name, flush=True)
            sleep(seconds)
    finally:
        for pin in configured:
            gpio.output(pin, off)


def check_buzzer_tones(gpio, pin, active_low, seconds):
    off = gpio.HIGH if active_low else gpio.LOW
    gpio.setup(pin, gpio.OUT, initial=off)
    try:
        for frequency in BUZZER_FREQUENCIES:
            print(f"목표 부저 주파수={frequency}Hz", flush=True)
            actual = toggle_tone(gpio, pin, active_low, frequency, seconds, sleep)
            print(f"초당 GPIO 반복={actual:.0f}회", flush=True)
            sleep(0.2)
    finally:
        gpio.output(pin, off)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="component")
    button = modes.add_parser("button", help="외부 풀업을 사용하고 눌렀을 때 LOW가 되는 순간 스위치를 점검합니다")
    button.add_argument("--pin", type=int, choices=SIGNAL_PINS, required=True)
    button.add_argument("--seconds", type=int, default=20)
    led = modes.add_parser("led", help="드라이버를 통해 빨강, 초록, 파랑, 노랑 점등을 점검합니다")
    led.add_argument("--pins", nargs=3, type=int, choices=SIGNAL_PINS, required=True, metavar="BOARD_PIN")
    led.add_argument("--seconds", type=int, default=1, help="각 색과 전체 소등을 유지하는 시간(초)")
    led.add_argument("--active-low", action="store_true", help="드라이버 입력이 LOW일 때 LED가 켜집니다")
    buzzer = modes.add_parser("buzzer", help="드라이버를 통해 부저를 점검합니다")
    buzzer.add_argument("--pin", type=int, choices=SIGNAL_PINS, required=True)
    buzzer.add_argument("--seconds", type=float, default=0.2, help="각 주파수 또는 켜짐·꺼짐을 유지하는 시간(초)")
    buzzer.add_argument("--tone", action="store_true", help="GPIO 출력을 반복해서 세 주파수를 시험합니다")
    buzzer.add_argument("--active-low", action="store_true", help="드라이버 입력이 LOW일 때 부저가 켜집니다")
    args = parser.parse_args()
    if args.component is None:
        parser.error("점검할 항목(button, led, buzzer)을 선택하세요")
    if not isfinite(args.seconds) or args.seconds <= 0:
        parser.error("점검 시간은 0보다 큰 유한한 값이어야 합니다")
    if args.component == "led" and len(set(args.pins)) != 3:
        led.error("빨강, 초록, 파랑에는 서로 다른 물리 핀을 사용하세요")

    try:
        import Jetson.GPIO as gpio

        gpio.setmode(gpio.BOARD)
        try:
            if args.component == "button":
                check_button(gpio, args.pin, args.seconds)
            elif args.component == "led":
                check_output(gpio, args.pins, args.active_low,
                             ((name, lit, args.seconds) for name, lit in LED_PATTERN))
            elif args.tone:
                check_buzzer_tones(gpio, args.pin, args.active_low, args.seconds)
            else:
                check_output(gpio, (args.pin,), args.active_low, (
                    ("부저 끄기", (False,), args.seconds),
                    ("부저 울리기", (True,), args.seconds),
                    ("부저 끄기", (False,), args.seconds),
                ))
        finally:
            gpio.cleanup()
    except KeyboardInterrupt:
        parser.exit(130, "GPIO 점검을 종료했습니다.\n")
    except (ImportError, OSError, RuntimeError, ValueError) as error:
        parser.exit(1, f"GPIO 점검 오류 ({error})\n")


if __name__ == "__main__":
    main()
